# Atarashi Logistics – UI / UX / Functionality Audit (2026-11-17)

Audit only. No code was changed. Method: code read of customer app, driver app, API and build config; emulator run (`emulator-5554` only, physical phone `RZGL304MCMB` never touched) of the **Nov 8 release APK** (versionCode 1, targetSdk 36). That APK predates the uncommitted MSG91 OTP work in the working tree (`git status`: `auth.tsx`, `app.ts`, `msg91.ts` modified/new), so the login screen I saw is the old Supabase-SMS version.

Legend: **Run** = observed on emulator. **Code** = read in source, not run.

## 1. App map

| Part | Screens / routes | Backend it needs |
|---|---|---|
| Customer (`apps/customer`) | `/auth`, `/onboarding`, `/` (one 4.7k-line file: parcel home → vehicle select → booking sheet → finding driver → live tracking → delivered/rating; tabs Saved places, Wallet, Activity; modals for location picker, GSTIN, packers & movers, chat, POD, cancel) | Supabase auth; `POST /v1/auth/check-phone`, `GET /v1/user/onboarding-status`, `POST /v1/user/onboarding-complete`, `POST /v1/pricing/quote`, `POST /v1/bookings`; Google Maps/Places |
| Driver (`apps/driver`) | `/` only (2.6k lines: online toggle, simulated request, trip lifecycle, COD, earnings) | `apps/driver/src/lib/api.ts` has status/accept/transition/earnings calls; the screen mostly simulates |
| API (`apps/api`) | health, pricing, bookings, driver, wallet, user, msg91 routes | `MemoryStore` (in-process memory) plus partial Supabase |
| Admin | static mockup | none |

## 2. Findings

