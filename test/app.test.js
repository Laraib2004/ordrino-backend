const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createAcubeService } = require('../src/services/acube');
const { encrypt } = require('../src/lib/crypto');
const { fakeDb, fakeAdmin, fakeAuth, fakeAcubeHttp, fakeStripeService } = require('./fakes');

const KEY = 'a'.repeat(64);
const config = {
	encryptionKey: KEY,
	publicBaseUrl: 'https://receipts.example',
	acubeApiUrl: 'https://acube.test',
	acubeLoginUrl: 'https://acube.test/login',
};
const RECEIPT = '11111111-2222-3333-4444-555555555555';

function setup({ restaurant = {}, stripe = fakeStripeService() } = {}) {
	const db = fakeDb({
		'users/waiter1': { role: 'waiter', restaurantId: 'r1' },
		'users/admin1': { role: 'admin', restaurantId: 'r1' },
		'users/cook1': { role: 'kitchen_preparer', restaurantId: 'r1' },
		'users/waiter2': { role: 'waiter', restaurantId: 'r2' },
		'restaurants/r1': { name: 'Trattoria', vat_number: 'IT123', default_vat_rate: '10', ...restaurant },
		'restaurant_secrets/r1': {
			stripe_secret_key: encrypt('sk_test_1', KEY), acube_email: 'a@b.c', acube_password: encrypt('pw', KEY),
		},
		'restaurants/r1/menuItems/birra': { name: 'Birra', vatRate: '22' },
		'restaurants/r2': { name: 'Other' },
		[`fiscal_receipts/${RECEIPT}`]: { restaurant_id: 'r2' },
	});
	const http = fakeAcubeHttp();
	const acube = createAcubeService({ db, admin: fakeAdmin, config, http, sleep: async () => {} });
	const app = createApp({ config, db, auth: fakeAuth, admin: fakeAdmin, services: { acube, stripe } });
	return { app, db, http, stripe };
}

async function call(app, method, path, { token, body, language } = {}) {
	const server = app.listen(0);
	try {
		const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
			method,
			headers: {
				'Content-Type': 'application/json',
				...(token ? { Authorization: `Bearer ${token}` } : {}),
				...(language ? { 'Accept-Language': language } : {}),
			},
			body: body ? JSON.stringify(body) : undefined,
		});
		const text = await res.text();
		let json;
		try { json = JSON.parse(text); } catch (e) { json = undefined; }
		return { status: res.status, json, text };
	} finally {
		server.close();
	}
}

const items = [
	{ name: 'Pizza', quantity: 1, unit_price: 900 }, // no rate on the menu: restaurant default
	{ name: 'Birra', quantity: 1, unit_price: 300, menu_item_id: 'birra', vat_rate_code: '4' }, // menu says 22
];

test('payment routes reject requests without a login', async () => {
	const { app } = setup();
	const res = await call(app, 'POST', '/cash_payment', { body: { items } });
	assert.equal(res.status, 401);
});

test('messages for staff come in the language of the phone', async () => {
	const { app } = setup();
	const german = await call(app, 'POST', '/cash_payment', { body: { items }, language: 'de-DE,de;q=0.9' });
	assert.equal(german.json.error, 'Bitte melde dich erneut an.');
	const italian = await call(app, 'POST', '/cash_payment', { body: { items }, language: 'it' });
	assert.equal(italian.json.error, 'Accedi di nuovo.');
	const other = await call(app, 'POST', '/cash_payment', { body: { items }, language: 'fr' });
	assert.equal(other.json.error, 'Please sign in again.');
});

test('staff cannot act for another restaurant', async () => {
	const { app } = setup();
	const res = await call(app, 'POST', '/cash_payment', { token: 'token-waiter2', body: { items, restaurant_id: 'r1' } });
	assert.equal(res.status, 403);
});

test('kitchen staff cannot take payments', async () => {
	const { app } = setup();
	const res = await call(app, 'POST', '/create_payment_intent', { token: 'token-cook1', body: { amount: 1000 } });
	assert.equal(res.status, 403);
});

test('cash payment uses the VAT set on the menu, the stored VAT number and no Stripe', async () => {
	const { app, http, stripe } = setup();
	const res = await call(app, 'POST', '/cash_payment', {
		token: 'token-waiter1',
		body: { items, tip_amount_cents: 150, business_vat: 'IT-FORGED', backendUrl: 'https://evil.example' },
	});
	assert.equal(res.status, 200);
	assert.equal(res.json.hosted_invoice_url, `https://receipts.example/public/receipt/${RECEIPT}`);
	assert.deepEqual(stripe.calls, []);

	const receipt = http.calls.find(c => c.url === 'https://acube.test/receipts').body;
	assert.equal(receipt.fiscal_id, 'IT123');
	assert.deepEqual(receipt.items.map(i => i.vat_rate_code), ['10', '22', 'N2']);
	assert.equal(receipt.cash_payment_amount, 13.5);
});

