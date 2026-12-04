// SumUp Solo card terminals through SumUp's Cloud API: the amount appears on the terminal by
// itself, and the result comes back to us (webhook, or by asking SumUp).
//
// Each restaurant uses its own SumUp account, reached in one of two ways (see
// restaurants.sumupAccess):
//   { oauth }   "Connect with SumUp": the manager logged in at SumUp and allowed Ordrino. The
//               access token lasts about an hour and is renewed here with the refresh token.
//   { apiKey }  an API key the manager pasted (testing, or before OAuth was available).
// Ordrino's affiliate key (SUMUP_AFFILIATE_KEY) has to be sent with every payment.
const axios = require('axios');
const { HttpError } = require('../lib/errors');

const HTTP_TIMEOUT_MS = 20_000;
// Renew an access token this long before it runs out
const TOKEN_MARGIN_MS = 60_000;
const DEFAULT_SCOPES = 'user.profile_readonly transactions.history readers.read readers.write payments';

// SumUp error types -> messages staff can act on
const ERRORS = {
	READER_BUSY: [409, 'The SumUp terminal is still busy with another payment. Finish or cancel it on the terminal, then try again.'],
	READER_OFFLINE: [409, 'The SumUp terminal is offline. Switch it on and connect it to the internet, then try again.'],
	INVALID_AFFILIATE_KEY: [500, 'SumUp payments are not set up correctly on the server (affiliate key).'],
};
const SANDBOX_READER = [400, 'This test terminal (Virtual Solo) only works with a SumUp test account. Use a real SumUp Solo with this account.'];
const ACCESS_ENDED = [409, 'Ordrino no longer has access to the SumUp account. The manager can connect SumUp again in "Restaurant details".'];

