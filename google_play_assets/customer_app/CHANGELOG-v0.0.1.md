# Atarashi customer app: v0.0.1 (build 1)

Package `com.atarashi.customer` · released 2 December 2026 · first Play Store build

Play Console "What's new" text is in [`metadata/release_notes_v0.0.1.txt`](metadata/release_notes_v0.0.1.txt).

## What's in the app

### Sign-in and account
- Sign-in is required before using the app; guests can't reach the home screen.
- Phone sign-in with a one-time password, sent and verified through MSG91 and confirmed by the Atarashi server.
- Email and password sign-in ("Operations / Email" tab).
- The server checks whether a phone number is already registered, so returning users skip set-up.
- The session is stored in the phone's encrypted keystore and refreshes when the app returns to the foreground.

### First-time set-up
- A multi-step onboarding flow captures name, email, address and PIN code.
- Optional business details (company name and GSTIN) for GST invoices.

### Booking a parcel
- A home screen with a map and three steps: where from, where to, then vehicle.
- Address search with Google Places suggestions.
- Doorstep pin-pointing on a satellite or street map, with zoom controls.
- Four vehicle types: bike, auto, car and pickup.
- A fare quote from the Atarashi server for each trip, shown in rupees before you confirm.
- Slide-to-confirm booking and a packers and movers request form.

### Wallet
- Shows the wallet balance from the Atarashi server.
- The top-up button shows "coming soon".

### Look and feel
- A monochrome light theme with white cards and a floating bottom navigation bar.
- New in this build: the Atarashi app icon (including Android adaptive and themed icons) and splash screen, replacing the Expo placeholders.

## Release changes in this build
- Version set to 0.0.1, versionCode 1.
- Signed with a new Play upload key (alias `atarashi-logistics-upload`, SHA-256 `50:5C:57:03:C4:4B:47:FE:C6:C6:55:78:C6:F0:69:56:FE:69:BE:B0:E1:F8:5B:FD:06:DB:99:F2:72:DC:7F:BE`).
- Targets Android 16 (API 36). Minimum and compile SDK come from Expo SDK 58.
- Built for arm64-v8a, armeabi-v7a, x86 and x86_64, and 16 KB page-size aligned.
- Permissions trimmed to internet, network state, vibrate and biometric. Overlay and legacy storage permissions are removed.
- Privacy policy and account deletion pages are live:
  - https://atarashi-logistics-api.onrender.com/privacy-policy
  - https://atarashi-logistics-api.onrender.com/account-deletion
- The store listing was rewritten to match what this build does, with a new 512 px icon and 1024×500 feature graphic.

## Known limitations
This build suits internal or closed testing, not a public production launch.
- **Bookings are not dispatched to real drivers.** The driver app isn't connected yet. If the booking request to the server fails, the app falls back to a simulated trip.
- **Wallet top-up is not available** until the Razorpay checkout ships in a native build.
- **No in-app account deletion and no in-app privacy policy link yet.** Play requires both before a production release; deletion currently works by email request.
- The policy wording is a draft and still needs business review.

## Artifacts
These files are local only and gitignored, in `releases/customer/`:
- `AtarashiCustomer-v0.0.1-build1.aab`: upload this to Play Console (75.7 MB).
- `AtarashiCustomer-v0.0.1-build1.apk`: for installing directly on a test device.
- `atarashi-logistics-upload.keystore`: back this up. Every future update must be signed with it.
