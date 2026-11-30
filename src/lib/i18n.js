// Messages staff can see, in the app's languages. The app sends its language in Accept-Language;
// answers keep English for anything not listed here (developer messages, texts from Stripe).
const LANGUAGES = ['en', 'de', 'it'];

const MESSAGES = {
	'Please sign in again.': {
		de: 'Bitte melde dich erneut an.',
		it: 'Accedi di nuovo.',
	},
	'Your login has expired. Please sign in again.': {
		de: 'Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.',
		it: 'Il tuo accesso è scaduto. Accedi di nuovo.',
	},
	'Something went wrong on the server. Please try again.': {
		de: 'Auf dem Server ist etwas schiefgelaufen. Bitte versuche es noch einmal.',
		it: 'Qualcosa è andato storto sul server. Riprova.',
	},
	'Not found': { de: 'Nicht gefunden', it: 'Non trovato' },
	'Restaurant not found': { de: 'Restaurant nicht gefunden', it: 'Ristorante non trovato' },
	'Receipt not found.': { de: 'Beleg nicht gefunden.', it: 'Scontrino non trovato.' },
	'Failed to void receipt': {
		de: 'Der Beleg konnte nicht storniert werden',
		it: 'Non è stato possibile annullare lo scontrino',
	},
	'Card payments are not set up yet. The manager can set them up in "Restaurant details".': {
		de: 'Kartenzahlungen sind noch nicht eingerichtet. Der Manager kann sie unter „Restaurantdaten“ einrichten.',
		it: 'I pagamenti con carta non sono ancora configurati. Il responsabile può configurarli in "Dati del ristorante".',
	},
	'Please fill in the street, postcode and city in "Restaurant details" first.': {
		de: 'Bitte trage zuerst Straße, Postleitzahl und Ort unter „Restaurantdaten“ ein.',
		it: 'Inserisci prima via, CAP e città in "Dati del ristorante".',
	},
	'Card payments are already set up with a Stripe key.': {
		de: 'Kartenzahlungen sind bereits mit einem Stripe-Schlüssel eingerichtet.',
		it: 'I pagamenti con carta sono già configurati con una chiave Stripe.',
	},
	'Fiscal receipts are not set up for this restaurant (no A-Cube account).': {
		de: 'Steuerbelege sind für dieses Restaurant nicht eingerichtet (kein A-Cube-Konto).',
		it: 'Gli scontrini fiscali non sono configurati per questo ristorante (nessun account A-Cube).',
	},
	'Could not log in to the fiscal receipt service (A-Cube).': {
		de: 'Anmeldung beim Belegdienst (A-Cube) fehlgeschlagen.',
		it: 'Accesso al servizio scontrini (A-Cube) non riuscito.',
	},
	'A-Cube did not answer, so it is not known whether the receipt was issued. Check the A-Cube dashboard before issuing it again.': {
		de: 'A-Cube hat nicht geantwortet, daher ist unklar, ob der Beleg ausgestellt wurde. Prüfe das A-Cube-Dashboard, bevor du ihn erneut ausstellst.',
		it: 'A-Cube non ha risposto, quindi non si sa se lo scontrino è stato emesso. Controlla la dashboard di A-Cube prima di emetterlo di nuovo.',
	},
	'This payment belongs to another card payment. Please start the payment again.': {
		de: 'Diese Zahlung gehört zu einer anderen Kartenzahlung. Bitte starte die Zahlung neu.',
		it: 'Questo pagamento appartiene a un altro pagamento con carta. Ricomincia il pagamento.',
	},
	'This payment is still being processed. Please wait a moment and try again.': {
		de: 'Diese Zahlung wird noch bearbeitet. Bitte warte einen Moment und versuche es dann noch einmal.',
		it: 'Questo pagamento è ancora in elaborazione. Attendi un momento e riprova.',
	},
	'This payment belongs to another restaurant.': {
		de: 'Diese Zahlung gehört zu einem anderen Restaurant.',
		it: 'Questo pagamento appartiene a un altro ristorante.',
	},
	'Operation not found.': { de: 'Vorgang nicht gefunden.', it: 'Operazione non trovata.' },
	'Please type a valid email address.': {
		de: 'Bitte gib eine gültige E-Mail-Adresse ein.',
		it: 'Inserisci un indirizzo email valido.',
	},
	'The password needs at least 8 characters.': {
		de: 'Das Passwort braucht mindestens 8 Zeichen.',
		it: 'La password deve avere almeno 8 caratteri.',
	},
	'Please choose waiter, kitchen, bar or pizzeria.': {
		de: 'Bitte wähle Service, Küche, Bar oder Pizzeria.',
		it: 'Scegli cameriere, cucina, bar o pizzeria.',
	},
	'There is already an account with this email.': {
		de: 'Mit dieser E-Mail gibt es bereits ein Konto.',
		it: 'Esiste già un account con questa email.',
	},
	'You cannot remove your own account.': {
		de: 'Du kannst dein eigenes Konto nicht entfernen.',
		it: 'Non puoi rimuovere il tuo account.',
	},
	'Staff member not found.': { de: 'Mitarbeiter nicht gefunden.', it: 'Membro del personale non trovato.' },
};

function languageOf(req) {
	return req.acceptsLanguages(...LANGUAGES) || 'en';
}

function translate(message, lang) {
	if (lang === 'en' || typeof message !== 'string') return message;
	const known = MESSAGES[message];
	return (known && known[lang]) || message;
}

// The fields that carry text for staff: { error }, { fiscal_error } and { fiscal_receipt: { error } }
function localize(body, lang) {
	if (lang === 'en' || !body || typeof body !== 'object' || Array.isArray(body)) return body;
	const out = { ...body };
	if (out.error) out.error = translate(out.error, lang);
	if (out.fiscal_error) out.fiscal_error = translate(out.fiscal_error, lang);
	if (out.fiscal_receipt && out.fiscal_receipt.error) {
		out.fiscal_receipt = { ...out.fiscal_receipt, error: translate(out.fiscal_receipt.error, lang) };
	}
	return out;
}

// Translates every JSON answer of the request into the language the app asked for
function localizeResponses(req, res, next) {
	const lang = languageOf(req);
	const json = res.json.bind(res);
	res.json = (body) => json(localize(body, lang));
	next();
}

module.exports = { MESSAGES, translate, localize, localizeResponses };
