const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { MESSAGES, localize } = require('../src/lib/i18n');

// All source files joined, with string concatenations ('a ' + 'b') folded so split messages match
function sourceText() {
	const files = [];
	const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
		const full = path.join(dir, e.name);
		if (e.isDirectory()) walk(full); else if (e.name.endsWith('.js') && e.name !== 'i18n.js') files.push(full);
	});
	walk(path.join(__dirname, '..', 'src'));
	return files.map(f => fs.readFileSync(f, 'utf8')).join('\n').replace(/'\s*\n?\s*\+\s*'/g, '');
}

test('every translated message still exists in the code, in German and Italian', () => {
	const source = sourceText();
	for (const [english, translations] of Object.entries(MESSAGES)) {
		assert.ok(source.includes(english), `"${english}" is no longer used: update src/lib/i18n.js`);
		assert.ok(translations.de && translations.it, `"${english}" needs German and Italian`);
	}
});

test('receipt errors inside a successful payment are translated too', () => {
	const body = localize({
		success: true,
		fiscal_error: 'Could not log in to the fiscal receipt service (A-Cube).',
		fiscal_receipt: { success: false, error: 'Could not log in to the fiscal receipt service (A-Cube).' },
	}, 'it');
	assert.equal(body.fiscal_error, 'Accesso al servizio scontrini (A-Cube) non riuscito.');
	assert.equal(body.fiscal_receipt.error, 'Accesso al servizio scontrini (A-Cube) non riuscito.');
	assert.equal(body.success, true);
});
