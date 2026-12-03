// Tenant configuration.
//
// restaurants/{id}         public settings the app may read (name, address, VAT number, ...)
// restaurant_secrets/{id}  server only - the Firestore rules deny every client read and write:
//                          stripe_account_id   Stripe Connect account (preferred)
//                          stripe_location_id  Terminal location in that account
//                          stripe_secret_key   legacy: the restaurant's own encrypted key
//                          acube_email, acube_password
//                          sumup_api_key (encrypted), sumup_merchant_code, sumup_reader_id
//
// Older restaurants still keep the secrets on the public document; they are read from
// there until scripts/migrate-secrets.js has moved them.
const { HttpError, notConfigured } = require('../lib/errors');
const { decrypt } = require('../lib/crypto');

const SECRET_FIELDS = ['stripe_secret_key', 'acube_email', 'acube_password'];

function createRestaurantService({ db, encryptionKey }) {
	const secretsRef = (restaurantId) => db.collection('restaurant_secrets').doc(restaurantId);

	async function load(restaurantId) {
		const [publicDoc, secretDoc] = await Promise.all([
			db.collection('restaurants').doc(restaurantId).get(),
			secretsRef(restaurantId).get(),
		]);
		if (!publicDoc.exists) throw new HttpError(404, 'Restaurant not found');

		const settings = { ...publicDoc.data() };
		const secrets = secretDoc.exists ? { ...secretDoc.data() } : {};
		for (const field of SECRET_FIELDS) {
			if (secrets[field] === undefined && settings[field] !== undefined) secrets[field] = settings[field];
			delete settings[field]; // never let a secret travel further with the public settings
		}

		return {
			id: restaurantId,
			settings,
			stripeAccountId: secrets.stripe_account_id || null,
			stripeLocationId: secrets.stripe_location_id || null,
			hasStripe: Boolean(secrets.stripe_account_id || secrets.stripe_secret_key),
			hasAcube: Boolean(secrets.acube_email && secrets.acube_password),
			sumupMerchantCode: secrets.sumup_api_key ? secrets.sumup_merchant_code || null : null,
			sumupReaderId: secrets.sumup_api_key ? secrets.sumup_reader_id || null : null,
			/** The restaurant's SumUp account and, unless pairing, its paired terminal. */
			sumupAccess({ needReader = true } = {}) {
				if (!secrets.sumup_api_key || !secrets.sumup_merchant_code) {
					throw notConfigured('SumUp is not set up yet. The manager can set it up in "Restaurant details".');
				}
				if (needReader && !secrets.sumup_reader_id) {
					throw notConfigured('No SumUp terminal is paired yet. The manager can pair it in "Restaurant details".');
				}
				return {
					apiKey: decrypt(secrets.sumup_api_key, encryptionKey),
					merchantCode: secrets.sumup_merchant_code,
					readerId: secrets.sumup_reader_id || null,
				};
			},
			/**
			 * How to reach this restaurant's Stripe account:
			 * { accountId } through the platform (Stripe Connect), or { secretKey } for
			 * restaurants that still use their own key.
			 */
			stripeAccess() {
				if (secrets.stripe_account_id) return { accountId: secrets.stripe_account_id };
				if (secrets.stripe_secret_key) return { secretKey: decrypt(secrets.stripe_secret_key, encryptionKey) };
				throw notConfigured('Card payments are not set up yet. The manager can set them up in "Restaurant details".');
			},
			acubeCredentials() {
				if (!secrets.acube_email || !secrets.acube_password) {
					throw notConfigured('Fiscal receipts are not set up for this restaurant (no A-Cube account).');
				}
				return { email: secrets.acube_email, password: decrypt(secrets.acube_password, encryptionKey) };
			},
		};
	}

	// Server-side fields such as the Stripe account or location id.
	async function saveSecrets(restaurantId, fields) {
		await secretsRef(restaurantId).set(fields, { merge: true });
	}

	// VAT rates of menu items as set by the manager (menuItems/{id}.vatRate), keyed by item id.
	async function menuVatRates(restaurantId, menuItemIds) {
		const ids = [...new Set(menuItemIds.filter(Boolean))];
		const menu = db.collection('restaurants').doc(restaurantId).collection('menuItems');
		const docs = await Promise.all(ids.map(id => menu.doc(id).get()));
		return Object.fromEntries(docs.map((doc, i) => [ids[i], doc.exists ? doc.data().vatRate : undefined]));
	}

	return { load, saveSecrets, menuVatRates };
}

module.exports = { createRestaurantService, SECRET_FIELDS };
