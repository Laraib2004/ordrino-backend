const test = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('crypto');
const { encrypt, decrypt } = require('../src/lib/crypto');
const { normalizeVatCode, manualVatCode } = require('../src/services/tax');
const { searchValue } = require('../src/services/stripe');
const validate = require('../src/lib/validate');

const KEY = 'b'.repeat(64);

test('secrets round-trip with AES-GCM and tampering is detected', () => {
	const value = encrypt('sk_live_123', KEY);
	assert.match(value, /^gcm:/);
	assert.equal(decrypt(value, KEY), 'sk_live_123');
	const parts = value.split(':');
	parts[3] = (parts[3][0] === '0' ? '1' : '0') + parts[3].slice(1);
	assert.throws(() => decrypt(parts.join(':'), KEY));
});

test('values encrypted with the old AES-CBC format still decrypt', () => {
	const iv = nodeCrypto.randomBytes(16);
	const cipher = nodeCrypto.createCipheriv('aes-256-cbc', Buffer.from(KEY, 'hex'), iv);
	const legacy = iv.toString('hex') + ':' + Buffer.concat([cipher.update('old'), cipher.final()]).toString('hex');
	assert.equal(decrypt(legacy, KEY), 'old');
});

test('VAT codes are normalized and unknown rates refused', () => {
	assert.equal(normalizeVatCode('10.0'), '10');
	assert.equal(normalizeVatCode(22), '22');
	assert.equal(normalizeVatCode('4,00 %'), '4');
	assert.equal(normalizeVatCode('n2'), 'N2');
	assert.equal(normalizeVatCode('17'), null);
	assert.equal(manualVatCode({}, { default_vat_rate: '22' }), '22');
	assert.equal(manualVatCode({ vat_rate_code: 'bogus' }, {}), '10');
});

test('item validation', () => {
	assert.throws(() => validate.items([]));
	assert.throws(() => validate.items([{ name: 'x', quantity: 0, unit_price: 100 }]));
	assert.throws(() => validate.items([{ name: 'x', quantity: 1, unit_price: 1.5 }]));
	assert.deepEqual(validate.items([{ name: ' Pizza ', quantity: 2, unit_price: 900, vat_rate_code: 10 }]),
		[{ menu_item_id: undefined, name: 'Pizza', quantity: 2, unit_price: 900, vat_rate_code: '10' }]);
});

test('stripe search values escape quotes', () => {
	assert.equal(searchValue("all'amatriciana"), "all\\'amatriciana");
});
