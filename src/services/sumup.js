// SumUp Solo card terminals through SumUp's Cloud API: the amount appears on the terminal by
// itself, and the result comes back to us (webhook, or by asking SumUp).
//
// Each restaurant uses its own SumUp account (restaurant_secrets: sumup_api_key encrypted,
// sumup_merchant_code, sumup_reader_id). Ordrino's affiliate key (SUMUP_AFFILIATE_KEY) has to be
// sent with every payment.
const axios = require('axios');
const { HttpError } = require('../lib/errors');

const HTTP_TIMEOUT_MS = 20_000;

// SumUp error types -> messages staff can act on
const ERRORS = {
	READER_BUSY: [409, 'The SumUp terminal is still busy with another payment. Finish or cancel it on the terminal, then try again.'],
	READER_OFFLINE: [409, 'The SumUp terminal is offline. Switch it on and connect it to the internet, then try again.'],
	INVALID_AFFILIATE_KEY: [500, 'SumUp payments are not set up correctly on the server (affiliate key).'],
};

function createSumupService({ config, http = axios }) {
	const base = (config.sumupApiUrl || 'https://api.sumup.com').replace(/\/+$/, '');
	const enc = encodeURIComponent;

	function toHttpError(error) {
		const status = error.response ? error.response.status : 0;
		const data = (error.response && error.response.data) || {};
		const errors = Array.isArray(data.errors) ? data.errors[0] : data.errors;
		const type = (errors && errors.type) || data.error_code || data.type;
		if (ERRORS[type]) return new HttpError(...ERRORS[type]);
		console.error('SumUp request failed:', status, JSON.stringify(data).slice(0, 300));
		if (status === 401 || status === 403) {
			return new HttpError(409, 'SumUp did not accept the API key. The manager can enter it again in "Restaurant details".');
		}
		if (status === 404) return new HttpError(404, 'SumUp terminal not found. The manager can pair it again in "Restaurant details".');
		if (status >= 400 && status < 500) return new HttpError(400, 'SumUp did not accept the request.', data);
		return new HttpError(502, 'SumUp did not answer. Please try again.');
	}

	async function request(apiKey, method, path, body) {
		try {
			const res = await http.request({
				method,
				url: base + path,
				data: body,
				headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
				timeout: HTTP_TIMEOUT_MS,
			});
			return res.data;
		} catch (error) {
			throw toHttpError(error);
		}
	}

	/** The account an API key belongs to: { merchantCode, name }. */
	async function merchant(apiKey) {
		const me = await request(apiKey, 'GET', '/v0.1/me');
		const profile = me.merchant_profile || {};
		if (!profile.merchant_code) throw new HttpError(400, 'This SumUp account has no merchant code.');
		const dba = profile.doing_business_as || {};
		return { merchantCode: profile.merchant_code, name: dba.business_name || profile.company_name || '' };
	}

	/** Pairs the terminal that shows this code (Solo: Connections > API > Connect). */
	async function pairReader({ apiKey, merchantCode }, pairingCode, name) {
		const reader = await request(apiKey, 'POST', `/v0.1/merchants/${enc(merchantCode)}/readers`,
			{ pairing_code: pairingCode, name });
		return { id: reader.id, status: reader.status, model: reader.device && reader.device.model };
	}

	/** Online/offline and what the terminal is doing, or null when SumUp can't tell. */
	async function readerStatus({ apiKey, merchantCode, readerId }) {
		const res = await request(apiKey, 'GET', `/v0.1/merchants/${enc(merchantCode)}/readers/${enc(readerId)}/status`);
		return res.data || res;
	}

	/** Shows the amount on the terminal. Returns SumUp's client_transaction_id. */
	async function startCheckout({ apiKey, merchantCode, readerId }, { amountCents, foreignId, returnUrl, description }) {
		if (!config.sumupAffiliateKey) throw new HttpError(...ERRORS.INVALID_AFFILIATE_KEY);
		const res = await request(apiKey, 'POST', `/v0.1/merchants/${enc(merchantCode)}/readers/${enc(readerId)}/checkout`, {
			total_amount: { currency: 'EUR', minor_unit: 2, value: amountCents },
			affiliate: { app_id: config.sumupAppId, key: config.sumupAffiliateKey, foreign_transaction_id: foreignId },
			...(returnUrl ? { return_url: returnUrl } : {}),
			...(description ? { description } : {}),
		});
		return res.data.client_transaction_id;
	}

	/** Cancels the payment on the terminal while it still waits for the card. */
	async function cancelCheckout({ apiKey, merchantCode, readerId }) {
		await request(apiKey, 'POST', `/v0.1/merchants/${enc(merchantCode)}/readers/${enc(readerId)}/terminate`);
	}

	/**
	 * The payment as SumUp sees it: { status: "pending" | "successful" | "failed", amountCents,
	 * transactionCode }. Asked from SumUp itself, so a forged webhook can't mark a bill as paid.
	 */
	async function payment({ apiKey, merchantCode }, clientTransactionId) {
		let tx;
		try {
			tx = await request(apiKey, 'GET',
				`/v2.1/merchants/${enc(merchantCode)}/transactions?client_transaction_id=${enc(clientTransactionId)}`);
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

	return { merchant, pairReader, readerStatus, startCheckout, cancelCheckout, payment };
}

module.exports = { createSumupService };
