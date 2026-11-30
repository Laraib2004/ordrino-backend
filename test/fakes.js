// In-memory stand-ins for Firestore, Firebase Auth and the HTTP clients.

// Like the real Firestore: an undefined value anywhere in a write is an error
function rejectUndefined(value, field = '') {
	if (value === undefined) throw new Error(`Cannot use "undefined" as a Firestore value (found in field "${field}")`);
	if (value && typeof value === 'object') {
		for (const [key, inner] of Object.entries(value)) rejectUndefined(inner, field ? `${field}.${key}` : key);
	}
}

function fakeDb(initial = {}) {
	const docs = new Map(Object.entries(initial)); // "collection/id" -> data
	const docRef = (path) => ({
		collection: (name) => ({ doc: (id) => docRef(`${path}/${name}/${id}`) }),
		async get() {
			const data = docs.get(path);
			return { exists: data !== undefined, data: () => data, get: (f) => data && data[f] };
		},
		async set(data, opts) {
			rejectUndefined(data);
			docs.set(path, opts && opts.merge ? { ...(docs.get(path) || {}), ...data } : { ...data });
		},
		async delete() { docs.delete(path); },
	});
	// Top-level collections only; enough for users.where('restaurantId', '==', id)
	const collection = (name) => ({
		doc: (id) => docRef(`${name}/${id}`),
		where: (field, op, value) => ({
			async get() {
				const matches = [...docs.entries()]
					.filter(([p, d]) => p.split('/').length === 2 && p.startsWith(`${name}/`) && d[field] === value)
					.map(([p, d]) => ({ id: p.split('/')[1], data: () => d, get: (f) => d[f] }));
				return { docs: matches };
			},
		}),
	});
	// Tests run one request at a time, so a transaction is just its reads and writes in order
	async function runTransaction(fn) {
		return fn({
			get: (ref) => ref.get(),
			set: (ref, data, opts) => { ref.set(data, opts); },
		});
	}
	return { docs, collection, runTransaction };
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
