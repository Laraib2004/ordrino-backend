const express = require('express');
const crypto = require('crypto');
const validate = require('../lib/validate');
const { HttpError } = require('../lib/errors');
const { usesStripeTax } = require('../services/tax');
const { validId } = require('../services/operations');

// Payments: card (Stripe Terminal, Tap to Pay) and cash. Every sale ends with a fiscal receipt.
//
// Each payment carries an operation_id chosen by the app (see services/operations.js). A retry
// after a lost answer uses the same id and gets the first answer back, so a card is never charged
// and a fiscal receipt never issued twice. Requests without an id (old app versions) still work.
function paymentRoutes({ restaurants, stripe, acube, operations, publicBaseUrlOf, requireStaff, requireRole }) {
	const router = express.Router();
	router.use(requireStaff, requireRole('admin', 'waiter'));

	// Manual VAT: the rate stored on the menu item wins over anything the phone sends.
	async function applyMenuVat(restaurant, items) {
		if (usesStripeTax(restaurant.settings)) return;
		const rates = await restaurants.menuVatRates(restaurant.id, items.map(i => i.menu_item_id));
		for (const item of items) {
			const rate = rates[item.menu_item_id];
			if (rate !== undefined && rate !== null) item.vat_rate_code = String(rate);
		}
	}

	/**
	 * Issues the fiscal receipt of an operation at most once. A receipt already created, or one
	 * whose outcome is unknown (A-Cube did not answer), is never issued again.
	 */
	async function receiptOnce(opId, op, request) {
		if (op && op.receipt) return { success: true, status: 'completed', ...op.receipt };
		if (op && op.receipt_unknown) return { success: false, unknown: true, error: op.receipt_unknown };
		const receipt = await acube.issueReceipt({
			...request,
			onCreated: opId ? (uuid, publicUrl) => operations.save(opId, { receipt: { uuid, public_url: publicUrl } }) : undefined,
		});
		if (opId && receipt.unknown) await operations.save(opId, { receipt_unknown: receipt.error });
		return receipt;
	}

	router.post('/connection_token', async (req, res) => {
		const restaurant = await restaurants.load(req.staff.restaurantId);
		res.json({ secret: await stripe.connectionToken(restaurant) });
	});

	// Tap to Pay connects to the restaurant's Terminal location, created on first use
	router.post('/terminal_location', async (req, res) => {
		const restaurant = await restaurants.load(req.staff.restaurantId);
		const locationId = await stripe.terminalLocation(restaurant,
			(id) => restaurants.saveSecrets(restaurant.id, { stripe_location_id: id }));
		res.json({ location_id: locationId });
	});

	// What happened to an operation whose answer got lost
	router.get('/operations/:id', async (req, res) => {
		const opId = validId(req.params.id);
		const op = await operations.get(opId, req.staff.restaurantId);
		if (!op) return res.json({ state: 'unknown_id' });
		res.json({
			state: op.stage === 'done' ? 'done' : op.stage === 'failed' ? 'failed' : 'in_progress',
			result: op.result || null,
		});
	});

	router.post('/create_payment_intent', async (req, res) => {
		// Stripe's minimum card charge in euro is 50 cents
		const amount = validate.cents(req.body.amount, 'amount', { min: 50 });
		const opId = validId(req.body.operation_id);
		const restaurant = await restaurants.load(req.staff.restaurantId);
		if (opId) {
			const op = await operations.get(opId, restaurant.id);
			// Paid already (the answer was lost): don't take the card again
			if (op && op.stage === 'done') return res.json({ already_completed: true, result: op.result });
		}
		// With the same operation id Stripe returns the same PaymentIntent instead of a new one
		const intent = await stripe.createPaymentIntent(restaurant, amount, 'eur', opId ? `${opId}:create` : undefined);
		if (opId) {
			await operations.save(opId, { restaurant_id: restaurant.id, kind: 'card', payment_intent_id: intent.id, amount });
		}
		res.json({ client_secret: intent.client_secret, id: intent.id });
	});

	router.post('/capture_payment_intent', async (req, res) => {
		const paymentIntentId = validate.text(req.body.payment_intent_id, 'payment_intent_id', { max: 100 });
		const items = validate.items(req.body.items);
		const tipCents = validate.cents(req.body.tip_amount_cents ?? 0, 'tip_amount_cents', { max: validate.MAX_TIP_CENTS });
		const opId = validId(req.body.operation_id);
		const restaurant = await restaurants.load(req.staff.restaurantId);

		let op = null;
		if (opId) {
			op = await operations.claim(opId, restaurant.id, 'card', 'capturing');
			if (op.done) return res.json(op.result);
			if (op.payment_intent_id && op.payment_intent_id !== paymentIntentId) {
				throw new HttpError(409, 'This payment belongs to another card payment. Please start the payment again.');
			}
		}

		// If the capture fails no money moved, so the app may safely retry (error status).
		let intent;
		try {
			intent = await stripe.capturePaymentIntent(restaurant, paymentIntentId, opId ? `${opId}:capture` : undefined);
		} catch (error) {
			if (opId) await operations.fail(opId);
			throw error;
		}

		// From here on the card IS charged: never answer with an error status, or the waiter sees
		// "payment failed", keeps the table open and charges the customer a second time.
		const itemsCents = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
		if (intent.amount_received !== itemsCents + tipCents) {
			console.warn(`Amount mismatch on ${paymentIntentId}: captured ${intent.amount_received}, items+tip ${itemsCents + tipCents}`);
		}

		// The restaurant's own Epson fiscal printer issues the receipt: the app prints it after this
		if (restaurant.settings.receipt_mode === 'epson') {
			const result = { success: true, stripe_status: intent.status, receipt_on_printer: true };
			if (opId) await operations.finish(opId, result);
			return res.json(result);
		}

		let invoicePdf;
		try {
			await applyMenuVat(restaurant, items);
			if (usesStripeTax(restaurant.settings) && !(op && op.invoice_id)) {
				const invoice = await stripe.recordInvoiceWithStripeTax(restaurant, {
					items, tipCents, currency: 'eur', paymentType: 'terminal', paidOutOfBand: false,
				});
				invoicePdf = invoice.invoice_pdf;
				if (opId) await operations.save(opId, { invoice_id: invoice.id });
			}
		} catch (error) {
			console.error(`Payment ${paymentIntentId} captured but the Stripe invoice failed:`, error.message);
			const result = { success: true, captured: true, stripe_status: intent.status, fiscal_error: error.message };
			if (opId) await operations.finish(opId, result);
			return res.json(result);
		}

		const receipt = await receiptOnce(opId, op, {
			restaurant, items, tipCents, paymentType: 'electronic', transactionRef: paymentIntentId,
			publicBaseUrl: publicBaseUrlOf(req),
		});
		const result = {
			success: true,
			stripe_status: intent.status,
			hosted_invoice_url: receipt.public_url,
			invoice_pdf: invoicePdf,
			fiscal_receipt: receipt,
			fiscal_error: receipt.success ? undefined : receipt.error,
		};
		if (opId) await operations.finish(opId, result);
		res.json(result);
	});

	// Cash, or a card paid on the restaurant's own terminal (payment_method "card", e.g. Nexi):
	// no Stripe involved, only the fiscal receipt.
	router.post('/cash_payment', async (req, res) => {
		const paidByCard = req.body.payment_method === 'card';
		const items = validate.items(req.body.items);
		const tipCents = validate.cents(req.body.tip_amount_cents ?? 0, 'tip_amount_cents', { max: validate.MAX_TIP_CENTS });
		const opId = validId(req.body.operation_id);
		const restaurant = await restaurants.load(req.staff.restaurantId);
		// Refuse before anything is booked if receipts can't be issued at all
		restaurant.acubeCredentials();

		let op = null;
		if (opId) {
			op = await operations.claim(opId, restaurant.id, paidByCard ? 'own_terminal' : 'cash', 'paying');
			if (op.done) return res.json(op.result);
		}

		await applyMenuVat(restaurant, items);
		let transactionRef = (op && op.transaction_ref) || `${paidByCard ? 'card' : 'cash'}-${opId || crypto.randomUUID()}`;
		let invoicePdf;
		if (usesStripeTax(restaurant.settings) && !(op && op.invoice_id)) {
			try {
				const invoice = await stripe.recordInvoiceWithStripeTax(restaurant, {
					items, tipCents, currency: 'eur', paymentType: paidByCard ? 'terminal' : 'cash', paidOutOfBand: true,
				});
				transactionRef = invoice.id;
				invoicePdf = invoice.invoice_pdf;
				if (opId) await operations.save(opId, { invoice_id: invoice.id, transaction_ref: invoice.id });
			} catch (error) {
				// Nothing fiscal happened yet: the waiter may simply try again
				if (opId) await operations.fail(opId);
				throw error;
			}
		}

		const receipt = await receiptOnce(opId, op, {
			restaurant, items, tipCents, paymentType: paidByCard ? 'electronic' : 'cash', transactionRef,
			publicBaseUrl: publicBaseUrlOf(req),
		});
		const result = {
			success: true,
			invoice_id: transactionRef,
			hosted_invoice_url: receipt.public_url,
			invoice_pdf: invoicePdf,
			fiscal_receipt: receipt,
			fiscal_error: receipt.success ? undefined : receipt.error,
		};
		if (opId) await operations.finish(opId, result);
		res.json(result);
	});

	return router;
}

module.exports = { paymentRoutes };
