---
name: honest-neomorphic-mobile-ui
description: UI/UX principles distilled from the Atarashi EcoCharge 1.1.x overhaul (React Native / Expo). Use when building or auditing a mobile app screen for honesty of data, empty/error/loading states, keyboard safety, neomorphic light styling, receipts, and release hygiene.
---

# Honest Neomorphic Mobile UI

Principles applied to Atarashi EcoCharge (Expo SDK 52, RN 0.76, TypeScript strict, Zustand, Expo Router). Apply them to any new app; adapt names to the domain.

## 1. Never show invented data
- Every number, name, plate, address, phone, GSTIN, society name, rating on screen must come from the server, the device, or the user. If unknown: show `--` or hide the element.
- No placeholder fallbacks like `'Electric Vehicle'`, `'N/A'` plates, fake meter readings, fake notifications, hardcoded phone numbers or contact emails you have not verified.
- The client must not simulate server truth (energy, cost, battery %). Show telemetry as reported; default 0/`--` when unreported.
- Operator/legal identity lives in one config file (`src/config/operator.ts`), EMPTY until the owner fills it; empty fields are omitted from output.
- Do not print compliance or certification claims ("CEA compliant", "Certified", "Tax Invoice") you cannot back. No GSTIN => title the document "Payment Receipt".

## 2. Money and receipts
- Amounts on receipt/PDF are the server's figures (what was actually debited), never recomputed on the client.
- One shared pricing function on the backend; client displays its output. Escape all interpolated values in HTML/PDF templates.
- Disable unfinished money flows (e.g. wallet top-up) with a clear "coming soon" rather than a fake success.

## 3. State handling on every screen
- Always implement four states: loading, empty, error (with friendly mapped message + retry), success.
- Map raw errors to human text ("Charger is offline", "Couldn't stop the session, try again").
- Destructive/stateful actions (stop session) clear local state only after the server confirms; otherwise rethrow and show the error.
- Pause polling on `AppState` background; resume on foreground.

## 4. Remove, don't fake
- Delete dead rows/buttons (Apple sign-in stub, test notification, replay onboarding, dead Terms/Language rows, trip planner, EV store, membership banner) rather than leave inert UI.
- Developer/test tools (test QR codes, IoT lab) behind `__DEV__`.

## 5. Keyboard and forms
- Every form screen: `KeyboardAvoidingView` (behavior per platform) + `ScrollView` with `keyboardShouldPersistTaps="handled"` so the active field and the primary button stay visible.
- Validate before submit; show inline errors near the field; friendlier login/OTP errors; no placeholder phone numbers.
- Required inputs (e.g. vehicle) enforced before estimates/actions; estimates use real tariff/power/battery values.

## 6. Permissions
- Camera denied => show an "Open Settings" action (`Linking.openSettings()`), not a dead screen.
- Offer manual entry fallback, also keyboard-safe.

## 7. Dates and times
- Compute selectable dates from today (Today/Tomorrow/+2); only offer future time slots; surface API errors.

## 8. Neomorphic light visual language
- Surfaces `#FFFFFF`, canvas `#F4F7F4`, accent mint `#6EE787`, text charcoal `#111813`.
- Dual soft shadows (light top-left, dark bottom-right) for extruded cards; inset look for inputs; capsule pill buttons; circular floating icon buttons.
- No glassmorphism, blur, or dark translucent overlays.
- Keep high text contrast; tap targets >= 44px; accessibilityRole/Label on buttons.

## 9. Code hygiene (project convention)
- Each file starts with a header: File Purpose, Architecture Context, Key Exports, Upstream/Downstream Dependencies.
- Inline comments explain rationale and edge cases; preserve them on refactor.
- Strict TypeScript with explicit interfaces for domain entities.

## 10. Release hygiene for mobile
- Test the *installed* build on an emulator, check `dumpsys package` versionName; with multiple adb devices always use `adb -s <serial>`.
- Enable R8 + resource shrinking (`android.enableProguardInReleaseBuilds=true`, `android.enableShrinkResourcesInReleaseBuilds=true`) and keep `mapping.txt` per release; test a release build for crashes.
- OTA (EAS Update): needs `updates.url`, `runtimeVersion` (policy appVersion), a channel (`eas channel:create production` then `channel:edit --branch`), and the manifest metadata. Allow a minute for a new channel to propagate. OTA covers JS/assets only.
- Google Play targetSdk 35+/36 requires 16 KB page-size aligned native libs; check early (emulator shows a compatibility dialog); upgrade Expo/RN if libs are 4 KB-aligned.
- Play release notes: max 500 chars per language in `<en-US>...</en-US>` tags.
- Never commit real keys; `.env.example` holds placeholders only; rotate anything that ever hit git history.

## Audit checklist (use on any screen)
1. Is every visible value sourced? 2. Four states present? 3. Keyboard safe? 4. Any dead/fake control? 5. Money from server? 6. Permission-denied path? 7. Neomorphic tokens only? 8. Header comment present?
