// Encryption of tenant secrets (Stripe key, A-Cube password) at rest in Firestore.
// New values use AES-256-GCM, which also detects tampering: "gcm:<iv>:<tag>:<ciphertext>".
// Values written before that use AES-256-CBC as "<iv>:<ciphertext>" and can still be read.
const crypto = require('crypto');

function keyFrom(hexKey) {
	const key = Buffer.from(hexKey || '', 'hex');
	if (key.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes (64 hex characters)');
	return key;
}

function encrypt(text, hexKey) {
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv('aes-256-gcm', keyFrom(hexKey), iv);
	const encrypted = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
	return ['gcm', iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join(':');
}

function decrypt(value, hexKey) {
	const key = keyFrom(hexKey);
	const parts = String(value).split(':');
	if (parts[0] === 'gcm') {
		const [, iv, tag, data] = parts;
		const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
		decipher.setAuthTag(Buffer.from(tag, 'hex'));
		return Buffer.concat([decipher.update(Buffer.from(data, 'hex')), decipher.final()]).toString('utf8');
	}
	// Legacy CBC format
	const iv = Buffer.from(parts.shift(), 'hex');
	const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
	return Buffer.concat([decipher.update(Buffer.from(parts.join(':'), 'hex')), decipher.final()]).toString('utf8');
}

module.exports = { encrypt, decrypt };