| Sev | Where | What is wrong | Evidence | Fix |
|---|---|---|---|---|
| **Blocker** | `apps/api/src/app.ts:62-71` | Hardcoded auth bypass: any request with `Authorization: Bearer test-token-customer`, `test-token-driver` or `test-jwt-<anything>` is treated as a logged-in user, in production too. | Code. Not tested against the live Render API. | Delete the branch, or gate on `NODE_ENV==='test'`; tests should inject a user. |
| **Blocker** | `apps/api/src/routes/wallet.ts:25-42` | `POST /v1/wallet/topup` credits any amount to the caller with no payment. `/verify` falls back to secret `'test_secret_key'` (line 85) and never credits; `/orders` falls back to key `rzp_test_atarashi`. Free money for any logged-in user (or anyone using the bypass above). | Code. | Remove direct top-up; credit only from a verified Razorpay webhook/verify; fail startup if `RAZORPAY_KEY_SECRET` is missing. |
| **Blocker** | `apps/api/src/routes/driver.ts:21-37, 68-` | Driver endpoints only check "any authenticated user". Driver identity comes from the client (`x-driver-id` header / body, default `'default-driver'`). A customer can accept and complete bookings or read any driver's earnings. | Code. | Require `role==='driver'` from the verified token; use `request.user.id`; ignore headers. |
| **Blocker** | `apps/api/src/routes/bookings.ts:46-59` | `GET /v1/bookings/:id` has no auth and no ownership check, and returns `pickup_otp` and `delivery_pin`. Anyone with an id can read the handover codes. Booking POST also never uses `request.user`; the client sends `customer_id: 'cust_blr_01'` (index.tsx:445). | Code. | Require auth, check `customer_id/driver_id === user.id`, hide codes from drivers/others. |
| **Blocker** | `apps/api/src/store/memory-store.ts` + `routes/*` | Bookings, wallet, profiles live in process memory. A Render restart/redeploy wipes them. Live health check took **12.4 s** (cold start). Supabase tables exist but bookings/wallet routes never use them. | Run (curl to `/health` = 200 in 12.39 s); code. | Persist bookings/wallet via Supabase with the service key; keep warm instance or show a "waking up" state. |
| **Blocker** | `android/app/build.gradle` release block | Release build is signed with `signingConfigs.debug` (public debug keystore). Play will reject it and anyone can re-sign it. versionCode 1. | Code (`signingConfig signingConfigs.debug`). | Create an upload keystore, kept outside git, wire env-based signing. |
| **High** | `apps/customer/src/app/index.tsx:441-465` + `lib/api.ts:96-114` | Booking failure is swallowed: on any error the client **invents a booking** (`AT-xxxxx`, random OTP/PIN) and proceeds to "finding driver" then "tracking". A user can pay/wait for a delivery that does not exist. | Code. Not run (cannot sign in). | Show error + retry; never fabricate a booking. |
| **High** | `index.tsx:324-328, 411-423`; driver `index.tsx:235-297, 720, 867, 1037-1046` | Dispatch and delivery are simulated on the client: auto "driver found" after 2.5 s, "Advance step" button, driver "Simulate Incoming Request", "Simulated parcel seal photo captured". No server truth, no polling or realtime. | Code. | Drive state from `GET /v1/bookings/:id` (poll with AppState pause, or Supabase Realtime); remove simulators from release. |
| **High** | `index.tsx:112-149, 1021-1027, 454`; `lib/api.ts:52-67`; `api/constants/pricing.ts` | Three different price sources. UI shows hardcoded fares (Bike ₹185.00) and "From ₹35"/"From ₹150"; server quote uses another table (bike base ₹35 + per km); api.ts has a third client fallback table. Server ignores the client's `fare_paise`, so the user can be shown ₹185 and charged differently. | Code. | Use only the server `/pricing/quote` fare (per vehicle); delete the client tables; show total from the booking response. |
| **High** | `index.tsx:205-206, 234-237, 250-275, 1119-1163, 1219-1310, 1437, 1650-1666, 1795, 1935-2157` | Invented data presented as real: receiver "Priya Patel" / phone, pickup contact "Rahul Verma", wallet **₹1,250.00** and "Wallet ₹500 (Promo)", fake trip history (#AT-84920, #AT-78190, "Google Pay Ref 981244091"), driver "Rahul Sharma" with phone `tel:9876543210`, "GST invoice downloaded ₹200 incl. 18% GST" alerts, hardcoded pickup/drop addresses in Bengaluru. | Code. | Replace with server/user data or `--`/empty states; remove or label all demo content; drop fake invoice claims. |
| **High** | `index.tsx:538, 1105, 1132, 1138, 1200` | Dead/fake controls: Notifications ("No unread alerts"), Add Place ("picker will open here"), Wallet Top-Up ("Simulated Razorpay"), Payment Methods, "Launch Live Tracking Cockpit" (a simulator trigger shown in Activity). | Code. | Remove or disable with "coming soon". |
| **High** | `apps/customer/app.json:17`, `apps/driver/app.json:17`, `location-picker-modal.tsx:117`, `NEW_Features.md` (lines 676, 960) | Google Maps API key `AIzaSyBR9…` is committed in app.json, a source fallback, and logged in the changelog, present in git history (23 commits). | `git grep` hit across commits. | Restrict the key in Google Cloud (Android package + SHA-1, API list), rotate it, move to build-time env, scrub NEW_Features.md. |
| **High** | `auth.tsx` (Run) | Keyboard hides the primary action. With the phone field focused, the "Get OTP" button is under the keyboard (Android `KeyboardAvoidingView behavior` is `undefined`, edge-to-edge on). In email sign-in, tapping Email puts the Password field and button under the keyboard. | Run: screenshots `a2.png`, `c1_kb_signin.png`, `d2_badcreds.png` in the session scratchpad. | `behavior="height"`/`padding` on Android, or `react-native-keyboard-controller`; scroll to focused field. |
| **High** | `auth.tsx` (Run) | Offline sign-in shows the raw exception: "fetch failed: java.net.UnknownHostException: Unable to resolve host "nbqliws…supabase.co"". Leaks the Supabase host and has no retry. | Run: `d1_offline.png`. | Map errors to friendly text ("No internet. Check your connection.") and add Retry. |
| **High** | `auth.tsx` (Run), "Operations / Email" tab | A public "Create Account" email/password sign-up is exposed in the customer app under an "Operations" label. Dev/ops path in release; email-confirm wording assumes confirmations on. | Run: `b1_email_tab.png`. | Hide behind `__DEV__` or a role-gated ops build. |
| **High** | `AuthContext.tsx:52-65`, `_layout.tsx` | If `/v1/user/onboarding-status` fails (cold start, offline) it silently falls back to a direct Supabase read, and with no profile returns null, which the route gate treats as "not onboarded" and sends the user to onboarding again. | Code. Not run. | Distinguish "failed to load" from "not onboarded"; show a retry screen. |
| **Medium** | `onboarding.tsx:39-40, 70` | Only Bengaluru and Mumbai offered; city defaults to 'Bengaluru'; "₹500 Welcome Bonus Credited" is shown client-side (line 589). The bonus is credited by the server in the same request, but the UI claim is hardcoded. | Code. | Drive city list and bonus from the server config; show the amount the server returns. |
| **Medium** | `api.ts`, `auth.tsx`, `AuthContext.tsx`, `onboarding.tsx` | `https://atarashi-logistics-api.onrender.com` is a hardcoded fallback in four places; `api.ts` calls (`createBooking`, `getBooking`) send **no Authorization header**, so with the 401 rule they would fail and trigger the fake-booking fallback above. | Code. | Single API client that attaches the Supabase token; no URL fallback in release. |
| **Medium** | `api/src/app.ts` | No CORS policy, rate limiting or helmet; `/v1/auth/check-phone` is a public phone-number enumeration oracle (returns registered + name). `supabase` client falls back to the *publishable* key if no secret key is set. | Code. | Rate-limit auth routes, return a generic response, require the service key. |
| **Medium** | `auth.tsx` (Run) | Footer "Protected by Hardware-Backed Android Keystore & 256-Bit Encrypted Storage" collides with the gesture bar (no bottom inset); the claim is marketing text. Placeholder `operations@atarashi.in` is an invented email. | Run: `b1_email_tab.png`. | Add safe-area padding; drop the claim; use neutral placeholders. |
| **Medium** | whole customer app | Customer index.tsx is 4,738 lines; packers-movers-modal 3,038; many unused imports/state (oxlint reports ~30 warnings). Driver app is a single 2,644-line file. Hard to test; the lifecycle logic is untested. | `npm run lint` output (warnings only); line counts. | Split into screens/hooks; remove dead code. |
| **Medium** | all new files | No file has the project header comment (File Purpose / Architecture Context / Key Exports / Dependencies). | Checked 6 files; 0 of 6 have it. | Add headers. |
| **Medium** | release config | No `eas.json`, no `expo-updates`, no `runtimeVersion`/channel: OTA not wired. R8 + shrink: `enableMinifyInReleaseBuilds=true` is set but `enableShrinkResourcesInReleaseBuilds` is not (defaults to false). Debug `bundle` shows no `mapping.txt` in outputs. | Code; `ls` of build outputs. | Add shrinkResources, archive mapping.txt, set up EAS Update. |
| **Low** | `driver` | Driver app: `driver/src/lib/api.ts` earnings call is unauthenticated and passes `driver_id` in the URL. Hardcoded COD cash ₹350 and "Limit ₹5,000" (lines 128, 1218). | Code. | Server-sourced. |
| **Low** | tooling | `npm run typecheck`, `npm test` (29 API + 10 domain tests) pass. Lint: warnings only, 0 errors. | Run. | n/a |

## 3. Prioritised fix order

1. Close the API: remove the `test-token`/`test-jwt` bypass, role-check driver routes, authorise `GET /bookings/:id`, remove or secure wallet top-up, fail startup without Razorpay/Supabase secrets.
2. Persist bookings, wallet and profiles in Supabase (memory store is not production-safe).
3. Stop faking: no fabricated bookings on error, no simulated dispatch, no invented names/wallet/history; server-sourced price only.
4. Rotate and restrict the Google Maps key; scrub it from git history and `NEW_Features.md`.
5. Real release signing (upload keystore), shrinkResources, mapping.txt, versionCode policy, EAS Update.
6. Keyboard safety, friendly error mapping with retry, hide the public Create Account path.
7. Remove dead controls, split the giant files, add file headers, add booking/auth tests.

## 4. Competitor comparison

The repo's own `NEW_Features.md` benchmarks Porter. Against Porter-style flows the app has the UI shell (multi-stop, packers & movers, slide-to-confirm, GSTIN) but none of the working back end: no real dispatch, live driver location, payments, invoices, cancellation fees, support or push notifications. Missing to be at parity: real-time tracking, Razorpay payments, GST invoices, driver KYC and payouts, notifications, ratings stored server-side.

## 5. Not verified (and why)

- Everything after login: onboarding, home, booking, tracking, wallet, history. Needs a real account or a real SMS OTP; I did not create accounts or trigger SMS to a real number. All findings for those screens are **Code** only.
- The tested APK is the Nov 8 build; the uncommitted MSG91 OTP login in the working tree was **not run** (needs MSG91 keys and a real SMS). I did not rebuild.
- Driver app: not installed or run on the emulator.
- Live Render API security: I only called `/health`. The auth-bypass, IDOR and top-up findings are from code and were not exercised against production.
- 16 KB page size: the emulator is a 16 KB image (`sdk_gphone16k`) and the app launched without a compatibility dialog, but I did not run `zipalign -P 16` or inspect `.so` alignment. targetSdk 36 confirmed via `dumpsys`.
- Permission-denied paths, location/camera, background polling and cold-start time: no location/camera permission code is wired in either app, so there is nothing to test; polling was not observed (code shows no `setInterval` polling in customer).
- Git-history secret scan covered only the Google Maps key pattern, not Supabase/MSG91/Razorpay keys.
- Screenshots live in the session scratchpad: `a2.png`, `b1_email_tab.png`, `c1_kb_signin.png`, `d1_offline.png`, `d2_badcreds.png` (under `C:\Users\tw_strat\AppData\Local\Temp\claude\0e91f98d8155b716\6e7278dd-b452-4d5c-8eaa-07b385c8c311\scratchpad\`).
