const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { fakeDb, fakeAdmin, fakeAuth } = require('./fakes');

function setup() {
	const db = fakeDb({
		'users/admin1': { role: 'admin', restaurantId: 'r1', name: 'Maria' },
		'users/waiter1': { role: 'waiter', restaurantId: 'r1', name: 'Giovanni' },
		'users/admin2': { role: 'admin', restaurantId: 'r2', name: 'Other' },
		'users/waiter2': { role: 'waiter', restaurantId: 'r2', name: 'Other waiter' },
		'restaurants/r1': { name: 'Trattoria' },
	});
	const events = [];
	const auth = {
		...fakeAuth,
		async createUser({ email }) {
			if (email === 'taken@test.it') throw Object.assign(new Error('exists'), { code: 'auth/email-already-exists' });
			events.push(['create', email]);
			return { uid: 'new-' + email.split('@')[0] };
		},
		async updateUser(uid, props) { events.push(['update', uid, props]); },
		async revokeRefreshTokens(uid) { events.push(['revoke', uid]); },
	};
	const app = createApp({ config: { encryptionKey: 'a'.repeat(64) }, db, auth, admin: fakeAdmin, services: { stripe: {}, acube: {} } });
	return { app, db, events };
}

async function call(app, method, path, { token, body } = {}) {
	const server = app.listen(0);
	try {
		const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
			method,
			headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
			body: body ? JSON.stringify(body) : undefined,
		});
		return { status: res.status, json: await res.json().catch(() => undefined) };
	} finally {
		server.close();
	}
}

const newWaiter = { name: 'Anna', email: 'Anna@Trattoria.it', password: 'secret123', role: 'waiter' };

test('managers see only their own staff', async () => {
	const { app } = setup();
	const res = await call(app, 'GET', '/staff', { token: 'token-admin1' });
	assert.deepEqual(res.json.staff.map(s => s.name), ['Giovanni', 'Maria']);
});

test('a manager adds a waiter to their own restaurant', async () => {
	const { app, db } = setup();
	const res = await call(app, 'POST', '/staff', { token: 'token-admin1', body: newWaiter });
	assert.equal(res.status, 201);
	assert.deepEqual(db.docs.get('users/new-anna'), { name: 'Anna', email: 'anna@trattoria.it', role: 'waiter', restaurantId: 'r1' });
});

test('staff cannot be made managers, and waiters cannot add staff', async () => {
	const { app } = setup();
	assert.equal((await call(app, 'POST', '/staff', { token: 'token-admin1', body: { ...newWaiter, role: 'admin' } })).status, 400);
	assert.equal((await call(app, 'POST', '/staff', { token: 'token-waiter1', body: newWaiter })).status, 403);
	assert.equal((await call(app, 'POST', '/staff', { token: 'token-admin1', body: { ...newWaiter, password: 'short' } })).status, 400);
	assert.equal((await call(app, 'POST', '/staff', { token: 'token-admin1', body: { ...newWaiter, email: 'taken@test.it' } })).status, 409);
});

test('removing staff disables the login immediately', async () => {
	const { app, db, events } = setup();
	const res = await call(app, 'DELETE', '/staff/waiter1', { token: 'token-admin1' });
	assert.equal(res.status, 200);
	assert.equal(db.docs.has('users/waiter1'), false);
	assert.deepEqual(events, [['update', 'waiter1', { disabled: true }], ['revoke', 'waiter1']]);
});

test('managers cannot remove other restaurants\' staff, managers, or themselves', async () => {
	const { app, events } = setup();
	assert.equal((await call(app, 'DELETE', '/staff/waiter2', { token: 'token-admin1' })).status, 404);
	assert.equal((await call(app, 'DELETE', '/staff/admin1', { token: 'token-admin1' })).status, 400);
	assert.equal((await call(app, 'DELETE', '/staff/admin2', { token: 'token-admin1' })).status, 404);
	assert.deepEqual(events, []);
});
