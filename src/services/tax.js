// VAT ("IVA") for Italian fiscal receipts.
//
// By default VAT is set by hand: each menu item stores its rate and the restaurant has a
// default rate for older items that have none. Stripe Tax (a paid Stripe product) is only
// used when a restaurant explicitly sets tax_mode: "stripe".

// Rates A-Cube accepts, plus the "nature" codes for VAT-exempt lines (N2 = not subject, used for tips).
const VAT_CODES = ['4', '5', '10', '22', 'N1', 'N2', 'N3', 'N4', 'N5', 'N6'];

// Restaurant service ("somministrazione") is 10% in Italy.
const FALLBACK_VAT_CODE = '10';

function normalizeVatCode(value) {
	if (value === undefined || value === null || value === '') return null;
	const raw = String(value).trim().toUpperCase().replace('%', '');
	if (/^N[1-6]$/.test(raw)) return raw;
	const number = Number(raw.replace(',', '.'));
	if (!Number.isFinite(number)) return null;
	const code = String(Number(number.toFixed(2))); // "10.00" -> "10"
	return VAT_CODES.includes(code) ? code : null;
}

function isValidVatCode(value) {
	return normalizeVatCode(value) !== null;
}

function usesStripeTax(restaurant) {
	return restaurant.tax_mode === 'stripe';
}

// The VAT code printed for one receipt line, without Stripe.
function manualVatCode(item, restaurant) {
	return normalizeVatCode(item.vat_rate_code)
		|| normalizeVatCode(restaurant.default_vat_rate)
		|| FALLBACK_VAT_CODE;
}

module.exports = { VAT_CODES, FALLBACK_VAT_CODE, normalizeVatCode, isValidVatCode, usesStripeTax, manualVatCode };
