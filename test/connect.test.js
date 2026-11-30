const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createStripeService } = require('../src/services/stripe');
const signedToken = require('../src/lib/signedToken');
const { fakeDb, fakeAdmin, fakeAuth } = require('./fakes');

const KEY = 'c'.repeat(64);
const config = { encryptionKey: KEY, publicBaseUrl: 'https://api.example', stripePlatformKey: 'sk_platform', platformFeeBps: 100 };

// Like stripe-node: after the params, an object must be a real request-options hash
// ({ stripeAccount, idempotencyKey, ... }); an empty {} is "Unknown arguments".
const OPTION_KEYS = ['stripeAccount', 'idempotencyKey', 'apiVersion', 'maxNetworkRetries', 'timeout'];
function checkArgs(args) {
	const objects = args.filter(a => a && typeof a === 'object');
	if (objects.length < 2) return;
	const options = objects[objects.length - 1];
	const keys = Object.keys(options);
	if (keys.length === 0 || !keys.every(k => OPTION_KEYS.includes(k))) throw new Error('Stripe: Unknown arguments');
}

// A Stripe client that records every call with its request options
function fakeStripeClient(calls) {
	const rec = (name, result) => async (...args) => {
		checkArgs(args);
		calls.push({ name, args });
		return typeof result === 'function' ? result(...args) : result;
	};
	return {
		accounts: { create: rec('accounts.create', { id: 'acct_new' }), retrieve: rec('accounts.retrieve', { id: 'acct_own', charges_enabled: true, details_submitted: true }) },
		accountLinks: { create: rec('accountLinks.create', (p) => ({ url: `https://connect.stripe.test/${p.account}` })) },
		terminal: {
			readers: {
				list: rec('readers.list', {
					data: [
						{ serial_number: 'old-install', device_type: 'mobile_phone_reader', last_seen_at: Date.now() - 200 * 86400000 },
						{ serial_number: 'phone-a', device_type: 'mobile_phone_reader', last_seen_at: Date.now() - 86400000 },
						{ serial_number: 'phone-b', device_type: 'mobile_phone_reader', last_seen_at: Date.now() - 60000 },
					],
				}),
			},
			connectionTokens: { create: rec('connectionTokens.create', { secret: 'pst_1' }) },
			locations: { create: rec('locations.create', { id: 'tml_1' }) },
		},
		paymentIntents: {
			create: rec('paymentIntents.create', (p) => ({ id: 'pi_1', client_secret: 'secret', amount: p.amount })),
			retrieve: rec('paymentIntents.retrieve', { id: 'pi_1', metadata: { restaurant_id: 'r1' } }),
			capture: rec('paymentIntents.capture', { id: 'pi_1', status: 'succeeded', amount_received: 1000 }),
		},
	};
}

function setup(secrets = {}) {
	const calls = [];
	const db = fakeDb({
		'users/admin1': { role: 'admin', restaurantId: 'r1' },
		'users/waiter1': { role: 'waiter', restaurantId: 'r1' },
		'restaurants/r1': { name: 'Trattoria', address: 'Via Roma 1', city: 'Bolzano', postal_code: '39100', country: 'IT' },
		'restaurant_secrets/r1': secrets,
	});
	const stripe = createStripeService({
		platformKey: config.stripePlatformKey, platformFeeBps: config.platformFeeBps,
		stripeFactory: (key) => { calls.push({ name: 'client', args: [key] }); return fakeStripeClient(calls); },
	});
	const auth = { ...fakeAuth, getUser: async () => ({ email: 'maria@trattoria.it' }) };
	const app = createApp({ config, db, auth, admin: fakeAdmin, services: { stripe, acube: {} } });
	return { app, db, calls };
}

async function call(app, method, path, { token, body } = {}) {
	const server = app.listen(0);
	try {
		const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
			method, redirect: 'manual',
			headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
			body: body ? JSON.stringify(body) : undefined,
		});
		const text = await res.text();
		let json;
		try { json = JSON.parse(text); } catch (e) { json = undefined; }
		return { status: res.status, json, text, location: res.headers.get('location') };
	} finally {
		server.close();
	}
}

test('a manager starts onboarding: one connected account is created and remembered', async () => {
	const { app, db, calls } = setup();
	const res = await call(app, 'POST', '/connect/onboarding', { token: 'token-admin1' });
	assert.equal(res.status, 200);
	assert.equal(res.json.url, 'https://connect.stripe.test/acct_new');
	assert.equal(db.docs.get('restaurant_secrets/r1').stripe_account_id, 'acct_new');
	const created = calls.find(c => c.name === 'accounts.create').args[0];
	assert.equal(created.type, 'standard');
	assert.equal(created.email, 'maria@trattoria.it');
	const link = calls.find(c => c.name === 'accountLinks.create').args[0];
	assert.match(link.refresh_url, /^https:\/\/api\.example\/connect\/refresh\?t=/);

	// A second tap reuses the same account
	await call(app, 'POST', '/connect/onboarding', { token: 'token-admin1' });
	assert.equal(calls.filter(c => c.name === 'accounts.create').length, 1);
});

test('waiters cannot start onboarding', async () => {
	const { app } = setup();
	assert.equal((await call(app, 'POST', '/connect/onboarding', { token: 'token-waiter1' })).status, 403);
});

