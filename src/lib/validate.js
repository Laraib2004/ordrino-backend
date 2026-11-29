// Request validation. Everything from the app is untrusted: amounts are integer cents.
const { badRequest } = require('./errors');

const MAX_AMOUNT_CENTS = 1_000_000; // €10,000 per payment
const MAX_TIP_CENTS = 100_000;
const MAX_ITEMS = 200;

function cents(value, field, { min = 0, max = MAX_AMOUNT_CENTS } = {}) {
	if (!Number.isInteger(value) || value < min || value > max) {
		throw badRequest(`${field} must be a whole number of cents between ${min} and ${max}`);
	}
	return value;
}

function text(value, field, { max = 200, required = true } = {}) {
	if (value === undefined || value === null || value === '') {
		if (required) throw badRequest(`${field} is required`);
		return undefined;
	}
	if (typeof value !== 'string' || value.length > max) throw badRequest(`${field} is invalid`);
	return value.trim();
}

// [{ name, quantity, unit_price (cents), vat_rate_code? }]
function items(value) {
	if (!Array.isArray(value) || value.length === 0) throw badRequest('items must be a non-empty list');
	if (value.length > MAX_ITEMS) throw badRequest(`at most ${MAX_ITEMS} items per receipt`);
	return value.map((item, i) => {
		if (!item || typeof item !== 'object') throw badRequest(`items[${i}] is invalid`);
		const quantity = item.quantity;
		if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
			throw badRequest(`items[${i}].quantity must be between 1 and 1000`);
		}
		const menuItemId = text(item.menu_item_id, `items[${i}].menu_item_id`, { max: 100, required: false });
		if (menuItemId && menuItemId.includes('/')) throw badRequest(`items[${i}].menu_item_id is invalid`);
		return {
			menu_item_id: menuItemId,
			name: text(item.name, `items[${i}].name`),
			quantity,
			unit_price: cents(item.unit_price, `items[${i}].unit_price`),
			vat_rate_code: item.vat_rate_code === undefined || item.vat_rate_code === null
				? undefined : String(item.vat_rate_code),
		};
	});
}

// Fiscal receipt ids are UUIDs. Anything else must never reach the A-Cube URL path.
function receiptUuid(value, field = 'receipt_uuid') {
	if (typeof value !== 'string' || !/^[0-9a-fA-F-]{36}$/.test(value)) throw badRequest(`${field} is invalid`);
	return value;
}

module.exports = { cents, text, items, receiptUuid, MAX_AMOUNT_CENTS, MAX_TIP_CENTS };
