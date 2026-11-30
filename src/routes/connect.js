const express = require('express');
const signedToken = require('../lib/signedToken');
const { HttpError } = require('../lib/errors');

const LINK_TTL_SECONDS = 7 * 24 * 60 * 60;
// Tap to Pay phones used in this period are listed for the POS link
const POS_LINK_DAYS = 90;

const page = (title, text) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;
font-size:1.25rem;line-height:1.5;color:#111827}h1{color:#1A4F8B}</style></head>
<body><h1>${title}</h1><p>${text}</p></body></html>`;

/**
 * Stripe Connect onboarding: a manager connects the restaurant's own Stripe account to Ordrino
 * on a Stripe-hosted page. Ordrino never sees bank details or keys.
 */
function connectRoutes({ restaurants, stripe, auth, publicBaseUrlOf, encryptionKey, requireStaff, requireRole }) {
	const router = express.Router();

	async function linkFor(req, restaurantId, accountId) {
		const base = publicBaseUrlOf(req);
		const refresh = signedToken.sign({ rid: restaurantId }, encryptionKey, LINK_TTL_SECONDS);
		return stripe.onboardingLink(accountId, `${base}/connect/refresh?t=${refresh}`, `${base}/connect/done`);
	}

	// Manager taps "Set up card payments": returns the Stripe page to open in the browser
	router.post('/connect/onboarding', requireStaff, requireRole('admin'), async (req, res) => {
		const restaurant = await restaurants.load(req.staff.restaurantId);
		let accountId = restaurant.stripeAccountId;
		if (!accountId) {
			if (restaurant.hasStripe) throw new HttpError(409, 'Card payments are already set up with a Stripe key.');
			const user = await auth.getUser(req.staff.uid).catch(() => null);
			accountId = await stripe.createConnectedAccount(restaurant, user && user.email);
			await restaurants.saveSecrets(restaurant.id, { stripe_account_id: accountId });
		}
		res.json({ url: await linkFor(req, restaurant.id, accountId) });
	});

	router.get('/connect/status', requireStaff, requireRole('admin'), async (req, res) => {
		const restaurant = await restaurants.load(req.staff.restaurantId);
		if (!restaurant.stripeAccountId) {
			return res.json({ connected: false, legacy_key: restaurant.hasStripe, charges_enabled: restaurant.hasStripe });
		}
		res.json({ connected: true, ...(await stripe.accountStatus(restaurant.stripeAccountId)) });
	});

	// Data for linking the card readers to the receipts in the Agenzia delle Entrate portal
	router.get('/connect/pos_link', requireStaff, requireRole('admin'), async (req, res) => {
		const restaurant = await restaurants.load(req.staff.restaurantId);
		if (!restaurant.stripeAccountId && !restaurant.hasStripe) return res.json({ stripe: false });
		const since = Date.now() - POS_LINK_DAYS * 24 * 60 * 60 * 1000;
		res.json({
			stripe: true,
			acquirer: 'Stripe Technology Europe, Limited',
			acquirer_tax_code: '97979220155', // to enter by hand when Stripe is missing from the list
			...(await stripe.posLinkDetails(restaurant, since)),
		});
	});

	// Stripe sends the browser here when an onboarding link expired: make a fresh one
	router.get('/connect/refresh', async (req, res) => {
		const payload = signedToken.verify(req.query.t, encryptionKey);
		if (!payload) return res.status(400).send(page('Link expired', 'Please open "Restaurant details" in Ordrino and tap "Set up card payments" again.'));
		const restaurant = await restaurants.load(payload.rid);
		if (!restaurant.stripeAccountId) return res.status(404).send(page('Not found', 'This restaurant has no Stripe account yet.'));
		res.redirect(303, await linkFor(req, restaurant.id, restaurant.stripeAccountId));
	});

	router.get('/connect/done', (req, res) => {
		res.send(page('Thank you!', 'Your Stripe account is connected. You can close this page and go back to the Ordrino app.'));
	});

	return router;
}

module.exports = { connectRoutes };
