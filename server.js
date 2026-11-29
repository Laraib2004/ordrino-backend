// Entry point: load config, connect to Firebase, start the HTTP server.
const admin = require('firebase-admin');
const { loadConfig, assertBootConfig, serviceAccountOf } = require('./src/config');
const { createApp } = require('./src/app');

const config = loadConfig();
try {
	assertBootConfig(config);
} catch (e) {
	console.error('FATAL:', e.message);
	process.exit(1);
}

admin.initializeApp({ credential: admin.credential.cert(serviceAccountOf(config)) });

const app = createApp({ config, db: admin.firestore(), auth: admin.auth(), admin });
app.listen(config.port, () => console.log(`Server running on port ${config.port}`));
