const express = require('express');
const validate = require('../lib/validate');
const { usesStripeTax } = require('../services/tax');

// Stripe product catalogue sync. Only restaurants on tax_mode "stripe" need it: with manual VAT
// the menu lives in Firestore alone and this route does nothing.
function productRoutes({ restaurants, stripe, requireStaff, requireRole }) {
	const router = express.Router();

	router.post('/create-update-product', requireStaff, requireRole('admin'), async (req, res) => {
		const body = req.body;
		const restaurant = await restaurants.load(req.staff.restaurantId);
		if (!usesStripeTax(restaurant.settings)) {
			return res.json({ prodId: body.prod_id || null, synced: false });
		}
		const prodId = await stripe.upsertProduct(restaurant, {
			create: body.create === true,
			prodId: body.create === true ? undefined : validate.text(body.prod_id, 'prod_id', { max: 100 }),
			name: validate.text(body.itemName, 'itemName'),
			unitAmount: validate.cents(body.unit_amount, 'unit_amount', { min: 0 }),
			description: validate.text(body.description, 'description', { max: 500, required: false }) || '',
			taxCode: validate.text(body.tax_code, 'tax_code', { max: 50, required: false }),
			currency: 'eur',
		});
		res.json({ prodId, synced: true });
	});

	return router;
}

module.exports = { productRoutes };
