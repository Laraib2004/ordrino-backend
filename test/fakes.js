// In-memory stand-ins for Firestore, Firebase Auth and the HTTP clients.

function fakeDb(initial = {}) {
	const docs = new Map(Object.entries(initial)); // "collection/id" -> data
	const docRef = (path) => ({
		collection: (name) => ({ doc: (id) => docRef(`${path}/${name}/${id}`) }),
		async get() {
			const data = docs.get(path);
			return { exists: data !== undefined, data: () => data, get: (f) => data && data[f] };
		},
		async set(data) { docs.set(path, { ...data }); },
	});
	return {
		docs,
		collection: (name) => ({ doc: (id) => docRef(`${name}/${id}`) }),
	};
}

const fakeAdmin = { firestore: { FieldValue: { serverTimestamp: () => 'now' } } };

// Tokens look like "token-<uid>"
const fakeAuth = {
	async verifyIdToken(token) {
		const m = /^token-(.+)$/.exec(token);
		if (!m) throw new Error('bad token');
		return { uid: m[1] };
	},
};

// Records A-Cube calls; receipts are "ready" on the first poll.
function fakeAcubeHttp() {
	const calls = [];
	return {
		calls,
		async post(url, body) {
			calls.push({ method: 'POST', url, body });
			if (url.endsWith('/login')) return { data: { token: 'acube-token' } };
			return { data: { uuid: '11111111-2222-3333-4444-555555555555' } };
		},
		async get(url) {
			calls.push({ method: 'GET', url });
			return { data: { status: 'ready', document_number: '0001-0001' } };
		},
		async delete(url) {
			calls.push({ method: 'DELETE', url });
			return { data: { uuid: '99999999-2222-3333-4444-555555555555', status: 'ready' } };
		},
	};
}

function fakeStripeService(overrides = {}) {
	const calls = [];
	return {
		calls,
		async connectionToken() { return 'pst_test'; },
		async createPaymentIntent(restaurant, amount) {
			calls.push(['create', amount]);
			return { id: 'pi_1', client_secret: 'pi_1_secret' };
		},
		async capturePaymentIntent(restaurant, id) {
			calls.push(['capture', id]);
			return { id, status: 'succeeded', amount_received: 1200 };
		},
		async recordInvoiceWithStripeTax() { calls.push(['invoice']); return { id: 'in_1', invoice_pdf: 'pdf' }; },
		async upsertProduct() { calls.push(['product']); return 'prod_1'; },
		...overrides,
	};
}

module.exports = { fakeDb, fakeAdmin, fakeAuth, fakeAcubeHttp, fakeStripeService };
