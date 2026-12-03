# Firebase setup (Phase 2)

AquaSense uses **two Firebase projects**, so testing never touches real customers' tanks:

| | Development | Production |
|---|---|---|
| Firebase project | **AquaSense** (`aquasense-25a7c`) — set up 2026-11-30 | **AquaSense Production** (`aquasense-prod`) — created 2026-12-01 |
| App ID (Android package / iOS bundle) | `com.quantumclk.aquasense.dev` | `com.quantumclk.aquasense` |
| Config files go in | `firebase/dev/` | `firebase/prod/` |
| Used by | `development` and `test` build profiles; `npm run dev` | `production` (store) builds; the already-created `preview` APK is a production-backed internal build |

**Done for the dev project (2026-11-30, via the Firebase CLI):** Realtime Database in Singapore
(`https://aquasense-25a7c-default-rtdb.asia-southeast1.firebasedatabase.app`), rules published
(`npx firebase-tools deploy --only database`), Android + iOS apps registered. The single-app test
registrations (`com.quantumclk.aquasense`) and config files are retained in `firebase/dev-single/`
for reference. Dev builds now use the `.dev` registrations/config files in `firebase/dev/`, which
allow Google sign-in without conflicting with the Production app's signing certificate.
Still manual in the console: Google sign-in provider, Android fingerprints, Apple provider (needs Apple Developer).

**Plan: Spark (free).** Login is Google / Apple / email, which needs no Blaze. Claiming a tank needs no server
either (the database rules check the claim code, section 8). Later server work (alerts, controller logins) will run
on our own VPS with the Firebase Admin SDK instead of Cloud Functions.
Move to Blaze only when the 100-connections limit gets close (roughly 60+ installed tanks).

`app.config.ts` selects the Firebase project and app ID from `APP_ENV`: Dev builds install as
**AquaSense Dev** (`com.quantumclk.aquasense.dev`), while Production builds use **AquaSense**
(`com.quantumclk.aquasense`). Android treats these as separate apps, so remove the Dev app and
install the Production app at release; data does not migrate between Firebase projects. The
`firebase/` folder is in `.gitignore`.

Mock mode (`EXPO_PUBLIC_USE_MOCK=true` in `.env`) needs none of this and still runs in Expo Go (`npm run phone`).

---

## 1. Create the projects

Do this twice, once for **aquasense-dev** and once for **aquasense-prod**.

1. Go to <https://console.firebase.google.com>, choose **Add project**, enter the name, and turn Google Analytics off. You can turn it on later.
2. Stay on the free **Spark** plan for now (see the plan note above). When you do upgrade to Blaze, set a
   budget alert, for example ₹500/month, under Google Cloud → Billing → Budgets.

## 2. Realtime Database

1. Go to **Build → Realtime Database → Create database**, choose location **Singapore (asia-southeast1)**, and start in **locked mode**.
2. On the **Rules** tab, paste the whole contents of `database.rules.json` from this folder and click **Publish**.

## 3. Sign-in methods

1. Go to **Build → Authentication → Get started → Sign-in method**.
2. Enable **Google** (pick the support email) and **Email/Password**.
3. After enabling Google, download the config files again (step 4). They then contain the Google
   "web client" ID that `app.config.ts` passes to the app; without it Google sign-in shows an error.
4. **Apple** (for iPhone, App Store guideline 4.8): enable it once you have the Apple Developer account.
   Sign in with Apple must also be turned on for the bundle ID in Apple Developer → Identifiers.
5. **Reviewer account:** in **Users → Add user**, create an email + password account (e.g.
   `review@quantumclk.com`) and give it to the Apple and Google reviewers. Phone sign-in is not used.

## 4. Add the apps and download the config files

In **Project settings (gear) → General → Your apps**:

| Project | Add Android app → package name | Add iOS app → bundle ID |
|---|---|---|
| aquasense-dev | `com.quantumclk.aquasense.dev` | `com.quantumclk.aquasense.dev` |
| aquasense-prod | `com.quantumclk.aquasense` | `com.quantumclk.aquasense` |

Download the two files from each project and put them here, keeping the names exactly:

```
AquaSense/
  firebase/
    dev/
      google-services.json
      GoogleService-Info.plist
    prod/
      google-services.json
      GoogleService-Info.plist
```

## 5. Android fingerprints (Google sign-in will not work without them)

1. Make the first build, as in step 7. Then run `npx eas-cli credentials`, choose **Android** and your build profile, and copy **SHA-1** and **SHA-256**.
2. In Firebase, go to **Project settings → Your apps → (Android app) → Add fingerprint**. Add both.
3. **Production only:** after uploading to Google Play, also add the SHA-1 and SHA-256 from
   **Play Console → Setup → App integrity → App signing key certificate**.

Without them, Google sign-in fails with `DEVELOPER_ERROR` (code 10, shown in the Metro log in dev builds).

## 6. iPhone

You need an Apple Developer account ($99/year).

