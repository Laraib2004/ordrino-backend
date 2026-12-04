const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createSumupService } = require('../src/services/sumup');
const { createOperationService } = require('../src/services/operations');
const { encrypt, decrypt } = require('../src/lib/crypto');
const signedToken = require('../src/lib/signedToken');
const { fakeDb, fakeAdmin, fakeAuth } = require('./fakes');

const KEY = 'd'.repeat(64);
const OP = 'op-0123456789abcdef';
const baseConfig = {
	encryptionKey: KEY, publicBaseUrl: 'https://api.example',
	sumupApiUrl: 'https://sumup.test', sumupAffiliateKey: 'aff-key', sumupAppId: 'com.ordrino.orderman',
	sumupClientId: 'cid', sumupClientSecret: 'csecret',
};

// SumUp's API as far as Ordrino uses it. `transaction` is what SumUp reports for a payment.
// OAuth: code "good-code" gives access token at-1 / refresh token rt-1; renewing rt-1 gives at-2
// until `revoked` (the restaurant removed Ordrino's access in SumUp).
function fakeSumupHttp() {
	const state = { calls: [], transaction: null, checkoutError: null, revoked: false };
	state.request = async ({ method, url, data, headers }) => {
		const path = url.replace('https://sumup.test', '');
		state.calls.push({ method, path, data, auth: headers.Authorization });
		const fail = (status, body) => { const e = new Error('http'); e.response = { status, data: body }; throw e; };
		if (method === 'POST' && path === '/token') {
			const form = new URLSearchParams(data);
			if (form.get('client_id') !== 'cid' || form.get('client_secret') !== 'csecret') fail(401, { error: 'invalid_client' });
			if (form.get('grant_type') === 'authorization_code' && form.get('code') === 'good-code'
				&& form.get('redirect_uri') === 'https://api.example/sumup/oauth/callback') {
				return { data: { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3599, token_type: 'Bearer' } };
			}
			if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') === 'rt-1' && !state.revoked) {
				return { data: { access_token: 'at-2', expires_in: 3599, token_type: 'Bearer' } };
			}
			fail(400, { error: 'invalid_grant' });
		}
		const valid = ['Bearer sup_sk_good', 'Bearer at-1', 'Bearer at-2'];
		if (!valid.includes(headers.Authorization) || (state.revoked && headers.Authorization !== 'Bearer sup_sk_good')) {
			fail(401, { error_code: 'NOT_AUTHORIZED' });
		}
		if (path === '/v0.1/me') return { data: { merchant_profile: { merchant_code: 'MC123', doing_business_as: { business_name: 'Trattoria SumUp' } } } };
		if (method === 'POST' && path === '/v0.1/merchants/MC123/readers') {
			if (data.pairing_code === 'VIRT1234') fail(400, { type: 'https://developer.sumup.com/problem/bad-request', status: 400, title: 'Cannot pair virtual-solo with non-sandbox merchant account' });
			if (data.pairing_code !== 'ABCD1234') fail(404, { detail: 'no pending reader' });
			return { data: { id: 'rdr_1', status: 'paired', device: { model: 'virtual-solo' } } };
		}
		if (method === 'POST' && path === '/v0.1/merchants/MC123/readers/rdr_1/checkout') {
			if (state.checkoutError) fail(400, { errors: { type: state.checkoutError } });
			return { data: { data: { client_transaction_id: 'ctx-1' } } };
		}
		if (method === 'POST' && path === '/v0.1/merchants/MC123/readers/rdr_1/terminate') return { data: {} };
		if (method === 'GET' && path === '/v0.1/merchants/MC123/readers/rdr_1/status') {
			return { data: { data: { status: 'ONLINE', state: 'IDLE' } } };
		}
		if (method === 'GET' && path.startsWith('/v2.1/merchants/MC123/transactions?client_transaction_id=ctx-1')) {
			if (!state.transaction) fail(404, { error_code: 'NOT_FOUND' });
			return { data: state.transaction };
		}
		fail(404, { detail: `unexpected ${method} ${path}` });
	};
	return state;
}

function setup({ secrets = {}, config = {} } = {}) {
	const db = fakeDb({
		'users/admin1': { role: 'admin', restaurantId: 'r1' },
		'users/waiter1': { role: 'waiter', restaurantId: 'r1' },
		'users/waiter2': { role: 'waiter', restaurantId: 'r2' },
		'restaurants/r1': { name: 'Trattoria', card_mode: 'sumup' },
		'restaurants/r2': { name: 'Other' },
		'restaurant_secrets/r1': secrets,
	});
	const http = fakeSumupHttp();
	const fullConfig = { ...baseConfig, ...config };
	const sumup = createSumupService({ config: fullConfig, http });
	const operations = createOperationService({ db, admin: fakeAdmin });
	const app = createApp({ config: fullConfig, db, auth: fakeAuth, admin: fakeAdmin, services: { sumup, operations } });
	return { app, db, http };
}

