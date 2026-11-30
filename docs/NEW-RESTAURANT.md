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

6. **Link the card devices to the receipts (required by law since 2026)** - within the deadline
   (between the 6th and the last working day of the second month after the first card payment),
   the restaurant owner, or their accountant, does this in the Agenzia delle Entrate portal:
   - Open **Fatture e Corrispettivi** (sign in with SPID, CIE or CNS) -> **Corrispettivi** ->
     **Gestione collegamenti**.
   - In Ordrino: **Restaurant details -> POS link (Agenzia delle Entrate)** shows everything to type in:
     acquirer (*Stripe Technology Europe, Limited*; if missing: *Estero*, tax code 97979220155),
     the *numero di convenzionamento* (the Stripe account ID) and the serial number of **each phone**
     that took card payments. **Copy** puts it all on the clipboard.
   - Link each phone (and any own card terminal, e.g. Nexi: its data comes from the provider) to:
     - the Epson printer's serial number (*matricola*), if the restaurant prints receipts on Epson, or
     - the online receipt procedure, if it uses digital receipts (A-Cube). Ask A-Cube what exactly
       to select in this case.
   - **New phone, reset phone or Ordrino reinstalled = new serial number**: link it as well.
     Check the list in Ordrino every month.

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
| Card payments but the POS link is missing | Fines up to 4,000 euro for unlinked devices, 100 euro per day with wrong electronic payment data. Do step 6 now; it only takes a few minutes per device. |
| A waiter took the card on the own terminal but tapped **Cash** | The receipt says cash while the bank reports a card payment. Cancel the receipt (storno) and pay again with **Card**. |
