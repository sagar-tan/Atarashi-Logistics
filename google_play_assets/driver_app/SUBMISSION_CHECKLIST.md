# Atarashi Driver v1.0.0 (versionCode 1): Play Console submission checklist

Package: `com.atarashi.driver` · Upload: `app-release.aab`, signed with the upload key (SHA-1 `A4:4E:86:F4:D4:BB:6A:61:5F:DB:69:B3:3F:DB:66:B5:AD:65:D7:8F`).

## 0. Before you start (one time)
- [ ] Back up `%USERPROFILE%\.atarashi-keys\` (the `.jks` and the `.env` holding its password) to a password manager and an offline copy. Every future update must be signed with this upload key. If it is lost, Google can reset it, but that takes days.
- [ ] Create a reviewer account that is an **approved driver** (see `metadata/app_access_and_rating.md`). The easiest option is email + password on the sign-in screen's Email tab: create the user in Supabase Auth, give it the `driver` role, submit its verification and approve it in `/admin`.

- [ ] If you ever build with EAS (`eas build --profile production`), first upload this same `.jks` under EAS credentials for `com.atarashi.driver`. Otherwise EAS signs with a different key and Play rejects the upload. Or keep building locally with `build-driver.ps1`.

## 1. Create the app
Play Console > Create app: name **Atarashi Driver**, default language English (India) – en-IN, App, Free. Accept the declarations.

## 2. Store listing (Grow > Store presence > Main store listing)
- [ ] Name, short and full description: `metadata/app_details.txt`
- [ ] App icon 512×512: `icon/icon_512x512.png`
- [ ] Feature graphic 1024×500: `feature_graphic/feature_graphic_1024x500.png`
- [ ] Phone screenshots (2–8, 9:16 or taller): **retake from v1.0.0**. The November set in `screenshots_old/` shows screens that no longer exist ("dispatch radar", simulated offers) and must not be uploaded. Suggested set: Home offline · Home online with jobs · Active job with pickup code · Trips · Earnings · Account.
- [ ] Category Business, contact email and website: from `metadata/app_details.txt`

## 3. App content (Policy > App content)
- [ ] Privacy policy URL: `https://logistics.atarashiev.in/privacy-policy`
- [ ] App access: restricted, with the reviewer account and the instructions in `metadata/app_access_and_rating.md`
- [ ] Ads: No
- [ ] Content rating questionnaire: `metadata/app_access_and_rating.md`
- [ ] Target audience: 18+
- [ ] Data safety: `metadata/data_safety.md`
- [ ] Location permissions (background): `metadata/location_disclosure_script.txt` + YouTube demo video (record on this release build)
- [ ] Foreground service permission (location): same file, same video
- [ ] Account deletion: in-app path + `https://logistics.atarashiev.in/account-deletion`
- [ ] Government apps / financial features / health: No

## 4. Release
Recommended order: **Internal testing first** (minutes to review, lets you install from Play on your S25), then Production.
- [ ] Testing > Internal testing > Create release > upload `app-release.aab`
- [ ] Accept **Play App Signing** (Google keeps the app signing key; yours is the upload key)
- [ ] Release name `1.0.0 (1)`, notes: `metadata/release_notes_v1.0.0.txt`
- [ ] Countries: India
- [ ] Production: new personal developer accounts must first run a closed test with at least 12 testers for 14 days before Production unlocks. Organisation accounts are exempt. Check which yours is.

## 5. After upload
- [ ] Play Console > Setup > App signing: copy the **app signing key SHA-1**. Add it (and the upload SHA-1 above) to the Google Maps key restrictions and to Firebase when that project exists, or Maps / push will fail on Play-installed copies.
- [ ] Next versions: bump `expo.version` and `android.versionCode` in `apps/driver/app.json` for every AAB. JavaScript-only fixes can ship over the air (`eas update --channel production`) once the `EXPO_PUBLIC_*` values are set in Expo's production environment.

## Known gaps in this build
- No `google-services.json` → push notifications are off; the app refreshes jobs every 8 s while open instead.
- Ratings are not stored yet, so Earnings shows "—" for rating.
