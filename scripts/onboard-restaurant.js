// Adds a new restaurant (client) to Ordrino in one step.
//
//   node scripts/onboard-restaurant.js --name "Trattoria da Anna" --manager-email anna@example.it \
//        --manager-name Anna --address "Via Roma 1" --postal-code 39100 --city Bolzano --province BZ \
//        --vat IT01234567890 [--acube-email x --acube-password y] [--default-vat 10] [--apply]
//
// Without --apply it only prints what it would do. It creates:
//   restaurants/{id}         business details shown on receipts
//   restaurant_secrets/{id}  A-Cube login (encrypted), if given
//   the manager's login      + a link for the manager to choose a password
// The manager then signs in to the app, adds the staff in "Staff" and connects Stripe in
// "Restaurant details" (Stripe Connect) - no keys are exchanged.
require('dotenv').config();
const admin = require('firebase-admin');
const { loadConfig, serviceAccountOf } = require('../src/config');
const { encrypt } = require('../src/lib/crypto');
const { normalizeVatCode } = require('../src/services/tax');

function args() {
	const out = {};
	const argv = process.argv.slice(2);
	for (let i = 0; i < argv.length; i++) {
		if (!argv[i].startsWith('--')) continue;
		const key = argv[i].slice(2);
		const next = argv[i + 1];
		if (next === undefined || next.startsWith('--')) out[key] = true;
		else out[key] = argv[++i];
	}
	return out;
}

function fail(message) {
	console.error('Error: ' + message);
	process.exit(1);
}

(async () => {
	const a = args();
	for (const required of ['name', 'manager-email', 'address', 'postal-code', 'city', 'province', 'vat']) {
		if (!a[required] || a[required] === true) fail(`--${required} is required`);
	}
	if (Boolean(a['acube-email']) !== Boolean(a['acube-password'])) fail('give both --acube-email and --acube-password, or neither');
	const defaultVat = normalizeVatCode(a['default-vat'] || '10');
	if (!defaultVat) fail('--default-vat must be 4, 5, 10 or 22');

	const config = loadConfig();
	admin.initializeApp({ credential: admin.credential.cert(serviceAccountOf(config)) });
	const db = admin.firestore();

	const email = String(a['manager-email']).toLowerCase();
	const existing = await admin.auth().getUserByEmail(email).catch(() => null);
	if (existing) fail(`an account for ${email} already exists`);

	const restaurantRef = db.collection('restaurants').doc();
	const restaurant = {
		name: a.name,
		address: a.address,
		postal_code: String(a['postal-code']),
		city: a.city,
		province: String(a.province).toUpperCase(),
		country: 'IT',
		vat_number: String(a.vat).toUpperCase().replace(/\s/g, ''),
		recipient_code: a['recipient-code'] || '0000000',
		default_vat_rate: defaultVat,
		tax_mode: 'manual',
		api_domain: config.publicBaseUrl || 'https://ordrino-backend.onrender.com',
		created_at: admin.firestore.FieldValue.serverTimestamp(),
	};

	console.log(`Restaurant ${restaurantRef.id}:`, { ...restaurant, created_at: undefined });
	console.log(`Manager login: ${email}${a['manager-name'] ? ` (${a['manager-name']})` : ''}`);
	console.log(`A-Cube: ${a['acube-email'] ? a['acube-email'] : 'not set (add later in restaurant_secrets)'}`);
	if (!a.apply) {
		console.log('\nDry run only. Re-run with --apply to create it.');
		process.exit(0);
	}

	await restaurantRef.set(restaurant);
	if (a['acube-email']) {
		await db.collection('restaurant_secrets').doc(restaurantRef.id).set({
			acube_email: a['acube-email'],
			acube_password: encrypt(a['acube-password'], config.encryptionKey),
		});
	}
	const user = await admin.auth().createUser({ email, displayName: a['manager-name'] || undefined });
	await db.collection('users').doc(user.uid).set({
		role: 'admin', restaurantId: restaurantRef.id, email, name: a['manager-name'] || '',
	});
	const passwordLink = await admin.auth().generatePasswordResetLink(email);

	console.log(`\nCreated. Send this to the manager (valid for a limited time) to choose a password:\n${passwordLink}`);
	console.log('\nNext, the manager signs in to the Ordrino app and:');
	console.log('  1. "Restaurant details" -> "Set up card payments" (connects their Stripe account)');
	console.log('  2. "Set up tables", "Menu" and "Staff"');
	process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
