// Stripe, per restaurant: each tenant charges into its own Stripe account.
//
// Card payments only need Stripe Terminal (PaymentIntents). Stripe Invoices with automatic
// tax are optional and only used for restaurants with tax_mode: "stripe" (see tax.js).
const { HttpError } = require('../lib/errors');
const { normalizeVatCode, manualVatCode } = require('./tax');

const ANONYMOUS_CUSTOMER_EMAIL = 'anonymous@ordrino.local';
const TIP_PRODUCT_NAME = 'Tip';

// Stripe search queries put values in single quotes; dish names like "all'amatriciana" must be escaped.
function searchValue(value) {
	return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function createStripeService({ stripeFactory = (key) => require('stripe')(key) } = {}) {
	const clientFor = (restaurant) => stripeFactory(restaurant.stripeKey());

	async function connectionToken(restaurant) {
		const token = await clientFor(restaurant).terminal.connectionTokens.create();
		return token.secret;
	}

	async function createPaymentIntent(restaurant, amountCents, currency) {
		return clientFor(restaurant).paymentIntents.create({
			amount: amountCents,
			currency,
			payment_method_types: ['card_present'],
			capture_method: 'manual',
			metadata: { restaurant_id: restaurant.id },
		});
	}

	async function capturePaymentIntent(restaurant, paymentIntentId) {
		const stripe = clientFor(restaurant);
		const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
		// A payment from another restaurant on the same Stripe account must not be captured here
		if (intent.metadata && intent.metadata.restaurant_id && intent.metadata.restaurant_id !== restaurant.id) {
			throw new HttpError(403, 'This payment belongs to another restaurant.');
		}
		return stripe.paymentIntents.capture(paymentIntentId);
	}

	async function anonymousCustomer(stripe) {
		const existing = await stripe.customers.list({ email: ANONYMOUS_CUSTOMER_EMAIL, limit: 1 });
		return existing.data[0] || stripe.customers.create({
			email: ANONYMOUS_CUSTOMER_EMAIL, name: 'Cliente anonimo', metadata: { invoice_type: 'B2C' },
		});
	}

	async function productByName(stripe, name) {
		const found = await stripe.products.search({ query: `active:'true' AND name:'${searchValue(name)}'`, limit: 1 });
		if (!found.data[0]) throw new Error(`Product "${name}" not found in Stripe`);
		return found.data[0];
	}

	async function defaultPriceId(stripe, product) {
		if (typeof product.default_price === 'string') return product.default_price;
		if (product.default_price && product.default_price.id) return product.default_price.id;
		const prices = await stripe.prices.list({ product: product.id, active: true, limit: 1 });
		if (!prices.data[0]) throw new Error(`No price found for product "${product.name}"`);
		return prices.data[0].id;
	}

	/**
	 * tax_mode "stripe" only: books the sale as a Stripe invoice and asks Stripe Tax for each
	 * line's VAT rate. Sets item.resolved_vat_code on every item. Returns the invoice.
	 */
	async function recordInvoiceWithStripeTax(restaurant, { items, tipCents, currency, paymentType, paidOutOfBand }) {
		const stripe = clientFor(restaurant);
		const customer = await anonymousCustomer(stripe);
		const now = Math.floor(Date.now() / 1000);
		let invoice = await stripe.invoices.create({
			customer: customer.id,
			collection_method: 'send_invoice',
			days_until_due: 0,
			auto_advance: false,
			automatic_tax: { enabled: true },
			description: paymentType === 'cash' ? 'Pagamento contanti' : 'POS payment',
			metadata: { payment_type: paymentType, tip_amount_cents: tipCents },
		});

		for (const item of items) {
			const product = await productByName(stripe, item.name);
			const calculation = await stripe.tax.calculations.create({
				currency,
				customer: customer.id,
				line_items: [{
					amount: item.unit_price * item.quantity,
					tax_code: product.tax_code,
					reference: item.name,
					tax_behavior: 'inclusive',
					quantity: item.quantity,
				}],
			});
			const rate = calculation.tax_breakdown[0]?.tax_rate_details?.percentage_decimal;
			item.resolved_vat_code = normalizeVatCode(rate) || manualVatCode(item, restaurant.settings);
			await stripe.invoiceItems.create({
				customer: customer.id,
				invoice: invoice.id,
				pricing: { price: await defaultPriceId(stripe, product) },
				quantity: item.quantity,
				period: { start: now, end: now },
			});
		}

		if (tipCents > 0) {
			const tipProduct = await productByName(stripe, TIP_PRODUCT_NAME);
			const tipPrice = await stripe.prices.create({
				unit_amount: tipCents, currency, product: tipProduct.id, tax_behavior: 'unspecified',
			});
			await stripe.invoiceItems.create({
				customer: customer.id, invoice: invoice.id, pricing: { price: tipPrice.id }, quantity: 1,
				period: { start: now, end: now }, description: 'Mancia/Tip',
			});
		}

		if (paidOutOfBand) {
			invoice = await stripe.invoices.finalizeInvoice(invoice.id);
			if (invoice.status !== 'paid') invoice = await stripe.invoices.pay(invoice.id, { paid_out_of_band: true });
		}
		return invoice;
	}

	// tax_mode "stripe" only: keeps the Stripe product catalogue in sync with the menu.
	async function upsertProduct(restaurant, { create, prodId, name, unitAmount, description, taxCode, currency }) {
		const stripe = clientFor(restaurant);
		if (create) {
			const product = await stripe.products.create({
				name,
				...(description ? { description } : {}), // Stripe rejects an empty description
				...(taxCode ? { tax_code: taxCode } : {}),
				active: true,
				default_price_data: { currency, unit_amount: unitAmount, tax_behavior: 'inclusive' },
			});
			return product.id;
		}
		const product = await stripe.products.retrieve(prodId);
		const oldPrice = await stripe.prices.retrieve(await defaultPriceId(stripe, product));
		const price = oldPrice.unit_amount === unitAmount ? oldPrice : await stripe.prices.create({
			currency, unit_amount: unitAmount, product: product.id, tax_behavior: 'inclusive',
		});
		const updated = await stripe.products.update(product.id, {
			default_price: price.id, description, name, ...(taxCode ? { tax_code: taxCode } : {}), active: true,
		});
		return updated.id;
	}

	return { connectionToken, createPaymentIntent, capturePaymentIntent, recordInvoiceWithStripeTax, upsertProduct };
}

module.exports = { createStripeService, searchValue };
