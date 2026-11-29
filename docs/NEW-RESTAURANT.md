# Adding a new restaurant to Ordrino

Everything is shared: one app, one backend, one Firebase project, one Stripe platform account.
A new restaurant only needs its own data, logins, Stripe account and fiscal registration.

Time needed: about 15 minutes for you, about 30 minutes for the restaurant.

---

## 1. Before you start: collect from the restaurant

| What | Example |
|---|---|
| Restaurant name | Trattoria da Anna |
| Street and number | Via Roma 1 |
| Postcode (CAP), city, province | 39100, Bolzano, BZ |
| VAT number (Partita IVA) | IT01234567890 |
| Manager's name and email | Anna, anna@trattoria.it |
| Usual VAT rate (almost always 10%) | 10 |

---

## 2. What YOU do

### a) Fiscal receipts (A-Cube)
Register the restaurant in your A-Cube account under **its own** VAT number, and let the
restaurant give A-Cube the authorisation for the Agenzia delle Entrate (A-Cube explains the steps).
You end up with an A-Cube email and password for this restaurant.

### b) Create the restaurant and the manager
In the backend folder, on your computer:

```bash
node scripts/onboard-restaurant.js \
  --name "Trattoria da Anna" \
  --manager-email anna@trattoria.it --manager-name Anna \
  --address "Via Roma 1" --postal-code 39100 --city Bolzano --province BZ \
  --vat IT01234567890 \
  --acube-email anna@acube-login.it --acube-password "their-acube-password"
```

1. Run it **without** `--apply` first: it only shows what it would create. Check the details.
2. Run it again **with** `--apply` at the end.
3. It prints a **link**. Send that link to the manager (WhatsApp or email): with it the manager
   chooses their own password. The link expires, so send it right away.

No A-Cube login yet? Leave out `--acube-email` / `--acube-password` and add them later.

### c) Give them the app
Send the manager the newest APK from GitHub (Releases page of the `orderman` repo).
After the first install, updates arrive by themselves.

**That's all for you.**

---

## 3. What the RESTAURANT does (the manager, in the app)

Sign in with the email and the password chosen via the link. Then, from the home screen:

1. **Restaurant details**
   - Check name, address, postcode, VAT number. Tap **Save**.
   - Tap **Set up card payments**. Stripe opens in the browser: fill in the business
     details, ID and IBAN (about 10 minutes). Come back to the app: it shows **Ready**.
     Card payments go straight to the restaurant's own bank account.
2. **Set up tables** - tap **Add table** for each table (number and seats).
3. **Menu** - tap **Add dish or drink** for everything they sell:
   name, price, **VAT** (normally 10%) and **Prepared by** (Kitchen / Bar / Pizzeria).
4. **Staff** - tap **Add staff member** for each person: name, email, a first password and
   what they do (Waiter / Kitchen / Bar / Pizzeria). Give each person their email and password.
5. **Phones for the staff** - install the app on every phone, each person signs in with their own login:
   - waiters: "Tables and orders"
   - kitchen / bar / pizzeria: they see only their own orders.

Done. The restaurant can take orders and payments.

---

## 4. Daily use (for the staff)

- **Waiter:** Tables and orders -> tap a table -> + on dishes -> "Add a note" for allergies ->
  **Send order** -> later **Bill and payment** -> Select everything -> **Cash** or **Card** ->
  show the QR code to the guest.
- **Kitchen / bar / pizzeria:** new orders appear by themselves. Tap the big button:
  Start preparing -> It is ready -> It has been served.
- **Manager:** can do everything above plus menu, tables, staff and restaurant details.

---

## 5. Common questions

| Problem | What to do |
|---|---|
| Manager lost the password link | Firebase Console -> Authentication -> find their email -> menu (three dots) -> **Reset password**. Firebase emails them a new link. |
| A waiter forgot their password | Manager: Staff -> Remove -> Add again with a new password. |
| Someone leaves the restaurant | Manager: Staff -> Remove. Their login stops working immediately. |
| "Card payments: Checking..." for a long time | The server was asleep. Wait a minute, tap **Try again**. |
| Card payment refunded | Storno in the app cancels the fiscal receipt only. Refund the money in the restaurant's own Stripe dashboard. |
| A dish should go to another station | Menu -> tap the dish -> change "Prepared by". |
