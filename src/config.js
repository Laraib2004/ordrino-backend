// All environment configuration in one place, validated once at boot.
require('dotenv').config();

function loadConfig(env = process.env) {
	const isProduction = env.NODE_ENV === 'production';
	return {
		port: Number(env.PORT) || 3000,
		isProduction,
		// Base URL printed into customers' receipt QR codes. Never taken from the request body:
		// a client-supplied URL let anyone point the QR code at their own site.
		publicBaseUrl: (env.PUBLIC_BASE_URL || '').replace(/\/+$/, '') || null,
		acubeApiUrl: env.ACUBE_API_URL || 'https://api-sandbox.acubeapi.com',
		acubeLoginUrl: env.ACUBE_LOGIN_URL || (isProduction
			? 'https://common.api.acubeapi.com/login'
			: 'https://common-sandbox.api.acubeapi.com/login'),
		encryptionKey: env.ENCRYPTION_KEY,
		// Ordrino's own Stripe platform key (Stripe Connect); restaurants never hand over keys
		stripePlatformKey: env.STRIPE_SECRET_KEY || null,
		// SumUp Solo terminals: Ordrino's affiliate key, required for every payment
		sumupApiUrl: env.SUMUP_API_URL || 'https://api.sumup.com',
		sumupAffiliateKey: env.SUMUP_AFFILIATE_KEY || null,
		sumupAppId: env.SUMUP_APP_ID || 'com.ordrino.orderman',
		// "Connect with SumUp": Ordrino's OAuth app (SumUp > Developer settings > OAuth apps)
		sumupClientId: env.SUMUP_CLIENT_ID || null,
		sumupClientSecret: env.SUMUP_CLIENT_SECRET || null,
		sumupOauthScopes: env.SUMUP_OAUTH_SCOPES || null,
		// Optional platform fee on card payments, in basis points (100 = 1%)
		platformFeeBps: Math.max(0, Number(env.PLATFORM_FEE_BPS) || 0),
		// The service-account JSON itself (Render), or a path to the key file (local development)
		firebaseServiceAccount: env.FIREBASE_SERVICE_ACCOUNT,
		firebaseServiceAccountFile: env.FIREBASE_SERVICE_ACCOUNT_FILE,
	};
}

function assertBootConfig(config) {
	const problems = [];
	if (!config.firebaseServiceAccount && !config.firebaseServiceAccountFile) {
		problems.push('FIREBASE_SERVICE_ACCOUNT or FIREBASE_SERVICE_ACCOUNT_FILE is missing');
	}
	if (!/^[0-9a-fA-F]{64}$/.test(config.encryptionKey || '')) problems.push('ENCRYPTION_KEY must be 64 hex characters');
	if (config.isProduction && !config.publicBaseUrl) problems.push('PUBLIC_BASE_URL is required in production');
	if (problems.length) throw new Error('Invalid configuration: ' + problems.join('; '));
}

function serviceAccountOf(config) {
	if (config.firebaseServiceAccountFile) {
		return JSON.parse(require('fs').readFileSync(config.firebaseServiceAccountFile, 'utf8'));
	}
	return JSON.parse(config.firebaseServiceAccount);
}

module.exports = { loadConfig, assertBootConfig, serviceAccountOf };
