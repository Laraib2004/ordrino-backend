# Integrating with what restaurants already have

Idea: Ordrino does **ordering, kitchen/bar screens and the bill**. For receipts and card payments
it plugs into the hardware and contracts the restaurant already has, instead of replacing them.

| Area | Done today | Next step | What we need | Rough effort |
|---|---|---|---|---|
| Fiscal printer | Epson RT (network) | Custom, RCH, Olivetti, Ditron | Protocol docs + 1 test printer per brand | 3-5 days per brand |
| Kitchen printer (non-fiscal) | - | ESC/POS over the network | Any ESC/POS printer (Epson TM, Star, Bixolon) | 1-2 days |
| Card payments | Stripe Tap to Pay; own terminal with manual amount | Amount sent to the terminal automatically | Acquirer enables it + protocol docs + test terminal | 1-2 weeks per protocol |
| Existing POS (e.g. Orderman) | Replace the handhelds, keep printer and terminal | Send orders into their POS | The POS vendor's interface + partner agreement | Unknown until we see the interface |

---

## 1. Fiscal printers (registratore telematico)

**How it works in Ordrino:** the phone sends the sale over the restaurant's Wi-Fi to the printer;
the printer prints the receipt and transmits it to the Agenzia delle Entrate. No A-Cube, no internet needed
(only the Wi-Fi). See `EpsonFiscalPrinter.java`.

**Brands common in Italy:**

| Brand | Example models | Network protocol | Status |
|---|---|---|---|
| Epson | FP-81 II RT, FP-90III RT | Fiscal ePOS-Print XML over HTTP | Built, checked against Epson's developer guides, tested with a simulator - **test on a real printer first** |
| Custom | KUBE II RT, Q3X RT | Custom's own XML/LAN protocol | Needs Custom's protocol documentation |
| RCH | Print!F RT | RCH proprietary protocol over TCP | Needs RCH documentation |
| Olivetti | Nettuna, Form 200 RT | Olivetti protocol | Needs Olivetti documentation |
| Ditron | Zip RT | Ditron protocol | Needs Ditron documentation |

**Per brand we need:**
1. The protocol documentation (from the manufacturer or the dealer; usually free for developers on request).
2. One printer to test with (borrow from a dealer or a pilot restaurant; never test on a printer
   that is in fiscal use without the dealer, because test receipts are real fiscal receipts).
3. 3-5 days: receipt, cash/card payment, tips department, error codes, storno (void), daily closing.

**Code structure:** `EpsonFiscalPrinter` becomes one implementation of a `FiscalPrinter`
interface (`printReceipt`, `checkStatus`, `voidReceipt`). The restaurant setting `receipt_mode`
then names the brand (`epson`, `custom`, `rch`, ...). Adding a brand = one new class.

**Checked against Epson's developer guides** (November 2026): "ePOS Fiscal Print Solution Development
Guide" Rev. U and "EpsonFpMate Development Guide" Rev. 29, downloadable at scontrinosmart.it under
FP-81 II > Documents. They are marked confidential: use them as reference, never copy them into this repo.
- Matches: address `/cgi-bin/fpmate.cgi?devid=local_printer&timeout=...`, SOAP envelope, receipt
  structure (`beginFiscalReceipt`, `printRecItem`, `printRecTotal`, `endFiscalReceipt`), attribute
  names, decimal comma, card payment (`paymentType` 2, `index` 1), `queryPrinterStatus statusType="1"`,
  and the `<response success code status>` answer. Sales send only the department and the price with
  VAT; the printer calculates the VAT from the department, as the app does.
- Fixed: cash payment used `index="0"` (valid cash indexes are 1-5); the printer error code is
  `PRINTER ERROR` with a space; `EPTR_REC_EMPTY` also means cover open or printer offline;
  `LAN_TIME_OUT` handled like `FP_NO_ANSWER` (the receipt may be half processed, so the app asks staff).
- Possible later: the success answer carries `fiscalReceiptNumber`, `zRepNumber` and `serialNumber`,
  which could be saved in the receipt history. The guides also list `beginTraining` / `endTraining`;
  how training mode behaves on RT models must be checked with the dealer before relying on it.
- For the tax adviser: which VAT nature (N1-N6) the tips department must have.

