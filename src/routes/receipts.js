const express = require('express');
const validate = require('../lib/validate');
const { HttpError } = require('../lib/errors');

function receiptRoutes({ restaurants, acube, requireStaff, requireRole, publicLimiter }) {
	const router = express.Router();

	// Storno: voids a fiscal receipt issued by the caller's own restaurant.
	router.post('/void_receipt', requireStaff, requireRole('admin', 'waiter'), async (req, res) => {
		const uuid = validate.receiptUuid(req.body.receipt_uuid);
		if (await acube.ownerOf(uuid) !== req.staff.restaurantId) throw new HttpError(404, 'Receipt not found.');
		const restaurant = await restaurants.load(req.staff.restaurantId);
		try {
			const voided = await acube.voidReceipt({ restaurant, uuid });
			res.json({ success: true, original_uuid: uuid, void_uuid: voided.uuid, status: voided.status, message: 'Receipt voided successfully' });
		} catch (error) {
			// e.g. a receipt that is too old to void
			const details = error.response?.data?.detail || error.message;
			console.error('Void failed:', details);
			throw new HttpError(502, 'Failed to void receipt', details);
		}
	});

	// The customer's QR code. Public by design; the unguessable UUID is the only key.
	router.get('/public/receipt/:uuid', publicLimiter, async (req, res) => {
		let uuid;
		try {
			uuid = validate.receiptUuid(req.params.uuid, 'uuid');
		} catch (e) {
			return res.status(404).send('Receipt not found.');
		}
		const owner = await acube.ownerOf(uuid);
		if (!owner) return res.status(404).send('Receipt not found.');
		try {
			const restaurant = await restaurants.load(owner);
			const pdf = await acube.receiptPdfStream({ restaurant, uuid });
			res.setHeader('Content-Type', 'application/pdf');
			res.setHeader('Content-Disposition', `inline; filename="receipt_${uuid}.pdf"`);
			res.setHeader('Cache-Control', 'private, max-age=300');
			pdf.pipe(res);
		} catch (error) {
			console.error(`Receipt ${uuid} unavailable:`, error.message);
			res.status(503).send('Could not retrieve the receipt. It may not be ready yet, please try again in a minute.');
		}
	});

	return router;
}

module.exports = { receiptRoutes };
