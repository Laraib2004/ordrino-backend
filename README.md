# Ordrino Backend

Express API behind the [Ordrino](https://github.com/Laraib2004/orderman) Android POS app. It does what the phone must never do itself:

1. **Holds tenant secrets.** Each restaurant's Stripe account id and A-Cube password live in `restaurant_secrets/{id}`, which the app can never read.
2. **Takes card payments** through Stripe Terminal (Tap to Pay) and **Stripe Connect**: Ordrino holds one platform key, every restaurant connects its own Stripe account on a Stripe-hosted page and gets paid directly.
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
  routes/connect.js           Stripe Connect onboarding: /connect/onboarding, /connect/status, /connect/refresh, /connect/done
  routes/staff.js             managers add / remove their own staff: GET/POST /staff, DELETE /staff/:uid
  services/restaurants.js     public settings + decrypted secrets per restaurant, menu VAT rates
  services/acube.js           A-Cube login cache, issue / void / fetch receipts
  services/stripe.js          per-tenant Stripe client, payments, optional Stripe Tax invoices
  services/tax.js             VAT codes and the manual VAT rules
  lib/crypto.js               AES-256-GCM for secrets (reads old AES-CBC values too)
  lib/validate.js             request validation (amounts are integer cents)
  lib/errors.js               HttpError: messages safe to show to staff
  lib/signedToken.js          short-lived signed links (Stripe onboarding refresh)
firebase/
  firestore.rules             Firestore security rules (tenant isolation, roles)
  rules.test.js               rules tests, run against the Firestore emulator
scripts/
  encrypt-secret.js           encrypt a Stripe key / A-Cube password for restaurant_secrets
  migrate-secrets.js          one-off: move secrets out of restaurants/{id}, index old receipts
  onboard-restaurant.js       add a new restaurant (client) and its manager in one step
test/                         API and unit tests (node:test)
```

---

## Security model

- **Every app route needs a Firebase ID token** (`Authorization: Bearer <token>`). The restaurant and role come from `users/{uid}`, never from the request body; an old-style `restaurant_id` in the body must match or the request is refused (403). Disabled or deleted staff accounts stop working at once (`checkRevoked`).
- **Roles:** payments, connection tokens and storno need `admin` or `waiter`; product sync, Stripe onboarding and staff management need `admin`. Managers can only add waiter / kitchen / bar accounts to their own restaurant; removing someone disables the login and revokes its tokens.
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
| `STRIPE_SECRET_KEY` | for card payments | Ordrino's Stripe **platform** key (Stripe Connect enabled) |
| `PLATFORM_FEE_BPS` | no | Ordrino's fee per card payment in basis points (100 = 1%), default 0 |
| `SUMUP_AFFILIATE_KEY` | for SumUp | Ordrino's SumUp affiliate key, sent with every SumUp payment (one key for all restaurants) |
| `SUMUP_CLIENT_ID`, `SUMUP_CLIENT_SECRET` | for "Connect with SumUp" | Ordrino's SumUp OAuth app; without them only API keys can be used |
| `SUMUP_OAUTH_SCOPES` | no | scopes requested at the SumUp login, default `user.profile_readonly transactions.history readers.read readers.write payments` |
| `SUMUP_APP_ID` | no | app id of the affiliate key, default `com.ordrino.orderman` |
| `SUMUP_API_URL` | no | defaults to `https://api.sumup.com` |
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

To try the whole system on your computer without live data (Firebase emulators, stand-ins for A-Cube and an Epson printer, test logins), see [docs/LOCAL-TESTING.md](docs/LOCAL-TESTING.md). What it takes to connect other printers, card terminals and POS systems: [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md). Cheaper ways to issue fiscal receipts than A-Cube: [docs/RECEIPT-ALTERNATIVES.md](docs/RECEIPT-ALTERNATIVES.md).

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
| `POST /terminal_location` | – | `{ location_id }` (created once from the address) |
| `POST /connect/onboarding` | – | `{ url }` Stripe-hosted onboarding page (admin) |
| `GET /connect/status` | – | `{ connected, charges_enabled, details_submitted }` (admin) |
| `GET /connect/pos_link` | – | Stripe details and Tap to Pay serials for the AdE POS link (admin) |
| `POST /sumup/oauth/start` | – | `{ url }` SumUp login page, "Connect with SumUp" (admin) |
| `GET /sumup/oauth/callback` | `?code&state` | SumUp sends the manager's browser here; stores the tokens (public, signed state) |
| `POST /sumup/setup` | `{ api_key }` | `{ merchant_code, name, paired }` connect with an API key instead (admin) |
| `POST /sumup/pair` | `{ pairing_code }` | `{ paired, status, model }` pairs the Solo showing that code (admin) |
| `GET /sumup/status` | – | `{ configured, connected_by, oauth_available, merchant_code, paired, online, state }` (admin) |
| `POST /sumup/disconnect` | – | removes every SumUp secret (admin) |
| `POST /sumup/checkout` | `{ amount, operation_id }` | `{ status: "pending" }` shows the amount on the Solo |
| `GET /sumup/checkout/:id` | – | `{ status: "pending" \| "successful" \| "failed", amount, transaction_code }`, asked from SumUp |
| `POST /sumup/checkout/:id/cancel` | – | cancels while the Solo still waits for the card |
| `POST /sumup/webhook` | `?t=` | SumUp's notice; only a hint, the result is fetched from SumUp (public, signed link) |
| `GET /operations/:id` | – | what happened to a payment whose answer got lost |
| `GET /staff`, `POST /staff`, `DELETE /staff/:uid` | `{ name, email, password, role }` | staff of the caller's restaurant (admin) |
| `GET /public/receipt/:uuid` | – | the receipt PDF (public) |
| `GET /health` | – | `{ ok: true }` |

`items` are `[{ name, quantity, unit_price, menu_item_id }]`. The VAT code of each line is taken from `restaurants/{id}/menuItems/{menu_item_id}.vatRate`, so it cannot be changed from the phone. Tips are always printed with VAT nature `N2`.

Once a card capture succeeds the route always answers `200`: if the receipt fails afterwards, `hosted_invoice_url` is missing and `fiscal_error` says why. The card is charged at that point, so the app closes the items and tells staff to issue the receipt manually instead of charging again.

---

## Firestore data used by the backend

```
restaurants/{id}            name, address, postal_code, city, province, country, vat_number, recipient_code,
                            api_domain, default_vat_rate ("10"), tax_mode ("manual" | "stripe")
restaurant_secrets/{id}     stripe_account_id, stripe_location_id (Stripe Connect),
                            stripe_secret_key (legacy, encrypted), acube_email, acube_password (encrypted),
                            sumup_merchant_code, sumup_reader_id, and either sumup_refresh_token,
                            sumup_access_token (encrypted), sumup_access_expires_at ("Connect with SumUp")
                            or sumup_api_key (encrypted)
payment_operations/{id}     one-time payment codes (see src/services/operations.js); kind "sumup" adds
                            sumup_client_transaction_id, sumup_status, sumup_transaction_code
restaurants/{id}/menuItems  ..., vatRate ("4" | "5" | "10" | "22")
users/{uid}                 role, restaurantId, name
fiscal_receipts/{uuid}      restaurant_id, created_at   (written by the backend)
```

---

## Adding a new restaurant (client)

```bash
node scripts/onboard-restaurant.js --name "Trattoria da Anna" --manager-email anna@example.it   --manager-name Anna --address "Via Roma 1" --postal-code 39100 --city Bolzano --province BZ   --vat IT01234567890 [--acube-email x --acube-password y] --apply
```

It prints a link for the manager to choose a password. Step-by-step guide for you and the restaurant: [docs/NEW-RESTAURANT.md](docs/NEW-RESTAURANT.md).

The manager then signs in to the app and:
1. **Restaurant details -> Set up card payments**: Stripe's own page, about 10 minutes with ID and IBAN. Payments go straight to the restaurant's Stripe account (plus your optional `PLATFORM_FEE_BPS`).
2. **Set up tables**, **Menu** (with VAT per dish) and **Staff** (logins for waiters, kitchen and bar).

Shared by all restaurants: the app, this backend, the Firebase project and your Stripe platform account. Per restaurant: its own Stripe connected account and its own fiscal registration (A-Cube, under its own VAT number).

Restaurants that still use their own Stripe key keep working; they can switch by removing `stripe_secret_key` from `restaurant_secrets/{id}` and running the card payment setup in the app.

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
