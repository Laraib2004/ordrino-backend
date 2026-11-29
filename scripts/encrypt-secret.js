// Usage: node scripts/encrypt-secret.js "<secret>"
// Prints the encrypted value to store in restaurant_secrets/{restaurantId}
// (stripe_secret_key or acube_password). Reads ENCRYPTION_KEY from .env.
require('dotenv').config();
const { encrypt } = require('../src/lib/crypto');

const secret = process.argv[2];
if (!secret) {
	console.error('Usage: node scripts/encrypt-secret.js "<secret>"');
	process.exit(1);
}
console.log(encrypt(secret, process.env.ENCRYPTION_KEY));