1. Turn on **Sign in with Apple** for the bundle ID, then enable the **Apple** provider in Firebase (step 3).
2. For push alerts later: Apple Developer → Keys → create an **APNs key**, then upload it in Firebase →
   Project settings → Cloud Messaging.
3. Rebuild after downloading a new `GoogleService-Info.plist` (the Google sign-in plugin reads its URL scheme).

## 7. Build and run the development app

```bash
npx eas-cli login                                          # your Expo account
npx eas-cli build --profile development --platform android # gives an APK link / QR code
```

1. Install that APK on your phone. Rebuild only when native packages or `app.json` change.
2. Set `EXPO_PUBLIC_USE_MOCK=false` in `.env`.
3. Run `npm run dev` and open the project from the AquaSense Dev app.

To go back to the simulator, set `EXPO_PUBLIC_USE_MOCK=true` and use `npm run phone` with Expo Go.

## 8. Register a controller so it can be added in the app

"Add tank" works without any server: the database rules check the claim code.

1. Register each controller once (factory step), signed in to the Firebase CLI:
   ```bash
   node tools/register-device.mjs AQS-0A1B2C          # prints a new 8-character claim code
   node tools/register-device.mjs AQS-0A1B2C Abc12345 # or use a code you already printed
   ```
   It writes the secret `claimCodes/AQS-0A1B2C` (no app user can read it) and
   `devices/AQS-0A1B2C/public = { exists: true, claimed: false }`. Use `--project <id>` for the production project.
2. Print the **Device ID + claim code** on the controller label and in its QR code
   (`{"deviceId":"AQS-0A1B2C","claim":"Abc12345"}`).
3. In the app: **Add tank** → scan the QR code or type both → the tank appears in the account.
   - Wrong code → "Invalid code". Unregistered ID → "not found". Owned by someone else → "Already registered".
4. **Remove tank** (or Delete account) frees it: the next customer can add it with the same code.
   Settings stay with the tank; schedules and history are cleared.

Rules changes are tested on the local emulator (firebase-tools 13 runs on Java 11; newer versions need Java 21):
```bash
npx --yes firebase-tools@13.29.1 emulators:exec --only database --project demo-aquasense \
  "node --test rules-tests/claim.rules.test.mjs"
npx --yes firebase-tools deploy --only database          # then publish them
```

The live tank only updates once the controller firmware has Wi-Fi + Firebase (next firmware stage). Until then the
tank shows "Device offline" after a few minutes, and pump commands time out.

### Demo data without a controller
`tools/demo-device.json` is a full tank with history. Replace `PASTE_YOUR_UID_HERE` with your UID
(**Authentication → Users**), import it under `devices/` and add `users/<UID>/devices/AQS-00D3E0 = true`
(or ask Claude to do it with the CLI).

## 9. Before the store release

- Use **aquasense-prod** files, and build with `--profile production`.
- Keep the Blaze budget alert on.
- Put the reviewer email account from step 3 in the store submission notes.
- **Delete account** is in More (Apple guideline 5.1.1(v)). It frees the user's tanks so they can be claimed again.
- Register every production controller with `node tools/register-device.mjs <ID> --project <prod project>`.
  It also creates the controller's Firebase login (`device_<ID>`) and prints the `provision` line for its Serial
  console (firmware/README.md, "Phone setup").

## 10. App updates after installing the update-enabled APK

Install the internal `test` APK once to enable Expo Update for the test app. The app checks
on launch, downloads a compatible update in the background, and uses it on the next launch. The
installed app can still open offline. The `test` channel serves the AquaSense test APK; the
`production` channel serves Play Store builds. The older `preview` APK was built against production
Firebase and is not the test target.

Publish an Android test update from a workspace with the same `firebase/dev/google-services.json`
as the test build:

```sh
npx eas-cli@latest update \
  --channel test --environment development --platform android --message "Describe the app change"
```

The `test` build uses `APP_ENV=development` and `EXPO_PUBLIC_USE_MOCK=false`; the `production` build
uses `APP_ENV=production` and `EXPO_PUBLIC_USE_MOCK=false`. Keep the Firebase config aligned with
the target build. For compatible Play Store builds, use `--channel production --environment production`.
The fingerprint policy prevents updates from loading on a different native runtime. Native changes
require a new APK or Play Store build. Controller firmware is updated separately.

## 11. Controller logins (firmware 1.3.0)

Each controller signs in to Firebase Auth as its own account, uid `device_<ID>`, and the database rules let
that account write only its own tank's `state`, `events`, `config`, command answers and `info/fw`. The
account is created by `tools/register-device.mjs` (with `--login-only` for a tank that is already
registered or claimed), using your Firebase CLI login: no service-account key, works on Spark.

The firmware has the Dev and Production database addresses built in (`firmware/controller/cloud_config.h`,
not in git) and the `provision ... dev|prod ...` line picks one. A controller provisioned for Dev only
appears in **AquaSense Dev**; one for Production only in the store app. Deploy `database.rules.json` to
Production before its first controller goes live.
