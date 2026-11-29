# Ordrino Backend

Express API behind the [Ordrino](https://github.com/Laraib2004/orderman) Android POS app. It does what the phone must never do itself:

1. **Holds tenant secrets.** Each restaurant's Stripe key and A-Cube password live encrypted in `restaurant_secrets/{id}`, which the app can never read.
2. **Takes card payments** through Stripe Terminal (Tap to Pay).
3. **Fiscalizes** every sale through **A-Cube** (Italian electronic receipts) and serves the receipt PDF behind a public URL for the customer's QR code.

VAT is set **by hand** on each menu item (default: the restaurant's `default_vat_rate`, else 10%). Stripe Tax and Stripe Invoicing are optional paid extras, used only for restaurants with `tax_mode: "stripe"`.

Deployed at `https://ordrino-backend.onrender.com`.

---

## Project layout

```
server.js                     entry point: config, Firebase Admin, listen
src/
  app.js                      builds the Express app from its dependencies (tests pass fakes)
  config.js                   environment variables, validated at boot
  middleware/auth.js          Firebase ID token -> req.staff { uid, role, restaurantId }
  routes/payments.js          /connection_token, /create_payment_intent, /capture_payment_intent, /cash_payment
  routes/receipts.js          /void_receipt, GET /public/receipt/:uuid
  routes/products.js          /create-update-product (tax_mode "stripe" only)
  services/restaurants.js     public settings + decrypted secrets per restaurant, menu VAT rates
  services/acube.js           A-Cube login cache, issue / void / fetch receipts
  services/stripe.js          per-tenant Stripe client, payments, optional Stripe Tax invoices
  services/tax.js             VAT codes and the manual VAT rules
  lib/crypto.js               AES-256-GCM for secrets (reads old AES-CBC values too)
  lib/validate.js             request validation (amounts are integer cents)
  lib/errors.js               HttpError: messages safe to show to staff
firebase/
  firestore.rules             Firestore security rules (tenant isolation, roles)
  rules.test.js               rules tests, run against the Firestore emulator
scripts/
  encrypt-secret.js           encrypt a Stripe key / A-Cube password for restaurant_secrets
  migrate-secrets.js          one-off: move secrets out of restaurants/{id}, index old receipts
test/                         API and unit tests (node:test)
```

---

## Security model

- **Every app route needs a Firebase ID token** (`Authorization: Bearer <token>`). The restaurant and role come from `users/{uid}`, never from the request body; an old-style `restaurant_id` in the body must match or the request is refused (403). Disabled or deleted staff accounts stop working at once (`checkRevoked`).
- **Roles:** payments, connection tokens and storno need `admin` or `waiter`; product sync needs `admin`.
- **Storno** only works on receipts issued by the caller's restaurant (`fiscal_receipts/{uuid}.restaurant_id`).
- **The QR URL** comes from `PUBLIC_BASE_URL`, never from the client.
- **Input validation:** amounts are whole cents (card payments €0.50 to €10,000), at most 200 items per receipt, receipt ids must be UUIDs.
- **Rate limits:** 120 requests/min per IP on the API, 30/min on the public receipt route. `helmet` headers, no CORS (only the Android app calls this API).
- **Errors:** unexpected errors answer with a generic message; details stay in the server log.
- **Firestore rules** (`firebase/firestore.rules`): staff only see their own restaurant; only admins edit the menu, tables and business details; preparers can only move a ticket's status; nobody can change their own role; secrets and the receipt index are server-only.

---

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | yes* | the service-account JSON on one line (Render) |
| `FIREBASE_SERVICE_ACCOUNT_FILE` | yes* | or a path to the key file (local development) |
| `ENCRYPTION_KEY` | yes | 64 hex characters; boot fails otherwise |
| `PUBLIC_BASE_URL` | in production | base URL printed in receipt QR codes, e.g. `https://ordrino-backend.onrender.com` |
| `NODE_ENV` | no | `production` uses the live A-Cube login host |
| `ACUBE_API_URL` | no | defaults to the A-Cube sandbox; set `https://api.acubeapi.com` when going live |
| `ACUBE_LOGIN_URL` | no | overrides the login host (local tests) |
| `PORT` | no | defaults to 3000 |

See `.env.example`.

---

## Running and testing

```bash
npm ci
npm test              # API + unit tests, no network
npm run test:rules    # Firestore rules, starts the emulator (needs Java and firebase-tools)
npm start
```

CI (`.github/workflows/ci.yml`) runs both test suites and `npm audit` on every push and pull request.

---

## API

All app routes take JSON and need the `Authorization` header. Amounts are cents.

| Route | Body | Answer |
|---|---|---|
| `POST /connection_token` | – | `{ secret }` |
| `POST /create_payment_intent` | `{ amount }` | `{ client_secret, id }` |
| `POST /capture_payment_intent` | `{ payment_intent_id, items, tip_amount_cents }` | `{ success, stripe_status, hosted_invoice_url, fiscal_receipt, fiscal_error? }` |
| `POST /cash_payment` | `{ items, tip_amount_cents }` | `{ success, invoice_id, hosted_invoice_url, fiscal_receipt, fiscal_error? }` |
| `POST /void_receipt` | `{ receipt_uuid }` | `{ success, original_uuid, void_uuid, status }` |
| `POST /create-update-product` | `{ create, prod_id, itemName, unit_amount, description, tax_code }` | `{ prodId, synced }` |
| `GET /public/receipt/:uuid` | – | the receipt PDF (public) |
| `GET /health` | – | `{ ok: true }` |

`items` are `[{ name, quantity, unit_price, menu_item_id }]`. The VAT code of each line is taken from `restaurants/{id}/menuItems/{menu_item_id}.vatRate`, so it cannot be changed from the phone. Tips are always printed with VAT nature `N2`.

Once a card capture succeeds the route always answers `200`: if the receipt fails afterwards, `hosted_invoice_url` is missing and `fiscal_error` says why. The card is charged at that point, so the app closes the items and tells staff to issue the receipt manually instead of charging again.

---

## Firestore data used by the backend

```
restaurants/{id}            name, address, city, province, country, vat_number, recipient_code,
                            api_domain, default_vat_rate ("10"), tax_mode ("manual" | "stripe")
restaurant_secrets/{id}     stripe_secret_key (encrypted), acube_email, acube_password (encrypted)
restaurants/{id}/menuItems  ..., vatRate ("4" | "5" | "10" | "22")
users/{uid}                 role, restaurantId, name
fiscal_receipts/{uuid}      restaurant_id, created_at   (written by the backend)
```

To add a secret: `node scripts/encrypt-secret.js "sk_live_..."` and store the output in `restaurant_secrets/{id}`.

**Stripe Tax mode** (`tax_mode: "stripe"`) additionally needs Stripe Tax enabled, a product named `Tip`, and every menu item as an active Stripe product with the same name.

---

## Deployment

Render redeploys on every push to the default branch. Set the environment variables in the Render dashboard; `.env` is never deployed.

This version changes the API contract, so roll out in this order:

1. **Release the new app** (it sends the login token and still sends the old fields, so it works with the old backend).
2. **Deploy this backend** with `PUBLIC_BASE_URL` set. Old app versions stop working from here on.
3. **Move the secrets:** `node scripts/migrate-secrets.js` (dry run), then `--apply`.
4. **Deploy the rules:** `firebase deploy --only firestore:rules --config firebase/firebase.json --project orderman-a6fda`.
5. **Turn off public sign-up** in Firebase Authentication (staff accounts are created by the platform).

On Render's free tier the instance sleeps; the first request after a quiet period can take several seconds.

---

## Known limitations

- Storno cancels the fiscal receipt only; card refunds are done in the Stripe dashboard.
- Kitchen and bar share one ticket status; a mixed ticket marked "served" by the kitchen disappears for the bar too.
- Prices on a receipt come from the bill on the phone (they may differ from today's menu price on purpose); the captured card amount is checked against them and mismatches are logged.
