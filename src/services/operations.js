// One-time operation codes for payments and receipts.
//
// The app creates an operation id before a payment and sends it with every request for that
// payment, including retries after a lost answer. payment_operations/{id} (server only) remembers
// what already happened, so a retry never charges a card or issues a fiscal receipt twice:
//
//   stage      "started" -> "capturing" / "paying" -> "done" | "failed"
//   payment_intent_id   the Stripe PaymentIntent of a card payment
//   receipt             { uuid, public_url } once A-Cube created the receipt
//   receipt_unknown     A-Cube may have created a receipt but the answer was lost: never reissue
//   result              the answer sent to the app when the operation finished
const { HttpError, badRequest } = require('../lib/errors');

// A request still working on an operation holds it this long; then a retry may take over
const LEASE_MS = 3 * 60 * 1000;

function validId(id) {
	if (id === undefined || id === null || id === '') return null;
	if (typeof id !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(id)) throw badRequest('operation_id is invalid');
	return id;
}

// Firestore rejects undefined values, and answers like { invoice_pdf: undefined } are common
function withoutUndefined(value) {
	if (Array.isArray(value)) return value.map(withoutUndefined);
	if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
	return Object.fromEntries(Object.entries(value)
		.filter(([, inner]) => inner !== undefined)
		.map(([key, inner]) => [key, withoutUndefined(inner)]));
}

function createOperationService({ db, admin, now = () => Date.now() }) {
	const ref = (id) => db.collection('payment_operations').doc(id);

	async function get(id, restaurantId) {
		const doc = await ref(id).get();
		if (!doc.exists) return null;
		const data = doc.data();
		if (data.restaurant_id !== restaurantId) throw new HttpError(404, 'Operation not found.');
		return data;
	}

	/**
	 * Claims the operation for this request. Returns the stored record (with .done when it already
	 * finished, so the caller just repeats the stored answer). Throws 409 while another request
	 * is still working on it.
	 */
	async function claim(id, restaurantId, kind, stage) {
		return db.runTransaction(async (tx) => {
			const doc = await tx.get(ref(id));
			const data = doc.exists ? doc.data() : null;
			if (data && data.restaurant_id !== restaurantId) throw new HttpError(404, 'Operation not found.');
			if (data && data.stage === 'done') return { ...data, done: true };
			if (data && data.lease_until && data.lease_until > now() && data.stage === stage) {
				throw new HttpError(409, 'This payment is still being processed. Please wait a moment and try again.');
			}
			const update = {
				restaurant_id: restaurantId,
				kind,
				stage,
				lease_until: now() + LEASE_MS,
				updated_at: admin.firestore.FieldValue.serverTimestamp(),
				...(data ? {} : { created_at: admin.firestore.FieldValue.serverTimestamp() }),
			};
			tx.set(ref(id), update, { merge: true });
			return { ...(data || {}), ...update, done: false };
		});
	}

	async function save(id, fields) {
		await ref(id).set({ ...withoutUndefined(fields), updated_at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
	}

	async function finish(id, result) {
		await save(id, { stage: 'done', lease_until: 0, result });
	}

	// Nothing irreversible happened: a retry may start over
	async function fail(id) {
		await save(id, { stage: 'failed', lease_until: 0 });
	}

	return { validId, get, claim, save, finish, fail };
}

module.exports = { createOperationService, validId };
