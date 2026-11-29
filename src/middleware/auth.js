// Staff authentication: every app request carries the signed-in user's Firebase ID token.
// The restaurant and role come from users/{uid}, never from the request body, so staff can
// only act for their own restaurant.
const { HttpError, forbidden } = require('../lib/errors');

const PROFILE_CACHE_MS = 60_000;

function createAuthMiddleware({ auth, db, now = () => Date.now() }) {
	const profiles = new Map(); // uid -> { profile, expiresAt }

	async function profileOf(uid) {
		const cached = profiles.get(uid);
		if (cached && now() < cached.expiresAt) return cached.profile;
		const doc = await db.collection('users').doc(uid).get();
		const profile = doc.exists ? { role: doc.data().role, restaurantId: doc.data().restaurantId } : null;
		profiles.set(uid, { profile, expiresAt: now() + PROFILE_CACHE_MS });
		return profile;
	}

	async function requireStaff(req, res, next) {
		const header = req.get('authorization') || '';
		const match = header.match(/^Bearer (.+)$/);
		if (!match) return next(new HttpError(401, 'Please sign in again.'));

		let decoded;
		try {
			// checkRevoked: a disabled or deleted staff account stops working immediately
			decoded = await auth.verifyIdToken(match[1], true);
		} catch (e) {
			return next(new HttpError(401, 'Your login has expired. Please sign in again.'));
		}

		const profile = await profileOf(decoded.uid);
		if (!profile || !profile.restaurantId || !profile.role) {
			return next(forbidden('This account is not linked to a restaurant.'));
		}
		// Older app versions still send restaurant_id; it must match the account's restaurant
		const claimed = req.body && req.body.restaurant_id;
		if (claimed && claimed !== profile.restaurantId) return next(forbidden());

		req.staff = { uid: decoded.uid, role: profile.role, restaurantId: profile.restaurantId };
		next();
	}

	// Forget a cached profile, e.g. right after a staff member was removed
	function forget(uid) {
		profiles.delete(uid);
	}

	return { requireStaff, forget };
}

function requireRole(...roles) {
	return (req, res, next) => (roles.includes(req.staff.role) ? next() : next(forbidden()));
}

module.exports = { createAuthMiddleware, requireRole };
