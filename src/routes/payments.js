const express = require('express');
const crypto = require('crypto');
const validate = require('../lib/validate');
const { usesStripeTax } = require('../services/tax');

// Payments: card (Stripe Terminal, Tap to Pay) and cash. Every sale ends with a fiscal receipt.
function paymentRoutes({ restaurants, stripe, acube, publicBaseUrlOf, requireStaff, requireRole }) {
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

	router.post('/create_payment_intent', async (req, res) => {
		// Stripe's minimum card charge in euro is 50 cents
		const amount = validate.cents(req.body.amount, 'amount', { min: 50 });
		const restaurant = await restaurants.load(req.staff.restaurantId);
		const intent = await stripe.createPaymentIntent(restaurant, amount, 'eur');
		res.json({ client_secret: intent.client_secret, id: intent.id });
	});

	router.post('/capture_payment_intent', async (req, res) => {
		const paymentIntentId = validate.text(req.body.payment_intent_id, 'payment_intent_id', { max: 100 });
		const items = validate.items(req.body.items);
		const tipCents = validate.cents(req.body.tip_amount_cents ?? 0, 'tip_amount_cents', { max: validate.MAX_TIP_CENTS });
		const restaurant = await restaurants.load(req.staff.restaurantId);

		// If the capture fails no money moved, so the app may safely retry (error status).
		const intent = await stripe.capturePaymentIntent(restaurant, paymentIntentId);

		// From here on the card IS charged: never answer with an error status, or the waiter sees
		// "payment failed", keeps the table open and charges the customer a second time.
		const itemsCents = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
		if (intent.amount_received !== itemsCents + tipCents) {
			console.warn(`Amount mismatch on ${paymentIntentId}: captured ${intent.amount_received}, items+tip ${itemsCents + tipCents}`);
		}

		let invoicePdf;
		try {
			await applyMenuVat(restaurant, items);
			if (usesStripeTax(restaurant.settings)) {
				const invoice = await stripe.recordInvoiceWithStripeTax(restaurant, {
					items, tipCents, currency: 'eur', paymentType: 'terminal', paidOutOfBand: false,
				});
				invoicePdf = invoice.invoice_pdf;
			}
		} catch (error) {
			console.error(`Payment ${paymentIntentId} captured but the Stripe invoice failed:`, error.message);
			return res.json({ success: true, captured: true, stripe_status: intent.status, fiscal_error: error.message });
		}

		const receipt = await acube.issueReceipt({
			restaurant, items, tipCents, paymentType: 'electronic', transactionRef: paymentIntentId,
			publicBaseUrl: publicBaseUrlOf(req),
		});
		res.json({
			success: true,
			stripe_status: intent.status,
			hosted_invoice_url: receipt.public_url,
			invoice_pdf: invoicePdf,
			fiscal_receipt: receipt,
			fiscal_error: receipt.success ? undefined : receipt.error,
		});
	});

	// Cash, or a card paid on the restaurant's own terminal (payment_method "card", e.g. Nexi):
	// no Stripe involved, only the fiscal receipt.
	router.post('/cash_payment', async (req, res) => {
		const paidByCard = req.body.payment_method === 'card';
		const items = validate.items(req.body.items);
		const tipCents = validate.cents(req.body.tip_amount_cents ?? 0, 'tip_amount_cents', { max: validate.MAX_TIP_CENTS });
		const restaurant = await restaurants.load(req.staff.restaurantId);
		// Refuse before anything is booked if receipts can't be issued at all
		restaurant.acubeCredentials();

		await applyMenuVat(restaurant, items);
		let transactionRef = `${paidByCard ? 'card' : 'cash'}-${crypto.randomUUID()}`;
		let invoicePdf;
		if (usesStripeTax(restaurant.settings)) {
			const invoice = await stripe.recordInvoiceWithStripeTax(restaurant, {
				items, tipCents, currency: 'eur', paymentType: paidByCard ? 'terminal' : 'cash', paidOutOfBand: true,
			});
			transactionRef = invoice.id;
			invoicePdf = invoice.invoice_pdf;
		}

		const receipt = await acube.issueReceipt({
			restaurant, items, tipCents, paymentType: paidByCard ? 'electronic' : 'cash', transactionRef,
			publicBaseUrl: publicBaseUrlOf(req),
		});
		res.json({
			success: true,
			invoice_id: transactionRef,
			hosted_invoice_url: receipt.public_url,
			invoice_pdf: invoicePdf,
			fiscal_receipt: receipt,
			fiscal_error: receipt.success ? undefined : receipt.error,
		});
	});

	return router;
}

module.exports = { paymentRoutes };
