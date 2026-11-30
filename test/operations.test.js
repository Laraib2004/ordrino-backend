const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createAcubeService } = require('../src/services/acube');
const { encrypt } = require('../src/lib/crypto');
const { fakeDb, fakeAdmin, fakeAuth, fakeAcubeHttp, fakeStripeService } = require('./fakes');

const KEY = 'e'.repeat(64);
const config = { encryptionKey: KEY, publicBaseUrl: 'https://r.example', acubeApiUrl: 'https://acube.test', acubeLoginUrl: 'https://acube.test/login' };
const OP = '3f2b8c1e-1111-4222-8333-444455556666';
const items = [{ name: 'Pizza', quantity: 1, unit_price: 900 }];

function setup({ http = fakeAcubeHttp(), stripe = fakeStripeService() } = {}) {
	const db = fakeDb({
		'users/waiter1': { role: 'waiter', restaurantId: 'r1' },
		'users/waiter2': { role: 'waiter', restaurantId: 'r2' },
		'restaurants/r1': { name: 'Trattoria', vat_number: 'IT1' },
		'restaurants/r2': { name: 'Other', vat_number: 'IT2' },
		'restaurant_secrets/r1': { stripe_secret_key: encrypt('sk', KEY), acube_email: 'a@b.c', acube_password: encrypt('pw', KEY) },
		'restaurant_secrets/r2': { acube_email: 'x@y.z', acube_password: encrypt('pw', KEY) },
	});
	const acube = createAcubeService({ db, admin: fakeAdmin, config, http, sleep: async () => {} });
	const app = createApp({ config, db, auth: fakeAuth, admin: fakeAdmin, services: { acube, stripe } });
	return { app, db, http, stripe };
}

async function call(app, method, path, { token = 'token-waiter1', body } = {}) {
	const server = app.listen(0);
	try {
		const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
			method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
			body: body ? JSON.stringify(body) : undefined,
		});
		return { status: res.status, json: await res.json() };
	} finally {
		server.close();
	}
}

const receiptPosts = (http) => http.calls.filter(c => c.method === 'POST' && c.url.endsWith('/receipts')).length;

test('a cash payment retried after a lost answer issues one fiscal receipt', async () => {
	const { app, http } = setup();
	const first = await call(app, 'POST', '/cash_payment', { body: { items, operation_id: OP } });
	const retry = await call(app, 'POST', '/cash_payment', { body: { items, operation_id: OP } });
	assert.equal(first.status, 200);
	assert.deepEqual(retry.json, first.json);
	assert.equal(receiptPosts(http), 1);

	const status = await call(app, 'GET', `/operations/${OP}`);
	assert.equal(status.json.state, 'done');
	assert.equal(status.json.result.hosted_invoice_url, first.json.hosted_invoice_url);
});

test('when A-Cube does not answer, the receipt is never issued a second time', async () => {
	const http = fakeAcubeHttp();
	const post = http.post;
	let silent = true;
	http.post = async (url, body) => {
		if (url.endsWith('/receipts') && silent) {
			http.calls.push({ method: 'POST', url, body });
			throw new Error('socket hang up'); // no response at all
		}
		return post(url, body);
	};
	const { app } = setup({ http });
	const res = await call(app, 'POST', '/cash_payment', { body: { items, operation_id: OP } });
	assert.equal(res.status, 200);
	assert.equal(res.json.fiscal_receipt.unknown, true);
	assert.match(res.json.fiscal_error, /not known whether the receipt was issued/);

	silent = false;
	await call(app, 'POST', '/cash_payment', { body: { items, operation_id: OP } });
	assert.equal(receiptPosts(http), 1);
});

test('a card is captured once, and a paid operation does not start a new card payment', async () => {
	const stripe = fakeStripeService({
		async createPaymentIntent(restaurant, amount, currency, key) {
			stripe.calls.push(['create', key]);
			return { id: 'pi_1', client_secret: 'secret' };
		},
		async capturePaymentIntent(restaurant, id, key) {
			stripe.calls.push(['capture', key]);
			return { id, status: 'succeeded', amount_received: 900 };
		},
	});
	const { app, http } = setup({ stripe });
	await call(app, 'POST', '/create_payment_intent', { body: { amount: 900, operation_id: OP } });
	const body = { payment_intent_id: 'pi_1', items, operation_id: OP };
	const first = await call(app, 'POST', '/capture_payment_intent', { body });
	const retry = await call(app, 'POST', '/capture_payment_intent', { body });
	assert.deepEqual(retry.json, first.json);
	assert.deepEqual(stripe.calls, [['create', `${OP}:create`], ['capture', `${OP}:capture`]]);
	assert.equal(receiptPosts(http), 1);

	const again = await call(app, 'POST', '/create_payment_intent', { body: { amount: 900, operation_id: OP } });
	assert.equal(again.json.already_completed, true);
	assert.equal(stripe.calls.length, 2);
});

test('operations of another restaurant are invisible', async () => {
	const { app } = setup();
	await call(app, 'POST', '/cash_payment', { body: { items, operation_id: OP } });
	assert.equal((await call(app, 'GET', `/operations/${OP}`, { token: 'token-waiter2' })).status, 404);
	assert.equal((await call(app, 'POST', '/cash_payment', { token: 'token-waiter2', body: { items, operation_id: OP } })).status, 404);
});

test('operation ids are validated', async () => {
	const { app } = setup();
	assert.equal((await call(app, 'POST', '/cash_payment', { body: { items, operation_id: '../x' } })).status, 400);
});
