// One-off migration for the Firestore security rules. Usage:
//   node scripts/migrate-secrets.js          dry run, prints what would change
//   node scripts/migrate-secrets.js --apply  writes the changes
//
// 1. Moves stripe_secret_key / acube_email / acube_password from restaurants/{id} (readable by
//    staff) to restaurant_secrets/{id} (server only).
// 2. Indexes receipts issued before fiscal_receipts existed, from the receipt URLs stored in
//    tables/*/historyReceiptToday, so their QR codes and Storno keep working.
require('dotenv').config();
const admin = require('firebase-admin');
const { SECRET_FIELDS } = require('../src/services/restaurants');
const { loadConfig, serviceAccountOf } = require('../src/config');

const apply = process.argv.includes('--apply');
admin.initializeApp({ credential: admin.credential.cert(serviceAccountOf(loadConfig())) });
const db = admin.firestore();

(async () => {
	for (const restaurant of (await db.collection('restaurants').get()).docs) {
		const data = restaurant.data();
		const secrets = Object.fromEntries(SECRET_FIELDS.filter(f => data[f] !== undefined).map(f => [f, data[f]]));
		if (Object.keys(secrets).length) {
			console.log(`${restaurant.id}: move ${Object.keys(secrets).join(', ')} to restaurant_secrets`);
			if (apply) {
				await db.collection('restaurant_secrets').doc(restaurant.id).set(secrets, { merge: true });
				const removal = Object.fromEntries(Object.keys(secrets).map(f => [f, admin.firestore.FieldValue.delete()]));
				await restaurant.ref.update(removal);
			}
		}

		let indexed = 0;
		for (const table of (await restaurant.ref.collection('tables').get()).docs) {
			for (const receipt of (await table.ref.collection('historyReceiptToday').get()).docs) {
				for (const field of ['url']) {
					const match = String(receipt.get(field) || '').match(/([0-9a-fA-F-]{36})$/);
					if (!match) continue;
					const ref = db.collection('fiscal_receipts').doc(match[1]);
					if ((await ref.get()).exists) continue;
					indexed++;
					if (apply) await ref.set({ restaurant_id: restaurant.id, created_at: admin.firestore.FieldValue.serverTimestamp() });
				}
			}
		}
		console.log(`${restaurant.id}: ${indexed} older receipt(s) to index`);
	}
	console.log(apply ? 'Done.' : 'Dry run only. Re-run with --apply to write.');
	process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
