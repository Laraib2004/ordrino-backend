const express = require('express');
const validate = require('../lib/validate');
const signedToken = require('../lib/signedToken');
const { encrypt } = require('../lib/crypto');
const { HttpError, badRequest, notConfigured } = require('../lib/errors');
const { validId } = require('../services/operations');
const { sumupTokenFields } = require('../services/restaurants');
const { page } = require('../lib/page');

// SumUp keeps sending results for a while; a payment is long over after a day
const WEBHOOK_TTL_SECONDS = 24 * 60 * 60;
// Time the manager has to log in at SumUp
const CONNECT_TTL_SECONDS = 60 * 60;

// Fields that end a restaurant's SumUp connection (both ways of connecting)
const NO_SUMUP = {
	sumup_api_key: null, sumup_refresh_token: null, sumup_access_token: null, sumup_access_expires_at: null,
};

/**
 * Card payments on a SumUp Solo terminal (card_mode "sumup").
 *
 * Setup (manager): "Connect with SumUp" (log in at SumUp and allow Ordrino; /sumup/oauth/*) or an
 * API key (/sumup/setup), then pair the terminal with the code it shows. Payment (waiter): /sumup/checkout shows the amount on the terminal; the app then asks
 * /sumup/checkout/:id until it is "successful" or "failed" and closes the bill like a payment on
 * the restaurant's own terminal. The result always comes from SumUp itself, never from the app
 * or the webhook body, so nobody can mark a bill as paid by calling us.
 *
 * payment_operations/{operation_id} (kind "sumup") remembers the checkout:
 *   sumup_client_transaction_id, amount, sumup_status ("pending" | "successful" | "failed")
 */
