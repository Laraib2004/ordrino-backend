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
	'The SumUp terminal is still busy with another payment. Finish or cancel it on the terminal, then try again.': {
		de: 'Das SumUp-Terminal ist noch mit einer anderen Zahlung beschäftigt. Schließe sie am Terminal ab oder brich sie ab und versuche es dann noch einmal.',
		it: 'Il terminale SumUp è ancora occupato con un altro pagamento. Completalo o annullalo sul terminale, poi riprova.',
	},
	'The SumUp terminal is offline. Switch it on and connect it to the internet, then try again.': {
		de: 'Das SumUp-Terminal ist offline. Schalte es ein und verbinde es mit dem Internet, dann versuche es noch einmal.',
		it: 'Il terminale SumUp è offline. Accendilo e collegalo a internet, poi riprova.',
	},
	'SumUp payments are not set up correctly on the server (affiliate key).': {
		de: 'SumUp-Zahlungen sind auf dem Server nicht richtig eingerichtet (Affiliate-Schlüssel).',
		it: 'I pagamenti SumUp non sono configurati correttamente sul server (chiave affiliate).',
	},
	'SumUp did not accept the API key. The manager can enter it again in "Restaurant details".': {
		de: 'SumUp hat den API-Schlüssel nicht akzeptiert. Der Manager kann ihn unter „Restaurantdaten“ neu eingeben.',
		it: 'SumUp non ha accettato la chiave API. Il responsabile può reinserirla in "Dati del ristorante".',
	},
	'SumUp terminal not found. The manager can pair it again in "Restaurant details".': {
		de: 'SumUp-Terminal nicht gefunden. Der Manager kann es unter „Restaurantdaten“ neu koppeln.',
		it: 'Terminale SumUp non trovato. Il responsabile può associarlo di nuovo in "Dati del ristorante".',
	},
	'This test terminal (Virtual Solo) only works with a SumUp test account. Use a real SumUp Solo with this account.': {
		de: 'Dieses Testterminal (Virtual Solo) funktioniert nur mit einem SumUp-Testkonto. Verwende mit diesem Konto ein echtes SumUp Solo.',
		it: 'Questo terminale di prova (Virtual Solo) funziona solo con un account SumUp di prova. Con questo account usa un vero SumUp Solo.',
	},
	'SumUp did not accept the request.': {
		de: 'SumUp hat die Anfrage nicht akzeptiert.',
		it: 'SumUp non ha accettato la richiesta.',
	},
	'SumUp did not answer. Please try again.': {
		de: 'SumUp hat nicht geantwortet. Bitte versuche es noch einmal.',
		it: 'SumUp non ha risposto. Riprova.',
	},
	'This SumUp account has no merchant code.': {
		de: 'Dieses SumUp-Konto hat keinen Händlercode.',
		it: 'Questo account SumUp non ha un codice esercente.',
	},
	'SumUp is not set up yet. The manager can set it up in "Restaurant details".': {
		de: 'SumUp ist noch nicht eingerichtet. Der Manager kann es unter „Restaurantdaten“ einrichten.',
		it: 'SumUp non è ancora configurato. Il responsabile può configurarlo in "Dati del ristorante".',
	},
	'No SumUp terminal is paired yet. The manager can pair it in "Restaurant details".': {
		de: 'Es ist noch kein SumUp-Terminal gekoppelt. Der Manager kann es unter „Restaurantdaten“ koppeln.',
		it: 'Nessun terminale SumUp è ancora associato. Il responsabile può associarlo in "Dati del ristorante".',
	},
	'The pairing code has 8 or 9 letters and numbers.': {
		de: 'Der Kopplungscode hat 8 oder 9 Buchstaben und Ziffern.',
		it: 'Il codice di associazione ha 8 o 9 lettere e numeri.',
	},
	'No terminal is waiting with this code. Check the code on the terminal (it is valid for 5 minutes) and try again.': {
		de: 'Kein Terminal wartet auf diesen Code. Prüfe den Code am Terminal (er gilt 5 Minuten) und versuche es noch einmal.',
		it: 'Nessun terminale è in attesa con questo codice. Controlla il codice sul terminale (vale 5 minuti) e riprova.',
	},
	'Ordrino no longer has access to the SumUp account. The manager can connect SumUp again in "Restaurant details".': {
		de: 'Ordrino hat keinen Zugriff mehr auf das SumUp-Konto. Der Manager kann SumUp unter „Restaurantdaten“ neu verbinden.',
		it: 'Ordrino non ha più accesso all\'account SumUp. Il responsabile può ricollegare SumUp in "Dati del ristorante".',
	},
	'Connecting with SumUp is not available yet. Use an API key instead.': {
		de: 'Die Verbindung mit SumUp ist noch nicht verfügbar. Verwende stattdessen einen API-Schlüssel.',
		it: 'Il collegamento con SumUp non è ancora disponibile. Usa invece una chiave API.',
	},
	'Payment not found.': {
		de: 'Zahlung nicht gefunden.',
		it: 'Pagamento non trovato.',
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
