# Testing Ordrino locally (no live data)

Everything runs on your computer: Firebase emulators, the backend, stand-ins for A-Cube and an
Epson printer, and the app in the Android emulator. Nothing touches the live Firebase, Stripe or A-Cube.

## Test logins

These accounts exist **only in the local Firebase emulator** (created by `scripts/local/seed.js`
every time). They do not exist in the live Firebase and cannot sign in to the real app.

| Role | Email | Password |
|---|---|---|
| Manager | `admin@test.local` | `test1234` |
| Waiter | `waiter@test.local` | `test1234` |
| Kitchen | `kitchen@test.local` | `test1234` |
| Pizzeria | `pizza@test.local` | `test1234` |

Test restaurant: **Trattoria Prova** (`local-test-restaurant`) with Table 1, Table 2 and three dishes
(pasta - kitchen, pizza - pizzeria, beer - bar).

## Start everything (from the backend folder, one terminal each)

```bash
# 1. Firebase emulators (Firestore + Auth, with the real security rules)
firebase emulators:start --project orderman-a6fda --config firebase/firebase.json --only firestore,auth

# 2. Test data and logins
FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 node scripts/local/seed.js

# 3. Stand-ins: A-Cube on port 4010, Epson printer on port 80
node scripts/local/mock-acube.js
node scripts/local/mock-epson.js

# 4. Backend against the emulators
FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 GCLOUD_PROJECT=orderman-a6fda \
FIREBASE_SERVICE_ACCOUNT_FILE=<path to the service-account key> \
ACUBE_API_URL=http://127.0.0.1:4010 ACUBE_LOGIN_URL=http://127.0.0.1:4010/login \
PUBLIC_BASE_URL=http://10.0.2.2:3000 PORT=3000 node server.js
```

5. App: build and install the emulator version from the Android project:
   `./gradlew installDebug -PuseFirebaseEmulator=true`, then sign in with a login above.

## Useful settings in the app (as manager, "Restaurant details")

- **Epson printer:** choose "Our Epson fiscal printer", address `10.0.2.2` (this computer, seen from
  the Android emulator). Printed receipts are written to `scripts/local/epson.log`.
- **A-Cube:** choose "Digital receipt"; receipts go to the stand-in and are logged in
  `scripts/local/receipts.log`.
- **Card on own terminal:** choose "Our own card terminal" - no Stripe needed.

## Testing without internet

```bash
adb shell svc wifi disable && adb shell svc data disable   # internet off
adb shell svc wifi enable  && adb shell svc data enable    # back on
```
The title bar turns orange; orders sent meanwhile show "Waiting for internet" and arrive when it is back.