const paired = () => ({ sumup_api_key: encrypt('sup_sk_good', KEY), sumup_merchant_code: 'MC123', sumup_reader_id: 'rdr_1' });

async function call(app, method, path, { token, body } = {}) {
	const server = app.listen(0);
	try {
		const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
			method,
			headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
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

test('the manager sets up SumUp with an API key, stored encrypted', async () => {
	const { app, db } = setup();
	assert.equal((await call(app, 'POST', '/sumup/setup', { token: 'token-waiter1', body: { api_key: 'sup_sk_good' } })).status, 403);
	assert.equal((await call(app, 'POST', '/sumup/setup', { token: 'token-admin1', body: { api_key: 'sup_sk_bad' } })).status, 409);

	const res = await call(app, 'POST', '/sumup/setup', { token: 'token-admin1', body: { api_key: 'sup_sk_good' } });
	assert.equal(res.status, 200);
	assert.deepEqual(res.json, { merchant_code: 'MC123', name: 'Trattoria SumUp', paired: false });
	const stored = db.docs.get('restaurant_secrets/r1');
	assert.notEqual(stored.sumup_api_key, 'sup_sk_good');
	assert.equal(decrypt(stored.sumup_api_key, KEY), 'sup_sk_good');
	assert.equal(stored.sumup_merchant_code, 'MC123');
});

test('the manager pairs the terminal with the code it shows', async () => {
	const { app, db } = setup({ secrets: { ...paired(), sumup_reader_id: null } });
	assert.equal((await call(app, 'POST', '/sumup/pair', { token: 'token-admin1', body: { pairing_code: 'abc' } })).status, 400);
	const wrong = await call(app, 'POST', '/sumup/pair', { token: 'token-admin1', body: { pairing_code: 'ZZZZ9999' } });
	assert.equal(wrong.status, 400);
	assert.match(wrong.json.error, /No terminal is waiting with this code/);
	const virtual = await call(app, 'POST', '/sumup/pair', { token: 'token-admin1', body: { pairing_code: 'VIRT1234' } });
	assert.equal(virtual.status, 400);
	assert.match(virtual.json.error, /only works with a SumUp test account/);
	assert.equal(virtual.json.details, undefined);

	const res = await call(app, 'POST', '/sumup/pair', { token: 'token-admin1', body: { pairing_code: 'abcd1234' } });
	assert.equal(res.status, 200);
	assert.equal(res.json.model, 'virtual-solo');
	assert.equal(db.docs.get('restaurant_secrets/r1').sumup_reader_id, 'rdr_1');

	const status = await call(app, 'GET', '/sumup/status', { token: 'token-admin1' });
	assert.deepEqual(status.json, {
		configured: true, connected_by: 'api_key', oauth_available: true, merchant_code: 'MC123', paired: true, online: true, state: 'IDLE',
	});
});

test('a payment shows the amount on the terminal once, and only SumUp can mark it paid', async () => {
	const { app, db, http } = setup({ secrets: paired() });
	const start = await call(app, 'POST', '/sumup/checkout', { token: 'token-waiter1', body: { amount: 2450, operation_id: OP } });
	assert.equal(start.status, 200);
	assert.equal(start.json.status, 'pending');
	const checkout = http.calls.find(c => c.path.endsWith('/checkout'));
	assert.deepEqual(checkout.data.total_amount, { currency: 'EUR', minor_unit: 2, value: 2450 });
	assert.deepEqual(checkout.data.affiliate, { app_id: 'com.ordrino.orderman', key: 'aff-key', foreign_transaction_id: OP });
	assert.match(checkout.data.return_url, /^https:\/\/api\.example\/sumup\/webhook\?t=/);

	// A retry after a lost answer never shows the amount a second time
	const again = await call(app, 'POST', '/sumup/checkout', { token: 'token-waiter1', body: { amount: 2450, operation_id: OP } });
	assert.equal(again.json.already_started, true);
	assert.equal(http.calls.filter(c => c.path.endsWith('/checkout')).length, 1);

	// The guest hasn't paid yet
	assert.equal((await call(app, 'GET', `/sumup/checkout/${OP}`, { token: 'token-waiter1' })).json.status, 'pending');

	// A webhook whose body claims success changes nothing while SumUp itself says pending
	const hookUrl = new URL(checkout.data.return_url);
	http.transaction = { status: 'PENDING', amount: 24.5 };
	await call(app, 'POST', `/sumup/webhook${hookUrl.search}`, { body: { payload: { status: 'SUCCESSFUL' } } });
	assert.equal(db.docs.get(`payment_operations/${OP}`).sumup_status, 'pending');

	// Paid: the webhook (or the app's next question) finds out from SumUp
	http.transaction = { status: 'SUCCESSFUL', amount: 24.5, transaction_code: 'TX42' };
	assert.equal((await call(app, 'POST', `/sumup/webhook${hookUrl.search}`, { body: {} })).status, 200);
	const op = db.docs.get(`payment_operations/${OP}`);
	assert.equal(op.sumup_status, 'successful');
	assert.equal(op.stage, 'done');
	const result = await call(app, 'GET', `/sumup/checkout/${OP}`, { token: 'token-waiter1' });
	assert.deepEqual(result.json, { status: 'successful', amount: 2450, transaction_code: 'TX42' });

	// Another restaurant can't look at it
	assert.equal((await call(app, 'GET', `/sumup/checkout/${OP}`, { token: 'token-waiter2' })).status, 404);
});

test('a declined or cancelled payment ends as failed', async () => {
	const { app, http } = setup({ secrets: paired() });
	await call(app, 'POST', '/sumup/checkout', { token: 'token-waiter1', body: { amount: 1000, operation_id: OP } });
	assert.equal((await call(app, 'POST', `/sumup/checkout/${OP}/cancel`, { token: 'token-waiter1' })).status, 200);
	assert.ok(http.calls.some(c => c.path.endsWith('/terminate')));
	http.transaction = { status: 'CANCELLED', amount: 10 };
	assert.equal((await call(app, 'GET', `/sumup/checkout/${OP}`, { token: 'token-waiter1' })).json.status, 'failed');
});

test('a busy or offline terminal gives a clear message and the waiter can retry', async () => {
	const { app, db, http } = setup({ secrets: paired() });
	http.checkoutError = 'READER_BUSY';
	const busy = await call(app, 'POST', '/sumup/checkout', { token: 'token-waiter1', body: { amount: 1000, operation_id: OP } });
	assert.equal(busy.status, 409);
	assert.match(busy.json.error, /busy/);
	assert.equal(db.docs.get(`payment_operations/${OP}`).stage, 'failed');

	http.checkoutError = null;
	const retry = await call(app, 'POST', '/sumup/checkout', { token: 'token-waiter1', body: { amount: 1000, operation_id: OP } });
	assert.equal(retry.status, 200);
	assert.equal(retry.json.status, 'pending');
});

test('without SumUp set up, or without the affiliate key, nothing reaches a terminal', async () => {
	const notSetUp = setup();
	const res = await call(notSetUp.app, 'POST', '/sumup/checkout', { token: 'token-waiter1', body: { amount: 1000, operation_id: OP } });
	assert.equal(res.status, 409);

	const noAffiliate = setup({ secrets: paired(), config: { sumupAffiliateKey: null } });
	const res2 = await call(noAffiliate.app, 'POST', '/sumup/checkout', { token: 'token-waiter1', body: { amount: 1000, operation_id: OP } });
	assert.equal(res2.status, 500);
	assert.equal(noAffiliate.http.calls.filter(c => c.path.endsWith('/checkout')).length, 0);
});

test('the webhook refuses links that were not signed by us', async () => {
	const { app } = setup({ secrets: paired() });
	assert.equal((await call(app, 'POST', '/sumup/webhook?t=forged', { body: {} })).status, 400);
	const otherKey = signedToken.sign({ rid: 'r1', op: OP }, 'e'.repeat(64), 60);
	assert.equal((await call(app, 'POST', `/sumup/webhook?t=${otherKey}`, { body: {} })).status, 400);
});

const oauthState = (rid = 'r1') => signedToken.sign({ rid, purpose: 'sumup' }, KEY, 600);

test('"Connect with SumUp" sends the manager to SumUp and stores the tokens encrypted', async () => {
	const { app, db } = setup({ secrets: { sumup_api_key: encrypt('sup_sk_good', KEY), sumup_merchant_code: 'MC123', sumup_reader_id: 'rdr_1' } });
	assert.equal((await call(app, 'POST', '/sumup/oauth/start', { token: 'token-waiter1' })).status, 403);
	const start = await call(app, 'POST', '/sumup/oauth/start', { token: 'token-admin1' });
	const url = new URL(start.json.url);
	assert.equal(url.origin + url.pathname, 'https://sumup.test/authorize');
	assert.equal(url.searchParams.get('client_id'), 'cid');
	assert.equal(url.searchParams.get('redirect_uri'), 'https://api.example/sumup/oauth/callback');
	assert.match(url.searchParams.get('scope'), /readers\.write/);
	const state = url.searchParams.get('state');
	assert.equal(signedToken.verify(state, KEY).rid, 'r1');

	// SumUp sends the browser back with a code
	const back = await call(app, 'GET', `/sumup/oauth/callback?code=good-code&state=${encodeURIComponent(state)}`);
	assert.equal(back.status, 200);
	assert.match(back.text, /SumUp connected/);
	const stored = db.docs.get('restaurant_secrets/r1');
	assert.equal(decrypt(stored.sumup_refresh_token, KEY), 'rt-1');
	assert.equal(decrypt(stored.sumup_access_token, KEY), 'at-1');
	assert.equal(stored.sumup_api_key, null); // the pasted key is replaced
	assert.equal(stored.sumup_reader_id, 'rdr_1'); // same SumUp account: the terminal stays paired

	const status = await call(app, 'GET', '/sumup/status', { token: 'token-admin1' });
	assert.equal(status.json.connected_by, 'oauth');
});

test('the SumUp login link only works for the restaurant that started it', async () => {
	const { app, db } = setup();
	const forged = await call(app, 'GET', '/sumup/oauth/callback?code=good-code&state=forged');
	assert.equal(forged.status, 400);
	const otherPurpose = signedToken.sign({ rid: 'r1' }, KEY, 600); // e.g. a Stripe link
	assert.equal((await call(app, 'GET', `/sumup/oauth/callback?code=good-code&state=${otherPurpose}`)).status, 400);
	// The manager pressed "Deny" at SumUp
	const denied = await call(app, 'GET', `/sumup/oauth/callback?error=access_denied&state=${oauthState()}`);
	assert.match(denied.text, /Not connected/);
	assert.equal(db.docs.get('restaurant_secrets/r1').sumup_refresh_token, undefined);
});

test('an expired access token is renewed once and kept', async () => {
	const { app, db, http } = setup({
		secrets: {
			sumup_refresh_token: encrypt('rt-1', KEY), sumup_access_token: encrypt('at-1', KEY), sumup_access_expires_at: 1,
			sumup_merchant_code: 'MC123', sumup_reader_id: 'rdr_1',
		},
	});
	const res = await call(app, 'POST', '/sumup/checkout', { token: 'token-waiter1', body: { amount: 1000, operation_id: OP } });
	assert.equal(res.status, 200);
	assert.equal(http.calls.filter(c => c.path === '/token').length, 1);
	assert.equal(http.calls.find(c => c.path.endsWith('/checkout')).auth, 'Bearer at-2');
	const stored = db.docs.get('restaurant_secrets/r1');
	assert.equal(decrypt(stored.sumup_access_token, KEY), 'at-2');
	assert.equal(decrypt(stored.sumup_refresh_token, KEY), 'rt-1'); // SumUp sent no new one: keep it
	assert.ok(stored.sumup_access_expires_at > Date.now());

	// The next request uses the stored token without renewing
	await call(app, 'GET', `/sumup/checkout/${OP}`, { token: 'token-waiter1' });
	assert.equal(http.calls.filter(c => c.path === '/token').length, 1);
});

test('when the restaurant removes Ordrino in SumUp, staff are told to connect again', async () => {
	const { app, http } = setup({
		secrets: { sumup_refresh_token: encrypt('rt-1', KEY), sumup_access_expires_at: 1, sumup_merchant_code: 'MC123', sumup_reader_id: 'rdr_1' },
	});
	http.revoked = true;
	const res = await call(app, 'POST', '/sumup/checkout', { token: 'token-waiter1', body: { amount: 1000, operation_id: OP } });
	assert.equal(res.status, 409);
	assert.match(res.json.error, /connect SumUp again/);
	assert.equal(http.calls.filter(c => c.path.endsWith('/checkout')).length, 0);
});

test('disconnecting removes every SumUp secret, and without the OAuth app only API keys work', async () => {
	const { app, db } = setup({ secrets: paired() });
	assert.equal((await call(app, 'POST', '/sumup/disconnect', { token: 'token-admin1' })).status, 200);
	const stored = db.docs.get('restaurant_secrets/r1');
	for (const field of ['sumup_api_key', 'sumup_refresh_token', 'sumup_access_token', 'sumup_merchant_code', 'sumup_reader_id']) {
		assert.equal(stored[field], null, field);
	}
	assert.equal((await call(app, 'GET', '/sumup/status', { token: 'token-admin1' })).json.configured, false);

	const noOauth = setup({ config: { sumupClientId: null } });
	assert.equal((await call(noOauth.app, 'POST', '/sumup/oauth/start', { token: 'token-admin1' })).status, 409);
});