**Still missing for Epson:** storno (void) from the app (today: on the printer itself), reading the
receipt number back from the printer into the receipt history.

## 2. Kitchen printers (non-fiscal)

Many kitchens prefer paper tickets over a screen. Almost all receipt printers (Epson TM-T20/T88,
Star, Bixolon) speak **ESC/POS** on network port 9100 - one standard for all brands.
Effort: 1-2 days. Each station (kitchen / bar / pizzeria) gets an optional printer address; sending
an order prints that station's ticket (with notes in bold).

## 3. Card terminals

| Option | How | Status |
|---|---|---|
| Stripe Tap to Pay | The phone is the reader | Built |
| Own terminal, manual | Waiter types the amount on the Nexi/bank/Flatpay terminal, taps "approved" | Built, works with every terminal; the phone needs no NFC |
| SumUp Solo | The amount goes to the terminal through SumUp's Cloud API; SumUp reports the result | Built and tested with Virtual Solo (Dec 2026), see below |
| Other terminals, automatic | The app sends the amount to the terminal over the network | Not built, see below |

**SumUp Solo (card_mode `sumup`):** the manager connects the restaurant's SumUp account and pairs
the Solo with the code it shows; waiters just tap Card. The bill closes only when SumUp itself
reports the payment as successful. Two ways to connect:
- **"Connect with SumUp" (OAuth, preferred):** built, but SumUp must first enable the scopes
  `readers.read`, `readers.write` and `payments` for Ordrino's OAuth app (they currently answer
  `invalid_scope`; requested from SumUp developer support, Dec 2026). Scopes are set with
  `SUMUP_OAUTH_SCOPES`, no code change needed.
- **API key:** the manager pastes a key from their SumUp developer settings. Works today.

**Automatic amount, the options:**
- **Italian ECR protocol** ("Protocollo 17"): the way Italian tills talk to bank terminals
  (many Ingenico / Verifone / PAX terminals from Nexi and banks). The restaurant asks its acquirer
  (e.g. Nexi) to enable "integrazione cassa" on the terminal; we need the protocol specification
  (usually given by the acquirer or terminal maker on request) and a test terminal. 1-2 weeks.
- **Nexi SmartPOS (Android terminals):** Ordrino could run on the terminal itself and call the
  Nexi payment app through Nexi's developer SDK. Needs Nexi's developer program.
- **Flatpay:** no public developer documentation found; asked Flatpay whether they offer an API
  or ECR integration (Dec 2026).
- **Nexi:** the XPay sandbox is for online payments only, not terminals. Asked Nexi for the
  SmartPOS SDK or the Protocollo 17 specification and a test terminal (Dec 2026).
- **Satispay:** public API; integrate only if pilots use it.

Do one of these only when a pilot restaurant actually uses it, so it can be tested for real.

## 4. Existing POS systems (e.g. Orderman)

Orderman sells handhelds plus server/POS software through local dealers. It is a **closed system**:
there is no public API we can connect to. Three ways to work with such restaurants:

1. **Replace the handhelds, keep the rest** (works today): Ordrino takes orders and shows them in
   the kitchen; receipts on their existing fiscal printer (Epson today), payments on their existing
   terminal. No cooperation from Orderman needed. Main selling point: cheaper and no special hardware.
2. **Ordrino as extra input, their POS stays the master:** Ordrino sends orders into their POS,
   which keeps doing bills, receipts and payments. Needs the POS vendor's order-import interface and
   usually a partner agreement (often paid). In this mode Ordrino must **not** issue receipts itself
   (otherwise the sale is fiscalized twice): we would add a receipt mode "the POS issues receipts".
3. **Import only:** take their menu and tables from an export file (CSV) to save setup time.
   Usually possible without any partnership.

**Before building anything for Orderman:** ask a pilot restaurant's Orderman dealer
- which POS software runs their system and which version,
- whether it has an interface for external orders (and its documentation),
- what partner access costs.
Effort can only be estimated after seeing that interface.

---

## 5. Order of work suggested

1. Test Epson on a real printer at a pilot restaurant (half a day on site).
2. Kitchen printers (ESC/POS) - cheap and asked for often.
3. The fiscal printer brand the pilots actually own.
4. Automatic card terminal amount, for the acquirer the pilots actually use (SumUp done).
5. POS integrations only with a concrete restaurant and vendor interface in hand.