test('payments go to the connected account with the platform fee', async () => {
	const { app, calls } = setup({ stripe_account_id: 'acct_r1' });
	const res = await call(app, 'POST', '/create_payment_intent', { token: 'token-waiter1', body: { amount: 2500 } });
	assert.equal(res.status, 200);
	const [params, opts] = calls.find(c => c.name === 'paymentIntents.create').args;
	assert.deepEqual(opts, { stripeAccount: 'acct_r1' });
	assert.equal(params.application_fee_amount, 25); // 1% of 25.00
	assert.ok(calls.every(c => c.name !== 'client' || c.args[0] === 'sk_platform'));

	await call(app, 'POST', '/connection_token', { token: 'token-waiter1', body: {} });
	assert.deepEqual(calls.find(c => c.name === 'connectionTokens.create').args[1], { stripeAccount: 'acct_r1' });
});

test('restaurants with their own key keep working, without a platform fee', async () => {
	const { encrypt } = require('../src/lib/crypto');
	const { app, calls } = setup({ stripe_secret_key: encrypt('sk_own', KEY) });
	await call(app, 'POST', '/create_payment_intent', { token: 'token-waiter1', body: { amount: 2500 } });
	assert.ok(calls.some(c => c.name === 'client' && c.args[0] === 'sk_own'));
	const [params, opts] = calls.find(c => c.name === 'paymentIntents.create').args;
	assert.equal(opts, undefined); // stripe-node rejects an empty {}
	assert.equal(params.application_fee_amount, undefined);
});

test('the Terminal location is created once in the connected account', async () => {
	const { app, db, calls } = setup({ stripe_account_id: 'acct_r1' });
	const res = await call(app, 'POST', '/terminal_location', { token: 'token-waiter1', body: {} });
	assert.equal(res.json.location_id, 'tml_1');
	assert.equal(db.docs.get('restaurant_secrets/r1').stripe_location_id, 'tml_1');
	assert.deepEqual(calls.find(c => c.name === 'locations.create').args[1], { stripeAccount: 'acct_r1' });
});

test('refresh links must be signed by the server', async () => {
	const { app } = setup({ stripe_account_id: 'acct_r1' });
	assert.equal((await call(app, 'GET', '/connect/refresh?t=forged.token')).status, 400);
	const good = signedToken.sign({ rid: 'r1' }, KEY, 60);
	const res = await call(app, 'GET', `/connect/refresh?t=${good}`);
	assert.equal(res.status, 303);
	assert.equal(res.location, 'https://connect.stripe.test/acct_r1');
});

test('signed tokens expire and detect tampering', () => {
	const token = signedToken.sign({ rid: 'r1' }, KEY, 60);
	assert.equal(signedToken.verify(token, KEY).rid, 'r1');
	assert.equal(signedToken.verify(token.slice(0, -2) + 'xx', KEY), null);
	assert.equal(signedToken.verify(signedToken.sign({ rid: 'r1' }, KEY, -1), KEY), null);
	assert.equal(signedToken.verify(token, 'd'.repeat(64)), null);
});

test('a restaurant with its own Stripe key takes card payments (no empty request options)', async () => {
	const { encrypt } = require('../src/lib/crypto');
	const { app, calls } = setup({ stripe_secret_key: encrypt('sk_test_own', KEY) });
	const token = await call(app, 'POST', '/connection_token', { token: 'token-waiter1' });
	assert.equal(token.status, 200);
	assert.equal(token.json.secret, 'pst_1');
	const intent = await call(app, 'POST', '/create_payment_intent', {
		token: 'token-waiter1', body: { amount: 1000, operation_id: 'op-own-key-0000000001' },
	});
	assert.equal(intent.status, 200);
	assert.deepEqual(calls.find(c => c.name === 'client').args, ['sk_test_own']);
});

test('the Terminal location gets a two-letter country even when the restaurant says "Italy"', async () => {
	const { app, db, calls } = setup({ stripe_account_id: 'acct_r1' });
	db.docs.set('restaurants/r1', { ...db.docs.get('restaurants/r1'), country: 'Italy' });
	const res = await call(app, 'POST', '/terminal_location', { token: 'token-waiter1', body: {} });
	assert.equal(res.status, 200);
	assert.equal(calls.find(c => c.name === 'locations.create').args[0].address.country, 'IT');
});

test('managers get the data for the POS link: account id and recently used Tap to Pay phones', async () => {
	const { app, calls } = setup({ stripe_account_id: 'acct_r1' });
	const res = await call(app, 'GET', '/connect/pos_link', { token: 'token-admin1' });
	assert.equal(res.status, 200);
	assert.equal(res.json.acquirer, 'Stripe Technology Europe, Limited');
	assert.equal(res.json.account_id, 'acct_r1');
	// Newest first; installs not used for 90 days are left out
	assert.deepEqual(res.json.readers.map(r => r.serial_number), ['phone-b', 'phone-a']);
	assert.deepEqual(calls.find(c => c.name === 'readers.list').args[1], { stripeAccount: 'acct_r1' });
});

test('POS link with an own Stripe key reads the account id from Stripe; waiters may not see it', async () => {
	const { encrypt } = require('../src/lib/crypto');
	const { app } = setup({ stripe_secret_key: encrypt('sk_test_own', KEY) });
	const res = await call(app, 'GET', '/connect/pos_link', { token: 'token-admin1' });
	assert.equal(res.json.account_id, 'acct_own');
	const waiter = await call(app, 'GET', '/connect/pos_link', { token: 'token-waiter1' });
	assert.equal(waiter.status, 403);
	const none = setup();
	assert.deepEqual((await call(none.app, 'GET', '/connect/pos_link', { token: 'token-admin1' })).json, { stripe: false });
});
