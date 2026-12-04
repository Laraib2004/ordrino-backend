// Firestore security rules tests. Run with: npm run test:rules (starts the Firestore emulator).
const test = require('node:test');
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const firestore = require('firebase/compat/app').default.firestore;
require('firebase/compat/firestore');

let env;
const as = (uid) => env.authenticatedContext(uid).firestore();

test.before(async () => {
	env = await initializeTestEnvironment({
		projectId: 'demo-ordrino',
		firestore: { rules: fs.readFileSync(path.join(__dirname, 'firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8085 },
	});
	await env.withSecurityRulesDisabled(async (ctx) => {
		const db = ctx.firestore();
		const users = {
			admin1: { role: 'admin', restaurantId: 'r1' },
			waiter1: { role: 'waiter', restaurantId: 'r1' },
			cook1: { role: 'kitchen_preparer', restaurantId: 'r1' },
			admin2: { role: 'admin', restaurantId: 'r2' },
		};
		for (const [uid, data] of Object.entries(users)) await db.doc(`users/${uid}`).set(data);
		await db.doc('restaurants/r1').set({ name: 'Trattoria', api_domain: 'https://api.example' });
		await db.doc('restaurant_secrets/r1').set({ stripe_secret_key: 'enc' });
		await db.doc('restaurants/r1/tables/t1').set({ number: 1, status: 'Available', totalPrice: 0 });
		await db.doc('restaurants/r1/menuItems/m1').set({ name: 'Pizza', price: 9 });
		await db.doc('restaurants/r1/orderQueue/q1').set({ status: 'New', tableNr: 1, totalPrice: 9 });
		await db.doc('restaurants/r1/orderQueue/q2').set({ status: 'Served', tableNr: 1, totalPrice: 9 });
		await db.doc('config/app_update').set({ version_code: 1 });
	});
});

test.after(async () => env && env.cleanup());

test('signed-out users and users without a profile see nothing', async () => {
	await assertFails(env.unauthenticatedContext().firestore().doc('restaurants/r1').get());
	await assertFails(as('stranger').doc('restaurants/r1').get());
	await assertFails(as('stranger').doc('restaurants/r1/tables/t1').get());
});

test('restaurants are isolated from each other', async () => {
	await assertSucceeds(as('admin1').doc('restaurants/r1').get());
	await assertFails(as('admin2').doc('restaurants/r1').get());
	await assertFails(as('admin2').doc('restaurants/r1/menuItems/m1').get());
	await assertFails(as('admin2').doc('restaurants/r1/tables/t1').update({ totalPrice: 0 }));
});

test('secrets and the receipt index are never readable by the app', async () => {
	await assertFails(as('admin1').doc('restaurant_secrets/r1').get());
	await assertFails(as('admin1').doc('fiscal_receipts/x').get());
});

test('staff cannot change their own role or restaurant', async () => {
	await assertSucceeds(as('waiter1').doc('users/waiter1').get());
	await assertFails(as('waiter1').doc('users/waiter1').update({ role: 'admin' }));
	await assertFails(as('stranger').doc('users/stranger').set({ role: 'admin', restaurantId: 'r1' }));
	await assertFails(as('waiter1').doc('users/admin1').get());
	await assertSucceeds(as('admin1').doc('users/waiter1').get());
});

test('only admins edit the menu, tables and restaurant details', async () => {
	await assertFails(as('waiter1').doc('restaurants/r1/menuItems/m2').set({ name: 'Free beer', price: 0 }));
	await assertSucceeds(as('admin1').doc('restaurants/r1/menuItems/m2').set({ name: 'Tiramisu', price: 5 }));
	await assertFails(as('waiter1').doc('restaurants/r1/tables/t9').set({ number: 9 }));
	await assertSucceeds(as('admin1').doc('restaurants/r1').update({ default_vat_rate: '10' }));
	await assertFails(as('waiter1').doc('restaurants/r1').update({ default_vat_rate: '4' }));
	// Quick notes for the waiters (e.g. the flavours), set or reset to the defaults
	await assertSucceeds(as('admin1').doc('restaurants/r1').update({ quick_notes: ['Hot', 'Mild'], name: 'Trattoria' }));
	await assertSucceeds(as('admin1').doc('restaurants/r1').update({ quick_notes: firestore.FieldValue.delete() }));
	await assertFails(as('waiter1').doc('restaurants/r1').update({ quick_notes: ['Free beer'] }));
	await assertFails(as('admin2').doc('restaurants/r1').update({ quick_notes: ['Hot'] }));
	// The Nexi terminal on the restaurant's network
	await assertSucceeds(as('admin1').doc('restaurants/r1').update({
		card_mode: 'nexi_ecr', nexi_terminal_ip: '192.168.1.60', nexi_terminal_port: '9999', nexi_terminal_id: '',
	}));
	await assertFails(as('waiter1').doc('restaurants/r1').update({ nexi_terminal_ip: '10.0.0.66' }));
	// The backend URL receives login tokens: not even an admin may redirect it
	await assertFails(as('admin1').doc('restaurants/r1').update({ api_domain: 'https://evil.example' }));
});

test('waiters take orders', async () => {
	const db = as('waiter1');
	await assertSucceeds(db.doc('restaurants/r1/tables/t1/currentOrder/m1').set({ name: 'Pizza', quantity: 1 }));
	await assertSucceeds(db.doc('restaurants/r1/tables/t1').update({ status: 'Occupied', totalPrice: 9 }));
	await assertSucceeds(db.collection('restaurants/r1/orderQueue').add({ status: 'New', tableNr: 1 }));
	await assertSucceeds(db.collection('restaurants/r1/tables/t1/historyReceiptToday').add({ url: 'u', voided: false }));
});

test('kitchen staff only move tickets along', async () => {
	const db = as('cook1');
	await assertSucceeds(db.doc('restaurants/r1/orderQueue/q1').update({ status: 'Preparing' }));
	await assertFails(db.doc('restaurants/r1/orderQueue/q1').update({ totalPrice: 0 }));
	await assertFails(db.doc('restaurants/r1/orderQueue/q1').delete());
	await assertSucceeds(db.doc('restaurants/r1/orderQueue/q2').delete());
	await assertFails(db.doc('restaurants/r1/tables/t1/currentOrder/m1').delete());
	await assertFails(db.collection('restaurants/r1/tables/t1/historyReceiptToday').get());
});

test('app update info is readable but not writable', async () => {
	await assertSucceeds(as('cook1').doc('config/app_update').get());
	await assertFails(as('admin1').doc('config/app_update').set({ apk_url: 'https://evil.example/app.apk' }));
});

test('every payment is logged, and only the closing marks it, once', async () => {
	const sale = { total_cents: 1950, tip_cents: 0, method: 'cash', closure_id: null };
	const ref = await assertSucceeds(as('waiter1').collection('restaurants/r1/sales').add(sale));
	await assertFails(as('cook1').collection('restaurants/r1/sales').add(sale));
	await assertFails(as('waiter1').collection('restaurants/r1/sales').add({ ...sale, closure_id: 'c0' }));
	await assertFails(as('waiter1').collection('restaurants/r1/sales').add({ ...sale, total_cents: '19.50' }));
	// A waiter can check one entry by its id (after a lost answer), but not list the money
	await assertSucceeds(as('waiter1').doc(ref.path).get());
	await assertSucceeds(as('waiter1').doc('restaurants/r1/sales/not-saved-yet').get());
	await assertFails(as('waiter1').collection('restaurants/r1/sales').get());
	await assertFails(as('cook1').doc(ref.path).get());
	// Only the manager lists them and closes the day
	await assertSucceeds(as('admin1').collection('restaurants/r1/sales').get());
	await assertFails(as('waiter1').doc(ref.path).update({ closure_id: 'c1' }));
	await assertFails(as('admin1').doc(ref.path).update({ total_cents: 0 }));
	await assertSucceeds(as('admin1').doc(ref.path).update({ closure_id: 'c1' }));
	await assertFails(as('admin1').doc(ref.path).update({ closure_id: 'c2' })); // already closed
	await assertFails(as('admin1').doc(ref.path).delete());
	await assertFails(as('admin2').collection('restaurants/r1/sales').get());
});

test('closings are written once by the manager and never changed', async () => {
	const closing = { z_number: '12', total_cents: 1950 };
	await assertFails(as('waiter1').collection('restaurants/r1/closures').add(closing));
	const ref = await assertSucceeds(as('admin1').collection('restaurants/r1/closures').add(closing));
	await assertSucceeds(as('admin1').doc(ref.path).get());
	await assertFails(as('admin1').doc(ref.path).update({ total_cents: 0 }));
	await assertFails(as('admin1').doc(ref.path).delete());
	await assertFails(as('waiter1').doc(ref.path).get());
});

test('managers save several fiscal printers and ticket printers; the print hub marks tickets printed', async () => {
	await assertSucceeds(as('admin1').doc('restaurants/r1').update({
		fiscal_printers: [{ id: 'a', name: 'Cassa 1', ip: '192.168.1.50' }],
		station_printers: { kitchen: '192.168.1.60' },
	}));
	await assertFails(as('waiter1').doc('restaurants/r1').update({ station_printers: {} }));
	await assertSucceeds(as('cook1').doc('restaurants/r1/orderQueue/q1').update({ printed_at: firestore.FieldValue.serverTimestamp() }));
	await assertFails(as('cook1').doc('restaurants/r1/orderQueue/q1').update({ printed_at: null, totalPrice: 0 }));
});

test('change slips are written by the front of house and cleared by the print hub', async () => {
	const job = { station: 'kitchen', table: 5, moved_to: null, lines: [{ name: 'Gulasch', note: null, delta: -1 }] };
	const ref = await assertSucceeds(as('waiter1').collection('restaurants/r1/printJobs').add(job));
	await assertFails(as('cook1').collection('restaurants/r1/printJobs').add(job));
	await assertFails(as('waiter1').collection('restaurants/r1/printJobs').add({ table: 5 }));
	await assertFails(as('waiter1').doc(ref.path).update({ table: 6 }));
	await assertSucceeds(as('cook1').collection('restaurants/r1/printJobs').get());
	await assertFails(as('admin2').collection('restaurants/r1/printJobs').get());
	await assertSucceeds(as('cook1').doc(ref.path).delete());
});