test('a card paid on the restaurant\'s own terminal is a cash-free electronic receipt without Stripe', async () => {
	const { app, http, stripe } = setup();
	const res = await call(app, 'POST', '/cash_payment', {
		token: 'token-waiter1', body: { items, payment_method: 'card' },
	});
	assert.equal(res.status, 200);
	assert.deepEqual(stripe.calls, []);
	const receipt = http.calls.find(c => c.url === 'https://acube.test/receipts').body;
	assert.equal(receipt.electronic_payment_amount, 12);
	assert.equal(receipt.cash_payment_amount, undefined);
	assert.match(receipt.transaction_id, /^card-/);
});

test('stripe tax mode still books a Stripe invoice', async () => {
	const { app, stripe } = setup({ restaurant: { tax_mode: 'stripe' } });
	const res = await call(app, 'POST', '/cash_payment', { token: 'token-waiter1', body: { items } });
	assert.equal(res.status, 200);
	assert.deepEqual(stripe.calls, [['invoice']]);
});

test('invalid amounts are rejected before reaching Stripe', async () => {
	const { app, stripe } = setup();
	for (const amount of [-100, 10, 12.5, '1000', 50_000_000]) {
		const res = await call(app, 'POST', '/create_payment_intent', { token: 'token-waiter1', body: { amount } });
		assert.equal(res.status, 400, `amount ${amount}`);
	}
	assert.deepEqual(stripe.calls, []);
});

test('capture answers 200 when the card is charged even if the receipt fails', async () => {
	const { app, db } = setup();
	db.docs.delete('restaurant_secrets/r1');
	db.docs.set('restaurant_secrets/r1', { stripe_secret_key: encrypt('sk', KEY) }); // no A-Cube account
	const res = await call(app, 'POST', '/capture_payment_intent', {
		token: 'token-waiter1', body: { payment_intent_id: 'pi_1', items },
	});
	assert.equal(res.status, 200);
	assert.equal(res.json.success, true);
	assert.match(res.json.fiscal_error, /A-Cube/);
});

test('a restaurant with its own Epson printer gets no A-Cube receipt for a card payment', async () => {
	const { app, http } = setup({ restaurant: { receipt_mode: 'epson' } });
	const res = await call(app, 'POST', '/capture_payment_intent', {
		token: 'token-waiter1', body: { payment_intent_id: 'pi_1', items },
	});
	assert.equal(res.status, 200);
	assert.equal(res.json.success, true);
	assert.equal(res.json.receipt_on_printer, true);
	assert.ok(!http.calls.some(c => c.url === 'https://acube.test/receipts'));
});

test('a receipt of another restaurant cannot be voided', async () => {
	const { app, http } = setup();
	const res = await call(app, 'POST', '/void_receipt', { token: 'token-waiter1', body: { receipt_uuid: RECEIPT } });
	assert.equal(res.status, 404);
	assert.ok(!http.calls.some(c => c.method === 'DELETE'));
});

test('only admins may sync products', async () => {
	const { app } = setup();
	const res = await call(app, 'POST', '/create-update-product', { token: 'token-waiter1', body: { create: true } });
	assert.equal(res.status, 403);
	const ok = await call(app, 'POST', '/create-update-product', {
		token: 'token-admin1', body: { create: true, itemName: 'Pizza', unit_amount: 900 },
	});
	assert.equal(ok.status, 200);
	assert.equal(ok.json.synced, false); // manual VAT: nothing to sync
});

test('public receipt route only accepts known UUIDs', async () => {
	const { app } = setup();
	assert.equal((await call(app, 'GET', '/public/receipt/..%2F..%2Flogin')).status, 404);
	assert.equal((await call(app, 'GET', '/public/receipt/00000000-0000-0000-0000-000000000000')).status, 404);
});

test('server errors do not leak internals', async () => {
	const stripe = fakeStripeService({ async connectionToken() { throw new Error('ECONNRESET at 10.0.0.3'); } });
	const { app } = setup({ stripe });
	const res = await call(app, 'POST', '/connection_token', { token: 'token-waiter1', body: {} });
	assert.equal(res.status, 500);
	assert.doesNotMatch(res.text, /10\.0\.0\.3/);
});
