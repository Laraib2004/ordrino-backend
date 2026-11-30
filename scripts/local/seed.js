// Fills the LOCAL Firebase emulators (never the live project) with a test restaurant:
// logins, two tables and a small menu with kitchen, bar and pizzeria items.
// See docs/LOCAL-TESTING.md.
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
	console.error('Refusing to run: FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST must point at the emulators');
	process.exit(1);
}
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const admin = require('firebase-admin');
const { encrypt } = require('../../src/lib/crypto');

admin.initializeApp({ projectId: 'orderman-a6fda' });
const db = admin.firestore();
const RID = 'local-test-restaurant';
const R = `restaurants/${RID}`;
const PASSWORD = 'test1234';
const USERS = [
	{ email: 'admin@test.local', role: 'admin', name: 'Maria' },
	{ email: 'waiter@test.local', role: 'waiter', name: 'Giovanni' },
	{ email: 'kitchen@test.local', role: 'kitchen_preparer', name: 'Luca' },
	{ email: 'pizza@test.local', role: 'pizzeria_preparer', name: 'Enzo' },
];

(async () => {
	await db.doc(R).set({
		name: 'Trattoria Prova', address: 'Via Roma 1', postal_code: '39100', city: 'Bolzano', province: 'BZ',
		country: 'IT', vat_number: 'IT01234567890', recipient_code: '0000000',
		// The Android emulator reaches this computer at 10.0.2.2
		api_domain: 'http://10.0.2.2:3000', default_vat_rate: '10',
	});
	// Login for the A-Cube stand-in (scripts/local/mock-acube.js)
	await db.doc(`restaurant_secrets/${RID}`).set({
		acube_email: 'mock@acube.local', acube_password: encrypt('mock', process.env.ENCRYPTION_KEY),
	});
	for (const u of USERS) {
		const user = await admin.auth().createUser({ email: u.email, password: PASSWORD })
			.catch(() => admin.auth().getUserByEmail(u.email));
		await db.doc(`users/${user.uid}`).set({ role: u.role, restaurantId: RID, email: u.email, name: u.name });
	}
	await db.doc(`${R}/tables/t1`).set({ number: 1, capacity: 4, section: 'Indoor', status: 'Available', totalPrice: 0 });
	await db.doc(`${R}/tables/t2`).set({ number: 2, capacity: 2, section: 'Indoor', status: 'Available', totalPrice: 0 });
	const menu = {
		pasta: { name: 'Pasta gamberetti', price: 14, category: 'Main Course', type: 'Food', station: 'kitchen', vatRate: '10' },
		pizza: { name: 'Pizza Margherita', price: 9, category: 'Main Course', type: 'Food', station: 'pizzeria', vatRate: '10' },
		birra: { name: 'Birra', price: 4.5, category: 'Beer', type: 'Drink', station: 'bar', vatRate: '22' },
	};
	for (const [id, item] of Object.entries(menu)) {
		await db.doc(`${R}/menuItems/${id}`).set({ ...item, available: true, description: '' });
	}
	await db.doc('config/app_update').set({ version_code: 1, apk_url: 'https://example.invalid/app.apk' });
	console.log(`Seeded ${RID}. Logins (password "${PASSWORD}"): ${USERS.map(u => u.email).join(', ')}`);
	process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
