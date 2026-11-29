// Short-lived signed tokens for links that open in a browser without a login, such as Stripe's
// "start the onboarding again" link. Format: base64url(payload).base64url(HMAC-SHA256).
const crypto = require('crypto');

const b64 = (buf) => Buffer.from(buf).toString('base64url');

function macKey(hexKey) {
	// A key derived from ENCRYPTION_KEY, so it is never used for two different purposes
	return crypto.createHmac('sha256', Buffer.from(hexKey, 'hex')).update('ordrino-signed-links').digest();
}

function sign(payload, hexKey, ttlSeconds) {
	const body = b64(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds }));
	const mac = b64(crypto.createHmac('sha256', macKey(hexKey)).update(body).digest());
	return `${body}.${mac}`;
}

// The payload, or null when the token is forged, damaged or expired.
function verify(token, hexKey) {
	const [body, mac] = String(token || '').split('.');
	if (!body || !mac) return null;
	const expected = b64(crypto.createHmac('sha256', macKey(hexKey)).update(body).digest());
	if (expected.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(mac))) return null;
	try {
		const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
		return payload.exp > Date.now() / 1000 ? payload : null;
	} catch (e) {
		return null;
	}
}

module.exports = { sign, verify };
