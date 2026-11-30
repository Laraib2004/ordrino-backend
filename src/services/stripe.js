// Stripe, per restaurant: each tenant charges into its own Stripe account.
//
// Preferred: Stripe Connect. The platform (Ordrino) holds one secret key and acts on each
// restaurant's connected Standard account ("direct charges"), so restaurants never hand over
// keys and keep their own Stripe dashboard for refunds and payouts. Restaurants that still
// have their own stored secret key keep working the old way.
//
// Card payments only need Stripe Terminal (PaymentIntents). Stripe Invoices with automatic
// tax are optional and only used for restaurants with tax_mode: "stripe" (see tax.js).
const { HttpError, notConfigured } = require('../lib/errors');
const { normalizeVatCode, manualVatCode } = require('./tax');

const ANONYMOUS_CUSTOMER_EMAIL = 'anonymous@ordrino.local';
const TIP_PRODUCT_NAME = 'Tip';

// Stripe search queries put values in single quotes; dish names like "all'amatriciana" must be escaped.
function searchValue(value) {
	return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function countryCode(country) {
	return /^[A-Za-z]{2}$/.test(country || '') ? country.toUpperCase() : 'IT';
}

function createStripeService({ platformKey, platformFeeBps = 0, stripeFactory = (key) => require('stripe')(key) } = {}) {
	let platformClient;
	const platform = () => {
		if (!platformKey) throw notConfigured('Card payments are not available yet (Ordrino Stripe account missing).');
		return platformClient || (platformClient = stripeFactory(platformKey));
	};

	/**
	 * { stripe, opts } for one restaurant. Every call passes `opts` as its request options, which
	 * routes it to the connected account; it is empty for restaurants with their own key.
	 */
	function ctx(restaurant) {
		const access = restaurant.stripeAccess();
		if (access.accountId) return { stripe: platform(), opts: { stripeAccount: access.accountId }, connect: true };
		// No request options at all: stripe-node rejects an empty {} as "Unknown arguments"
		return { stripe: stripeFactory(access.secretKey), opts: undefined, connect: false };
	}

	async function connectionToken(restaurant) {
		const { stripe, opts } = ctx(restaurant);
		const token = await stripe.terminal.connectionTokens.create({}, opts);
		return token.secret;
	}

	// The Terminal location Tap to Pay connects to; created once from the restaurant's address.
	async function terminalLocation(restaurant, saveLocationId) {
		if (restaurant.stripeLocationId) return restaurant.stripeLocationId;
		const { stripe, opts } = ctx(restaurant);
		const s = restaurant.settings;
		if (!s.address || !s.city || !s.postal_code) {
			throw notConfigured('Please fill in the street, postcode and city in "Restaurant details" first.');
		}
		const location = await stripe.terminal.locations.create({
			display_name: s.name || 'Ristorante',
			// Stripe wants a two-letter country code; older restaurants have "Italy"
			address: { line1: s.address, city: s.city, postal_code: s.postal_code, state: s.province, country: countryCode(s.country) },
		}, opts);
		await saveLocationId(location.id);
		return location.id;
	}

	// idempotencyKey: the same key returns the same PaymentIntent instead of creating a second one
	async function createPaymentIntent(restaurant, amountCents, currency, idempotencyKey) {
		const { stripe, opts, connect } = ctx(restaurant);
		const fee = connect ? Math.round(amountCents * platformFeeBps / 10000) : 0;
		return stripe.paymentIntents.create({
			amount: amountCents,
			currency,
			payment_method_types: ['card_present'],
			capture_method: 'manual',
			metadata: { restaurant_id: restaurant.id },
			...(fee > 0 ? { application_fee_amount: fee } : {}),
		}, idempotencyKey ? { ...opts, idempotencyKey } : opts);
	}

	async function capturePaymentIntent(restaurant, paymentIntentId, idempotencyKey) {
		const { stripe, opts } = ctx(restaurant);
		const intent = await stripe.paymentIntents.retrieve(paymentIntentId, {}, opts);
		// A payment from another restaurant on the same Stripe account must not be captured here
		if (intent.metadata && intent.metadata.restaurant_id && intent.metadata.restaurant_id !== restaurant.id) {
			throw new HttpError(403, 'This payment belongs to another restaurant.');
		}
		// Captured by an earlier request whose answer was lost
		if (intent.status === 'succeeded') return intent;
		return stripe.paymentIntents.capture(paymentIntentId, {}, idempotencyKey ? { ...opts, idempotencyKey } : opts);
	}

	// ---- Stripe Connect onboarding ----

	async function createConnectedAccount(restaurant, email) {
		const account = await platform().accounts.create({
			type: 'standard',
			country: restaurant.settings.country || 'IT',
			...(email ? { email } : {}),
			business_profile: { name: restaurant.settings.name },
			metadata: { restaurant_id: restaurant.id },
		});
		return account.id;
	}

	async function onboardingLink(accountId, refreshUrl, returnUrl) {
		const link = await platform().accountLinks.create({
			account: accountId, refresh_url: refreshUrl, return_url: returnUrl, type: 'account_onboarding',
		});
		return link.url;
	}

	async function accountStatus(accountId) {
		const account = await platform().accounts.retrieve(accountId);
		return { charges_enabled: account.charges_enabled, details_submitted: account.details_submitted };
	}

	/**
	 * What a restaurant enters in the Agenzia delle Entrate portal to link its card readers to its
	 * receipts (POS-RT link, required since 2026): Stripe's account id ("numero di convenzionamento")
	 * and the serial number of each Tap to Pay phone. Every install of the app on a phone gets a new
	 * serial, so only readers used since `sinceMs` are listed.
	 */
	async function posLinkDetails(restaurant, sinceMs) {
		const { stripe, opts, connect } = ctx(restaurant);
		const accountId = connect ? opts.stripeAccount : (await stripe.accounts.retrieve()).id;
		const list = await stripe.terminal.readers.list({ limit: 100 }, opts);
		const readers = list.data
			.filter(r => r.serial_number && (r.last_seen_at || 0) >= sinceMs)
			.sort((a, b) => (b.last_seen_at || 0) - (a.last_seen_at || 0))
			.map(r => ({ serial_number: r.serial_number, device_type: r.device_type, last_seen_at: r.last_seen_at || null }));
		return { account_id: accountId, readers };
	}

	// ---- tax_mode "stripe" only ----

	async function anonymousCustomer(stripe, opts) {
		const existing = await stripe.customers.list({ email: ANONYMOUS_CUSTOMER_EMAIL, limit: 1 }, opts);
		return existing.data[0] || stripe.customers.create({
			email: ANONYMOUS_CUSTOMER_EMAIL, name: 'Cliente anonimo', metadata: { invoice_type: 'B2C' },
		}, opts);
	}

	async function productByName(stripe, opts, name) {
		const found = await stripe.products.search({ query: `active:'true' AND name:'${searchValue(name)}'`, limit: 1 }, opts);
		if (!found.data[0]) throw new Error(`Product "${name}" not found in Stripe`);
		return found.data[0];
	}

	async function defaultPriceId(stripe, opts, product) {
		if (typeof product.default_price === 'string') return product.default_price;
		if (product.default_price && product.default_price.id) return product.default_price.id;
		const prices = await stripe.prices.list({ product: product.id, active: true, limit: 1 }, opts);
		if (!prices.data[0]) throw new Error(`No price found for product "${product.name}"`);
		return prices.data[0].id;
	}

	/**
	 * Books the sale as a Stripe invoice and asks Stripe Tax for each line's VAT rate.
	 * Sets item.resolved_vat_code on every item. Returns the invoice.
	 */
	async function recordInvoiceWithStripeTax(restaurant, { items, tipCents, currency, paymentType, paidOutOfBand }) {
		const { stripe, opts } = ctx(restaurant);
		const customer = await anonymousCustomer(stripe, opts);
		const now = Math.floor(Date.now() / 1000);
		let invoice = await stripe.invoices.create({
			customer: customer.id,
			collection_method: 'send_invoice',
			days_until_due: 0,
			auto_advance: false,
			automatic_tax: { enabled: true },
			description: paymentType === 'cash' ? 'Pagamento contanti' : 'POS payment',
			metadata: { payment_type: paymentType, tip_amount_cents: tipCents },
		}, opts);

		for (const item of items) {
			const product = await productByName(stripe, opts, item.name);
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
			}, opts);
			const rate = calculation.tax_breakdown[0]?.tax_rate_details?.percentage_decimal;
			item.resolved_vat_code = normalizeVatCode(rate) || manualVatCode(item, restaurant.settings);
			await stripe.invoiceItems.create({
				customer: customer.id,
				invoice: invoice.id,
				pricing: { price: await defaultPriceId(stripe, opts, product) },
				quantity: item.quantity,
				period: { start: now, end: now },
			}, opts);
		}

		if (tipCents > 0) {
			const tipProduct = await productByName(stripe, opts, TIP_PRODUCT_NAME);
			const tipPrice = await stripe.prices.create({
				unit_amount: tipCents, currency, product: tipProduct.id, tax_behavior: 'unspecified',
			}, opts);
			await stripe.invoiceItems.create({
				customer: customer.id, invoice: invoice.id, pricing: { price: tipPrice.id }, quantity: 1,
				period: { start: now, end: now }, description: 'Mancia/Tip',
			}, opts);
		}

		if (paidOutOfBand) {
			invoice = await stripe.invoices.finalizeInvoice(invoice.id, {}, opts);
			if (invoice.status !== 'paid') invoice = await stripe.invoices.pay(invoice.id, { paid_out_of_band: true }, opts);
		}
		return invoice;
	}

	// Keeps the Stripe product catalogue in sync with the menu.
	async function upsertProduct(restaurant, { create, prodId, name, unitAmount, description, taxCode, currency }) {
		const { stripe, opts } = ctx(restaurant);
		if (create) {
			const product = await stripe.products.create({
				name,
				...(description ? { description } : {}), // Stripe rejects an empty description
				...(taxCode ? { tax_code: taxCode } : {}),
				active: true,
				default_price_data: { currency, unit_amount: unitAmount, tax_behavior: 'inclusive' },
			}, opts);
			return product.id;
		}
		const product = await stripe.products.retrieve(prodId, {}, opts);
		const oldPrice = await stripe.prices.retrieve(await defaultPriceId(stripe, opts, product), {}, opts);
		const price = oldPrice.unit_amount === unitAmount ? oldPrice : await stripe.prices.create({
			currency, unit_amount: unitAmount, product: product.id, tax_behavior: 'inclusive',
		}, opts);
		const updated = await stripe.products.update(product.id, {
			default_price: price.id, description, name, ...(taxCode ? { tax_code: taxCode } : {}), active: true,
		}, opts);
		return updated.id;
	}

	return {
		connectionToken, terminalLocation, createPaymentIntent, capturePaymentIntent,
		createConnectedAccount, onboardingLink, accountStatus, posLinkDetails,
		recordInvoiceWithStripeTax, upsertProduct,
	};
}

module.exports = { createStripeService, searchValue };
