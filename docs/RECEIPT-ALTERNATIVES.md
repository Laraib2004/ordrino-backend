# Fiscal receipts: alternatives to A-Cube

**Question:** can Ordrino issue Italian fiscal receipts (documento commerciale) more cheaply than
through A-Cube, for example with open-source code from GitHub?

**Short answer:** not today. There is no free, production-ready open-source way to send receipts to
the Agenzia delle Entrate (AdE) that Ordrino could run for its restaurants. The realistic ways to
lower the cost are to negotiate with A-Cube, compare other providers, and offer the Epson printer
(no per-receipt fee) to restaurants that already have one.

Researched November 2026. Prices of A-Cube and the other providers are not published and were
**not** verified: ask them for quotes.

---

## 1. How a receipt can reach the AdE

Every sale must be stored and sent to the AdE. There are four ways:

| Way | Who does what | Used by Ordrino today |
|---|---|---|
| **Registratore telematico (RT)** | A certified fiscal printer in the restaurant prints the receipt and sends it itself | Yes: Epson printer mode |
| **Web procedure "Documento commerciale online"** | The restaurant issues the receipt on the AdE portal (Fatture e Corrispettivi), logged in with its own credentials | Indirectly: A-Cube works on the restaurant's behalf |
| **Software solution (SSW)**, new since 2025 | A software "Punto di Emissione" (PEM) issues receipts; a "Punto di Elaborazione" (PEL), run by a provider called the *erogatore*, stores and transmits them | No |
| **Server RT** | A certified server for many tills (large retail) | No, not suited to small restaurants |

The SSW route was introduced by AdE provvedimento **n. 111204 of 7 March 2025**, with technical
specifications that have since been updated several times (versions 1.0 to 1.4).

## 2. Options compared

| Option | Cost per receipt | Effort for Ordrino | Risk | Verdict |
|---|---|---|---|---|
| **A-Cube** (today) | Per receipt / per month, price on request | None, built | Low: A-Cube carries the compliance | Keep, negotiate the price |
| **Other API providers** (e.g. Effatta, Datacash) | Price on request | 3-5 days per provider (one more `issueReceipt` implementation) | Low | Get quotes, switch only for a clearly better price |
| **Epson RT printer** (built) | None | None, built | Low; restaurant buys the printer and pays its technician | Offer to restaurants that have or want a printer |
| **Become an SSW erogatore** (e.g. with *openade*) | Hosting only | Months: certified-quality software, secure storage, AdE accreditation, audits | High: Ordrino becomes legally responsible for every restaurant's receipts | Not now; reconsider at large scale |
| **Automate the AdE web portal** (e.g. *ScontrinoZero*) | None | Weeks | High: fragile, needs each restaurant's AdE password, licence forbids it | No |

## 3. The open-source projects found

### openade (github.com/nopos-it/openade)
- TypeScript library for the new SSW rules (PEM and PEL) and for electronic invoices (FatturaPA/SDI).
- MIT licence, so usable commercially.
- **Not ready:** the README says version 0.1.0, *"in sviluppo attivo, non ancora pronto per la
  produzione"*. It has 6 stars and 14 commits.
- Even when finished, using it means Ordrino runs the PEL and becomes the **erogatore**. Per the
  provvedimento, the PEL must store all receipts securely and give the AdE and the Guardia di
  Finanza remote access to every restaurant's data for the whole period in which taxes can be
  checked (several years), including restaurants that have left. Each restaurant must also
  register with the AdE portal through the erogatore.
- **Worth watching:** if it matures, it is the cheapest long-term route for a large Ordrino. That
  is a compliance project (lawyer, tax adviser, security audits), not just code.

### ScontrinoZero (github.com/dstmrk/scontrinozero)
- A full receipt app that automates the AdE web procedure "Documento Commerciale Online"
  with direct HTTP calls to the portal, logged in with the merchant's **Fisconline or CIE** credentials.
- **Licence:** "O'Saasy" - free to self-host, but *"vietato usare il software per offrire un servizio
  hosted concorrente"*: Ordrino may not offer it to its restaurants as a hosted service.
- **Fragile by design:** the AdE portal has no official API for this; any change on the portal breaks
  it. Ordrino would have to store every restaurant's AdE login, which is far more sensitive than the
  A-Cube login it stores today.
- **Verdict:** not usable for Ordrino.

### Older projects (Forum Italia, 2020)
- `claudiopizzillo/DocumentoCommerciale` (.NET) and similar: same approach as ScontrinoZero
  (driving the AdE portal), older, and they predate the 2025 rules.

## 4. What to do

1. **Ask A-Cube for a volume price** (info@acubeapi.com): price per receipt and per restaurant per month,
   at 10, 50 and 200 restaurants. Ask also:
   - what happens during an AdE outage and whether they retry on their side;
   - whether repeating a request with the same `transaction_id` can create a second receipt.
2. **Get quotes from 1-2 other providers** with a REST API and a sandbox (e.g. Effatta, Datacash).
   Compare price, uptime promises, and whether voids (storno) and returns (reso) are supported.
3. **Offer the Epson printer mode** to restaurants that already own an RT or need a printed receipt
   anyway: no per-receipt fee for them or for Ordrino. Test it on a real printer first
   (see `INTEGRATIONS.md`).
4. **Revisit the SSW route** once Ordrino has enough restaurants that per-receipt fees outweigh the
   cost of becoming an erogatore, and check then whether openade (or another library) is production-ready.

## 5. What switching providers would take in the code

The receipt service is already one module, `src/services/acube.js`, with four functions:
`issueReceipt`, `voidReceipt`, `receiptPdfStream` and `ownerOf`. A second provider is one new module
with the same functions, plus a per-restaurant setting that picks it, the same way `receipt_mode`
picks A-Cube or the Epson printer. The guarantees built around it stay as they are:
- a payment issues its receipt at most once (`services/operations.js`);
- a provider that does not answer is recorded as "unknown" and never retried automatically.

## Sources

- AdE provvedimento n. 111204/2025 (software solutions for corrispettivi):
  https://www.agenziaentrate.gov.it/portale/documents/20143/8792480/ProvvSSW-111204-2025.pdf
- AdE technical specifications, version 1.4:
  https://www.agenziaentrate.gov.it/portale/documents/20143/10279380/SpecificheTecniche_v.1.4.pdf
- openade: https://github.com/nopos-it/openade
- ScontrinoZero: https://github.com/dstmrk/scontrinozero
- A-Cube receipt API: https://acubeapi.com/prodotti/api-scontrino-elettronico-smart
- Forum Italia thread on receipt APIs:
  https://forum.italia.it/t/api-per-emettere-lo-scontrino-elettronico-dal-gestionale/11881
- Effatta: https://effatta.it/scontrino-elettronico/ ; Datacash: https://datacash.it/api-developer/