function sumupRoutes({ restaurants, sumup, operations, encryptionKey, publicBaseUrlOf, requireStaff, requireRole, publicLimiter }) {
	const router = express.Router();
	const manager = [requireStaff, requireRole('admin')];
	const floor = [requireStaff, requireRole('admin', 'waiter')];

	router.post('/sumup/setup', ...manager, async (req, res) => {
		const apiKey = validate.text(req.body.api_key, 'api_key', { max: 300 });
		const restaurant = await restaurants.load(req.staff.restaurantId);
		const account = await sumup.merchant({ apiKey });
		const sameAccount = restaurant.sumupMerchantCode === account.merchantCode;
		await restaurants.saveSecrets(restaurant.id, {
			...NO_SUMUP,
			sumup_api_key: encrypt(apiKey, encryptionKey),
			sumup_merchant_code: account.merchantCode,
			// A terminal belongs to one SumUp account: another account needs pairing again
			sumup_reader_id: sameAccount ? restaurant.sumupReaderId : null,
		});
		res.json({ merchant_code: account.merchantCode, name: account.name, paired: Boolean(sameAccount && restaurant.sumupReaderId) });
	});

	const redirectUriOf = (req) => `${publicBaseUrlOf(req)}/sumup/oauth/callback`;

	// Manager taps "Connect with SumUp": returns SumUp's login page to open in the browser
	router.post('/sumup/oauth/start', ...manager, async (req, res) => {
		if (!sumup.oauthConfigured()) throw notConfigured('Connecting with SumUp is not available yet. Use an API key instead.');
		const state = signedToken.sign({ rid: req.staff.restaurantId, purpose: 'sumup' }, encryptionKey, CONNECT_TTL_SECONDS);
		res.json({ url: sumup.authorizeUrl({ redirectUri: redirectUriOf(req), state }) });
	});

	// SumUp sends the manager's browser back here after the login
	router.get('/sumup/oauth/callback', publicLimiter, async (req, res) => {
		const payload = signedToken.verify(req.query.state, encryptionKey);
		if (!payload || payload.purpose !== 'sumup') {
			return res.status(400).send(page('Link expired', 'Please open "Restaurant details" in Ordrino and tap "Connect with SumUp" again.'));
		}
		if (req.query.error || !req.query.code) {
			return res.send(page('Not connected', 'SumUp was not connected. You can try again from "Restaurant details" in Ordrino.'));
		}
		const restaurant = await restaurants.load(payload.rid);
		let account;
		try {
			const tokens = await sumup.exchangeCode(String(req.query.code), redirectUriOf(req));
			account = await sumup.merchant({ oauth: tokens });
			const sameAccount = restaurant.sumupMerchantCode === account.merchantCode;
			await restaurants.saveSecrets(restaurant.id, {
				...NO_SUMUP,
				...sumupTokenFields(tokens, encryptionKey),
				sumup_merchant_code: account.merchantCode,
				sumup_reader_id: sameAccount ? restaurant.sumupReaderId : null,
			});
		} catch (error) {
			console.error('SumUp connect failed:', error.message);
			return res.status(502).send(page('Not connected', 'SumUp could not be connected. Please try again from "Restaurant details" in Ordrino.'));
		}
		res.send(page('SumUp connected', `Your SumUp account ${account.name || account.merchantCode} is connected. You can close this page, go back to Ordrino and pair your terminal.`));
	});

	// Removes the SumUp access; the restaurant's SumUp account itself is not touched
	router.post('/sumup/disconnect', ...manager, async (req, res) => {
		await restaurants.saveSecrets(req.staff.restaurantId, { ...NO_SUMUP, sumup_merchant_code: null, sumup_reader_id: null });
		res.json({ connected: false });
	});

	router.post('/sumup/pair', ...manager, async (req, res) => {
		const code = validate.text(req.body.pairing_code, 'pairing_code', { max: 20 }).toUpperCase();
		if (!/^[A-Z0-9]{8,9}$/.test(code)) throw badRequest('The pairing code has 8 or 9 letters and numbers.');
		const restaurant = await restaurants.load(req.staff.restaurantId);
		const access = restaurant.sumupAccess({ needReader: false });
		let reader;
		try {
			reader = await sumup.pairReader(access, code, `Ordrino ${restaurant.settings.name || ''}`.trim().slice(0, 100));
		} catch (error) {
			if (error.status === 404) throw badRequest('No terminal is waiting with this code. Check the code on the terminal (it is valid for 5 minutes) and try again.');
			throw error;
		}
		await restaurants.saveSecrets(restaurant.id, { sumup_reader_id: reader.id });
		res.json({ paired: true, status: reader.status, model: reader.model });
	});

	router.get('/sumup/status', ...manager, async (req, res) => {
		const restaurant = await restaurants.load(req.staff.restaurantId);
		const oauthAvailable = sumup.oauthConfigured();
		if (!restaurant.sumupMerchantCode) return res.json({ configured: false, paired: false, oauth_available: oauthAvailable });
		const answer = {
			configured: true, connected_by: restaurant.sumupConnectedBy, oauth_available: oauthAvailable,
			merchant_code: restaurant.sumupMerchantCode, paired: Boolean(restaurant.sumupReaderId),
		};
		if (answer.paired) {
			try {
				const status = await sumup.readerStatus(restaurant.sumupAccess());
				answer.online = status.status === 'ONLINE';
				answer.state = status.state || null;
			} catch (error) {
				answer.online = null; // SumUp couldn't tell; the terminal may still work
			}
		}
		res.json(answer);
	});

	router.post('/sumup/checkout', ...floor, async (req, res) => {
		const amount = validate.cents(req.body.amount, 'amount', { min: 50 });
		const opId = validId(req.body.operation_id);
		if (!opId) throw badRequest('operation_id is required');
		const restaurant = await restaurants.load(req.staff.restaurantId);
		const access = restaurant.sumupAccess();

		const op = await operations.claim(opId, restaurant.id, 'sumup', 'charging');
		// The answer to an earlier try got lost: never show the amount a second time
		if (op.done || op.sumup_client_transaction_id) {
			return res.json({ operation_id: opId, status: op.sumup_status || 'pending', already_started: true });
		}

		const base = publicBaseUrlOf(req);
		// SumUp only calls HTTPS addresses; without one the app's questions find the result
		const returnUrl = base.startsWith('https://')
			? `${base}/sumup/webhook?t=${signedToken.sign({ rid: restaurant.id, op: opId }, encryptionKey, WEBHOOK_TTL_SECONDS)}`
			: undefined;
		let clientTransactionId;
		try {
			clientTransactionId = await sumup.startCheckout(access, {
				amountCents: amount, foreignId: opId, returnUrl,
				description: (restaurant.settings.name || 'Ordrino').slice(0, 100),
			});
		} catch (error) {
			// Nothing reached the terminal: the waiter may simply try again
			await operations.fail(opId);
			throw error;
		}
		// Released at once: a retry with this id must get "already started", not "still busy"
		await operations.save(opId, {
			amount, sumup_client_transaction_id: clientTransactionId, sumup_status: 'pending', lease_until: 0,
		});
		res.json({ operation_id: opId, status: 'pending' });
	});

	/** Asks SumUp how the payment ended and remembers a final answer. */
	async function refresh(restaurant, opId, op) {
		if (op.sumup_status === 'successful' || op.sumup_status === 'failed') return op;
		const result = await sumup.payment(restaurant.sumupAccess({ needReader: false }), op.sumup_client_transaction_id);
		if (result.status === 'successful' && result.amountCents !== undefined && result.amountCents !== op.amount) {
			console.warn(`SumUp payment ${opId}: paid ${result.amountCents}, expected ${op.amount}`);
		}
		const fields = {
			sumup_status: result.status,
			...(result.transactionCode ? { sumup_transaction_code: result.transactionCode } : {}),
		};
		if (result.status === 'successful') {
			await operations.save(opId, fields);
			await operations.finish(opId, { success: true, ...fields });
		} else if (result.status === 'failed') {
			await operations.save(opId, { ...fields, stage: 'failed', lease_until: 0 });
		}
		return { ...op, ...fields };
	}

	router.get('/sumup/checkout/:id', ...floor, async (req, res) => {
		const opId = validId(req.params.id);
		const restaurant = await restaurants.load(req.staff.restaurantId);
		const op = await operations.get(opId, restaurant.id);
		if (!op || op.kind !== 'sumup' || !op.sumup_client_transaction_id) throw new HttpError(404, 'Payment not found.');
		const current = await refresh(restaurant, opId, op);
		res.json({ status: current.sumup_status, amount: op.amount, transaction_code: current.sumup_transaction_code || null });
	});

	router.post('/sumup/checkout/:id/cancel', ...floor, async (req, res) => {
		const opId = validId(req.params.id);
		const restaurant = await restaurants.load(req.staff.restaurantId);
		const op = await operations.get(opId, restaurant.id);
		if (!op || op.kind !== 'sumup') throw new HttpError(404, 'Payment not found.');
		if (op.sumup_status === 'pending') await sumup.cancelCheckout(restaurant.sumupAccess());
		// The terminal reports the cancelled payment as failed; the app keeps asking until then
		res.json({ ok: true });
	});

	// SumUp's notice that a payment ended. Only a hint: the result is fetched from SumUp.
	router.post('/sumup/webhook', publicLimiter, async (req, res) => {
		const payload = signedToken.verify(req.query.t, encryptionKey);
		if (!payload) return res.status(400).json({ error: 'Invalid link' });
		try {
			const restaurant = await restaurants.load(payload.rid);
			const op = await operations.get(payload.op, restaurant.id);
			if (op && op.sumup_client_transaction_id) await refresh(restaurant, payload.op, op);
		} catch (error) {
			// The app's own questions still find the result
			console.error('SumUp webhook:', error.message);
		}
		res.json({ ok: true });
	});

	return router;
}

module.exports = { sumupRoutes };
