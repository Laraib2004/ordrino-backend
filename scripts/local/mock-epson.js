// Stand-in for an Epson fiscal printer (fpmate.cgi) on port 80, for local tests only.
const http = require('http');
const fs = require('fs');
const path = require('path');
const LOG = path.join(__dirname, 'epson.log');

http.createServer((req, res) => {
	let body = '';
	req.on('data', c => body += c);
	req.on('end', () => {
		fs.appendFileSync(LOG, `${req.method} ${req.url}\n${body}\n\n`);
		res.writeHead(200, { 'Content-Type': 'text/xml' });
		res.end('<?xml version="1.0" encoding="utf-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body>'
			+ '<response success="true" code="" status="2"><addInfo><fiscalReceiptNumber>12</fiscalReceiptNumber></addInfo></response>'
			+ '</soapenv:Body></soapenv:Envelope>');
	});
}).listen(80, () => console.log('mock Epson on 80'));
