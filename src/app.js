// Builds the Express app from its dependencies, so tests can pass fakes for Firebase, Stripe and A-Cube.
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { HttpError } = require('./lib/errors');
const { localizeResponses } = require('./lib/i18n');
const { createAuthMiddleware, requireRole } = require('./middleware/auth');
const { createRestaurantService } = require('./services/restaurants');
const { createAcubeService } = require('./services/acube');
const { createStripeService } = require('./services/stripe');
const { createOperationService } = require('./services/operations');
const { createSumupService } = require('./services/sumup');
const { paymentRoutes } = require('./routes/payments');
const { receiptRoutes } = require('./routes/receipts');
const { productRoutes } = require('./routes/products');
const { connectRoutes } = require('./routes/connect');
const { staffRoutes } = require('./routes/staff');
const { sumupRoutes } = require('./routes/sumup');

function createApp({ config, db, auth, admin, services = {} }) {
	const restaurants = services.restaurants || createRestaurantService({ db, encryptionKey: config.encryptionKey });
	const acube = services.acube || createAcubeService({ db, admin, config });
	const stripe = services.stripe || createStripeService({
		platformKey: config.stripePlatformKey, platformFeeBps: config.platformFeeBps,
	});
	const operations = services.operations || createOperationService({ db, admin });
	const sumup = services.sumup || createSumupService({ config });
	const authMiddleware = services.authMiddleware || createAuthMiddleware({ auth, db });
	const { requireStaff } = authMiddleware;

	const app = express();
	app.set('trust proxy', 1); // Render terminates TLS in front of us
	app.disable('x-powered-by');
	app.use(helmet());
	app.use(express.json({ limit: '100kb' }));
	app.use(localizeResponses);
	// No CORS headers on purpose: only the Android app calls this API, never a browser page.

	const apiLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false });
	const publicLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });

	const publicBaseUrlOf = (req) => config.publicBaseUrl || `${req.protocol}://${req.get('host')}`;

	app.get('/health', (req, res) => {
		console.log('checking health - OK - ignore');
		res.json({ ok: true });
	});
	app.use(receiptRoutes({ restaurants, acube, requireStaff, requireRole, publicLimiter }));
	app.use(apiLimiter, productRoutes({ restaurants, stripe, requireStaff, requireRole }));
	app.use(apiLimiter, staffRoutes({ db, auth, requireStaff, requireRole, onStaffRemoved: authMiddleware.forget }));
	app.use(apiLimiter, connectRoutes({
		restaurants, stripe, auth, publicBaseUrlOf, encryptionKey: config.encryptionKey, requireStaff, requireRole,
	}));
	// Before the payment routes: those require a login for every request, SumUp's webhook has none
	app.use(apiLimiter, sumupRoutes({
		restaurants, sumup, operations, encryptionKey: config.encryptionKey, publicBaseUrlOf, requireStaff, requireRole, publicLimiter,
	}));
	app.use(apiLimiter, paymentRoutes({ restaurants, stripe, acube, operations, publicBaseUrlOf, requireStaff, requireRole }));

	app.use((req, res) => res.status(404).json({ error: 'Not found' }));

	// Express 5 forwards rejected promises from async handlers here.
	app.use((err, req, res, next) => {
		if (err instanceof HttpError) {
			return res.status(err.status).json({ error: err.message, ...(err.details ? { details: err.details } : {}) });
		}
		if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
		// Stripe errors carry messages written for end users ("Your card was declined.")
		if (err.type && String(err.type).startsWith('Stripe')) {
			return res.status(402).json({ error: err.message });
		}
		console.error(`${req.method} ${req.path} failed:`, err);
		res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
	});

	return app;
}

module.exports = { createApp };
