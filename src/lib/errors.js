// An error whose message is safe to show to restaurant staff.
class HttpError extends Error {
	constructor(status, message, details) {
		super(message);
		this.status = status;
		this.details = details;
	}
}

const badRequest = (message) => new HttpError(400, message);
const forbidden = (message = 'You are not allowed to do this.') => new HttpError(403, message);
const notConfigured = (message) => new HttpError(409, message);

module.exports = { HttpError, badRequest, forbidden, notConfigured };
