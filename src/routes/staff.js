const express = require('express');
const validate = require('../lib/validate');
const { HttpError, badRequest, forbidden } = require('../lib/errors');

// Roles a manager may hand out. New managers are created by the platform (scripts/onboard-restaurant.js).
const STAFF_ROLES = ['waiter', 'kitchen_preparer', 'barkeeper_preparer', 'pizzeria_preparer'];

/**
 * Managers add and remove their own staff. Accounts are created with the Admin SDK, because
 * public sign-up is switched off and staff must always be tied to one restaurant.
 */
function staffRoutes({ db, auth, requireStaff, requireRole, onStaffRemoved = () => {} }) {
	const router = express.Router();
	const users = db.collection('users');

	router.get('/staff', requireStaff, requireRole('admin'), async (req, res) => {
		const snapshot = await users.where('restaurantId', '==', req.staff.restaurantId).get();
		const staff = snapshot.docs
			.map(doc => ({ uid: doc.id, name: doc.get('name') || '', email: doc.get('email') || '', role: doc.get('role') }))
			.sort((a, b) => a.name.localeCompare(b.name));
		res.json({ staff });
	});

	router.post('/staff', requireStaff, requireRole('admin'), async (req, res) => {
		const name = validate.text(req.body.name, 'name', { max: 80 });
		const email = validate.text(req.body.email, 'email', { max: 200 }).toLowerCase();
		const password = validate.text(req.body.password, 'password', { max: 100 });
		const role = req.body.role;
		if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw badRequest('Please type a valid email address.');
		if (password.length < 8) throw badRequest('The password needs at least 8 characters.');
		if (!STAFF_ROLES.includes(role)) throw badRequest('Please choose waiter, kitchen, bar or pizzeria.');

		let user;
		try {
			user = await auth.createUser({ email, password, displayName: name });
		} catch (e) {
			if (e.code === 'auth/email-already-exists') throw new HttpError(409, 'There is already an account with this email.');
			throw e;
		}
		await users.doc(user.uid).set({ name, email, role, restaurantId: req.staff.restaurantId });
		res.status(201).json({ uid: user.uid, name, email, role });
	});

	router.delete('/staff/:uid', requireStaff, requireRole('admin'), async (req, res) => {
		const { uid } = req.params;
		if (uid === req.staff.uid) throw badRequest('You cannot remove your own account.');
		const doc = await users.doc(uid).get();
		if (!doc.exists || doc.get('restaurantId') !== req.staff.restaurantId) throw new HttpError(404, 'Staff member not found.');
		if (doc.get('role') === 'admin') throw forbidden('Managers can only be removed by Ordrino support.');

		// The account stops working at once (verifyIdToken checks for revoked tokens)
		await auth.updateUser(uid, { disabled: true });
		await auth.revokeRefreshTokens(uid);
		await users.doc(uid).delete();
		onStaffRemoved(uid);
		res.json({ removed: uid });
	});

	return router;
}

module.exports = { staffRoutes, STAFF_ROLES };
