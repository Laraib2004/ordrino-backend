// Stand-in for the A-Cube fiscal receipt API, for local end-to-end tests only.
// Logs every receipt it receives to receipts.log so VAT codes and totals can be checked.
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

const LOG = path.join(__dirname, 'receipts.log');
let count = 0;

http.createServer((req, res) => {
	let body = '';
	req.on('data', c => body += c);
	req.on('end', () => {
		const send = (status, data, type = 'application/json') => {
			res.writeHead(status, { 'Content-Type': type });
			res.end(type === 'application/json' ? JSON.stringify(data) : data);
		};
		if (req.method === 'POST' && req.url === '/login') return send(200, { token: 'mock-token' });
		if (req.headers.authorization !== 'Bearer mock-token') return send(401, { detail: 'bad token' });
		if (req.method === 'POST' && req.url === '/receipts') {
			const uuid = crypto.randomUUID();
			fs.appendFileSync(LOG, JSON.stringify({ uuid, ...JSON.parse(body) }) + '\n');
			return send(201, { uuid });
		}
		const m = req.url.match(/^\/receipts\/([0-9a-f-]{36})(\/details)?$/);
		if (m && req.method === 'GET') {
			if ((req.headers.accept || '').includes('pdf')) return send(200, '%PDF-1.4 mock receipt ' + m[1], 'application/pdf');
			return send(200, { status: 'ready', document_number: `0001-${String(++count).padStart(4, '0')}` });
		}
		if (m && req.method === 'DELETE') {
			const uuid = crypto.randomUUID();
			fs.appendFileSync(LOG, JSON.stringify({ voided: m[1], uuid }) + '\n');
			return send(200, { uuid, status: 'ready' });
		}
		send(404, { detail: 'not found' });
	});
}).listen(4010, () => console.log('mock A-Cube on 4010'));