function createSumupService({ config, http = axios, now = () => Date.now() }) {
	const base = (config.sumupApiUrl || 'https://api.sumup.com').replace(/\/+$/, '');
	const enc = encodeURIComponent;
	// One renewal at a time per restaurant: SumUp may replace the refresh token on each renewal
	const renewals = new Map();

	function toHttpError(error, access) {
		const status = error.response ? error.response.status : 0;
		const data = (error.response && error.response.data) || {};
		const errors = Array.isArray(data.errors) ? data.errors[0] : data.errors;
		const type = (errors && errors.type) || data.error_code || data.type;
		if (ERRORS[type]) return new HttpError(...ERRORS[type]);
		if (/virtual-solo/i.test(data.title || data.detail || '')) return new HttpError(...SANDBOX_READER);
		console.error('SumUp request failed:', status, JSON.stringify(data).slice(0, 300));
		if (status === 401 || status === 403) {
			if (access && access.oauth) return new HttpError(...ACCESS_ENDED);
			return new HttpError(409, 'SumUp did not accept the API key. The manager can enter it again in "Restaurant details".');
		}
		if (status === 404) return new HttpError(404, 'SumUp terminal not found. The manager can pair it again in "Restaurant details".');
		if (status >= 400 && status < 500) return new HttpError(400, 'SumUp did not accept the request.');
		return new HttpError(502, 'SumUp did not answer. Please try again.');
	}

	// ---- "Connect with SumUp" (OAuth 2.0 authorization code flow) ----

	function oauthConfigured() {
		return Boolean(config.sumupClientId && config.sumupClientSecret);
	}

	/** SumUp's login page; SumUp sends the manager back to redirectUri with ?code&state. */
	function authorizeUrl({ redirectUri, state }) {
		const params = new URLSearchParams({
			response_type: 'code',
			client_id: config.sumupClientId,
			redirect_uri: redirectUri,
			scope: config.sumupOauthScopes || DEFAULT_SCOPES,
			state,
		});
		return `${base}/authorize?${params}`;
	}

	async function tokenRequest(fields) {
		let res;
		try {
			res = await http.request({
				method: 'POST',
				url: `${base}/token`,
				data: new URLSearchParams({
					...fields, client_id: config.sumupClientId, client_secret: config.sumupClientSecret,
				}).toString(),
				headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
				timeout: HTTP_TIMEOUT_MS,
			});
		} catch (error) {
			const data = (error.response && error.response.data) || {};
			console.error('SumUp token request failed:', error.response ? error.response.status : error.message, data.error || '');
			if (data.error === 'invalid_grant') throw new HttpError(...ACCESS_ENDED);
			throw new HttpError(502, 'SumUp did not answer. Please try again.');
		}
		const token = res.data;
		return {
			accessToken: token.access_token,
			// A renewal may come without a new refresh token: keep the old one then
			refreshToken: token.refresh_token || fields.refresh_token,
			expiresAt: now() + (Number(token.expires_in) || 3600) * 1000,
		};
	}

	/** Exchanges the code from SumUp's redirect for tokens. */
	function exchangeCode(code, redirectUri) {
		return tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
	}

	// The bearer token for a request: the API key, or a valid (renewed if needed) access token
	async function bearer(access) {
		if (access.apiKey) return access.apiKey;
		const { oauth } = access;
		if (oauth.accessToken && oauth.expiresAt - TOKEN_MARGIN_MS > now()) return oauth.accessToken;
		const key = access.cacheKey || oauth.refreshToken;
		if (!renewals.has(key)) {
			renewals.set(key, (async () => {
				try {
					const tokens = await tokenRequest({ grant_type: 'refresh_token', refresh_token: oauth.refreshToken });
					Object.assign(oauth, tokens);
					if (access.saveTokens) await access.saveTokens(tokens);
					return tokens.accessToken;
				} finally {
					renewals.delete(key);
				}
			})());
		}
		return renewals.get(key);
	}

	async function request(access, method, path, body) {
		const token = await bearer(access);
		try {
			const res = await http.request({
				method,
				url: base + path,
				data: body,
				headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
				timeout: HTTP_TIMEOUT_MS,
			});
			return res.data;
		} catch (error) {
			throw toHttpError(error, access);
		}
	}

	/** The account behind an API key or OAuth access: { merchantCode, name }. */
	async function merchant(access) {
		const me = await request(access, 'GET', '/v0.1/me');
		const profile = me.merchant_profile || {};
		if (!profile.merchant_code) throw new HttpError(400, 'This SumUp account has no merchant code.');
		const dba = profile.doing_business_as || {};
		return { merchantCode: profile.merchant_code, name: dba.business_name || profile.company_name || '' };
	}

	/** Pairs the terminal that shows this code (Solo: Connections > API > Connect). */
	async function pairReader(access, pairingCode, name) {
		const reader = await request(access, 'POST', `/v0.1/merchants/${enc(access.merchantCode)}/readers`,
			{ pairing_code: pairingCode, name });
		return { id: reader.id, status: reader.status, model: reader.device && reader.device.model };
	}

	/** Online/offline and what the terminal is doing, or null when SumUp can't tell. */
	async function readerStatus(access) {
		const res = await request(access, 'GET', `/v0.1/merchants/${enc(access.merchantCode)}/readers/${enc(access.readerId)}/status`);
		return res.data || res;
	}

	/** Shows the amount on the terminal. Returns SumUp's client_transaction_id. */
	async function startCheckout(access, { amountCents, foreignId, returnUrl, description }) {
		if (!config.sumupAffiliateKey) throw new HttpError(...ERRORS.INVALID_AFFILIATE_KEY);
		const res = await request(access, 'POST', `/v0.1/merchants/${enc(access.merchantCode)}/readers/${enc(access.readerId)}/checkout`, {
			total_amount: { currency: 'EUR', minor_unit: 2, value: amountCents },
			affiliate: { app_id: config.sumupAppId, key: config.sumupAffiliateKey, foreign_transaction_id: foreignId },
			...(returnUrl ? { return_url: returnUrl } : {}),
			...(description ? { description } : {}),
		});
		return res.data.client_transaction_id;
	}

	/** Cancels the payment on the terminal while it still waits for the card. */
	async function cancelCheckout(access) {
		await request(access, 'POST', `/v0.1/merchants/${enc(access.merchantCode)}/readers/${enc(access.readerId)}/terminate`);
	}

	/**
	 * The payment as SumUp sees it: { status: "pending" | "successful" | "failed", amountCents,
	 * transactionCode }. Asked from SumUp itself, so a forged webhook can't mark a bill as paid.
	 */
	async function payment(access, clientTransactionId) {
		let tx;
		try {
			tx = await request(access, 'GET',
				`/v2.1/merchants/${enc(access.merchantCode)}/transactions?client_transaction_id=${enc(clientTransactionId)}`);
		} catch (error) {
			// Not created yet: the guest hasn't presented a card
			if (error.status === 404) return { status: 'pending' };
			throw error;
		}
		const status = tx.status === 'SUCCESSFUL' ? 'successful'
			: ['FAILED', 'CANCELLED'].includes(tx.status) ? 'failed' : 'pending';
		return {
			status,
			amountCents: typeof tx.amount === 'number' ? Math.round(tx.amount * 100) : undefined,
			transactionCode: tx.transaction_code,
		};
	}

	return {
		oauthConfigured, authorizeUrl, exchangeCode,
		merchant, pairReader, readerStatus, startCheckout, cancelCheckout, payment,
	};
}

module.exports = { createSumupService };
