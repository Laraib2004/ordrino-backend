// A-Cube: Italian electronic fiscal receipts ("documento commerciale").
const axios = require('axios');
const { manualVatCode } = require('./tax');

const HTTP_TIMEOUT_MS = 20_000;
const POLL_ATTEMPTS = 15;

function createAcubeService({ db, admin, config, http = axios, sleep = (ms) => new Promise(r => setTimeout(r, ms)) }) {
	// Keyed by account email: each restaurant files receipts under its own A-Cube account.
	const tokenCache = new Map(); // email -> { token, expiresAt }

	async function token({ email, password }) {
		const cached = tokenCache.get(email);
		if (cached && Date.now() < cached.expiresAt - 5 * 60 * 1000) return cached.token;
		try {
			const res = await http.post(config.acubeLoginUrl, { email, password }, { timeout: HTTP_TIMEOUT_MS });
			// Tokens last 24h; refresh a little earlier
			tokenCache.set(email, { token: res.data.token, expiresAt: Date.now() + 23 * 60 * 60 * 1000 });
			return res.data.token;
		} catch (error) {
			console.error('A-Cube login failed:', error.response ? error.response.status : error.message);
			throw new Error('Could not log in to the fiscal receipt service (A-Cube).');
		}
	}

	const authHeaders = (authToken, accept = 'application/json') => ({ Authorization: `Bearer ${authToken}`, Accept: accept });

	// The customer's QR code only carries the receipt UUID. Remember which restaurant issued it,
	// so the public receipt route can log in with that restaurant's account after a restart.
	async function rememberOwner(uuid, restaurantId) {
		try {
			await db.collection('fiscal_receipts').doc(uuid).set({
				restaurant_id: restaurantId,
				created_at: admin.firestore.FieldValue.serverTimestamp(),
			});
		} catch (e) {
			console.error(`Could not index receipt ${uuid}:`, e.message);
		}
	}

	// Line items for A-Cube. Prices are tax-inclusive cents; VAT codes were resolved by the caller
	// (or come from manualVatCode).
	function receiptLines(items, tipCents, restaurantSettings) {
		const lines = items.map(item => ({
			description: item.name || 'Articolo',
			quantity: item.quantity,
			unit_price: item.unit_price / 100,
			vat_rate_code: item.resolved_vat_code || manualVatCode(item, restaurantSettings),
		}));
		if (tipCents > 0) {
			// Tips are not subject to VAT (nature N2)
			lines.push({ description: 'Mancia / Tip', quantity: 1, unit_price: tipCents / 100, vat_rate_code: 'N2' });
		}
		return lines;
	}

	/**
	 * Issues a receipt. Never throws: payment routes call this after money has moved, so a
	 * failure is reported as { success: false, error } and the sale still completes.
	 *
	 * { unknown: true } means the request reached A-Cube's side but no answer came back: the
	 * receipt may exist, so it must NOT be issued again automatically.
	 * onCreated(uuid) runs as soon as A-Cube confirmed the receipt, before waiting for "ready".
	 */
	async function issueReceipt({ restaurant, items, tipCents, paymentType, transactionRef, publicBaseUrl, onCreated }) {
		try {
			const authToken = await token(restaurant.acubeCredentials());
			const lines = receiptLines(items, tipCents, restaurant.settings);
			// Sum in cents: adding euro floats gives amounts like 6.8999999 that A-Cube rejects
			const totalCents = lines.reduce((sum, l) => sum + Math.round(l.unit_price * 100) * l.quantity, 0);

			const payload = {
				fiscal_id: restaurant.settings.vat_number,
				items: lines,
				transaction_id: transactionRef,
				[paymentType === 'electronic' ? 'electronic_payment_amount' : 'cash_payment_amount']: totalCents / 100,
			};

			let created;
			try {
				created = await http.post(`${config.acubeApiUrl}/receipts`, payload, {
					headers: authHeaders(authToken), timeout: HTTP_TIMEOUT_MS,
				});
			} catch (error) {
				if (error.response) throw error; // A-Cube answered with an error: nothing was created
				console.error(`A-Cube did not answer for ${transactionRef}:`, error.message);
				return {
					success: false,
					unknown: true,
					error: 'A-Cube did not answer, so it is not known whether the receipt was issued. '
						+ 'Check the A-Cube dashboard before issuing it again.',
				};
			}
			const uuid = created.data.uuid;
			await rememberOwner(uuid, restaurant.id);
			if (onCreated) await onCreated(uuid, `${publicBaseUrl}/public/receipt/${uuid}`);

			let documentNumber = null;
			for (let i = 0; i < POLL_ATTEMPTS && !documentNumber; i++) {
				await sleep(1000);
				try {
					const check = await http.get(`${config.acubeApiUrl}/receipts/${uuid}/details`, {
						headers: authHeaders(authToken), timeout: HTTP_TIMEOUT_MS,
					});
					if (check.data.status === 'ready' && check.data.document_number) documentNumber = check.data.document_number;
				} catch (e) {
					// not ready yet
				}
			}

			return {
				success: true,
				status: documentNumber ? 'completed' : 'pending',
				uuid,
				document_number: documentNumber,
				public_url: `${publicBaseUrl}/public/receipt/${uuid}`,
			};
		} catch (error) {
			console.error('Fiscalization failed:', error.response?.data || error.message);
			return { success: false, error: error.response?.data?.detail || error.message };
		}
	}

	async function voidReceipt({ restaurant, uuid }) {
		const authToken = await token(restaurant.acubeCredentials());
		const res = await http.delete(`${config.acubeApiUrl}/receipts/${uuid}`, {
			headers: authHeaders(authToken), timeout: HTTP_TIMEOUT_MS,
		});
		await rememberOwner(res.data.uuid, restaurant.id);
		return res.data;
	}

	async function receiptPdfStream({ restaurant, uuid }) {
		const authToken = await token(restaurant.acubeCredentials());
		const res = await http.get(`${config.acubeApiUrl}/receipts/${uuid}/details`, {
			headers: authHeaders(authToken, 'application/pdf'), responseType: 'stream', timeout: HTTP_TIMEOUT_MS,
		});
		return res.data;
	}

	async function ownerOf(uuid) {
		const doc = await db.collection('fiscal_receipts').doc(uuid).get();
		return doc.exists ? doc.data().restaurant_id : null;
	}

	return { issueReceipt, voidReceipt, receiptPdfStream, ownerOf, receiptLines };
}

module.exports = { createAcubeService };
