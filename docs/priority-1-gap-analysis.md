# Priority 1 gap analysis (driver readiness, pricing, invoicing)

Date: 2026-12-02. Baseline: branch `feat/api-security-msg91-razorpay` at `bf3ae5b`.

Cross-cutting facts that affect every item:

- Bookings, driver status, wallet orders and earnings live in the API's in-memory `MemoryStore` (`apps/api/src/store/memory-store.ts`). They vanish on every Render restart. Supabase has matching tables (`bookings`, `driver_status`, `vehicles`, `booking_events`) but the API never writes them.
- The driver app (`apps/driver/src/app/index.tsx`) is a local demo driven by a hard-coded `SAMPLE_JOB`. It has no login, and `apps/driver/src/lib/api.ts` is never imported (and sends wrong field names, no bearer token).
- The customer `createBooking` call sends a flat payload that fails `createBookingSchema`, so every booking silently becomes a fake local order.
- The admin app (`apps/admin/src/App.tsx`) is a 40-line static mockup.

| # | Requirement | Exists today | Missing |
| --- | --- | --- | --- |
| 1 | Manual Aadhaar verification, gate, admin review | `driver_status.kyc_status` column (pending/verified/failed) in SQL, unused. `app_role` has `admin`. API `requireRole()` guard. | Document upload (storage bucket + table), driver sign-in and onboarding screens, admin review screen with approve/reject, API gate on job listing/accept, decision notification, pending-status UI. |
| 2 | Jobs only within 5 km of pickup, online + verified drivers | GiST indexes on `driver_status.current_location` and `bookings.pickup_location`. Haversine helper in `apps/api/src/lib/geo.ts`. `POST /v1/driver/status` stores location (memory only). | Any "list available jobs" endpoint (none exists, so today there is no filter at all), radius config value, accept-time radius re-check, Google road-distance check. |
| 3 | Vehicle number check at pickup, customer notified | `vehicles.registration_number` (unique) in SQL, unused. | Driver vehicle registration, vehicle attached to booking on accept, plate confirmation step at pickup, customer notification with plate (no push setup exists at all). |
| 4 | Delivery OTP with retries, expiry, resend | 4-digit `pickup_otp` and `delivery_pin` generated at booking time, checked in `transitionBooking`, hidden from the driver. | OTP generated when delivery closes (not at booking), expiry, attempt limit / lockout, resend endpoint, hashed storage. |
| 5 | 10% commission, ~2% user platform fee, configurable, in breakdown | `vehicle_pricing.driver_commission_basis_points` column. Fare = base + per-km in `apps/api/src/constants/pricing.ts`. Customer app shows its own hard-coded fare, not the server quote. | Commission and platform-fee config, server fare breakdown (base, distance, add-ons, platform fee, total, commission, driver payout), customer app using it. |
| 6 | Auto invoice per completed job, GST number + company address, view/download/email | `profiles.gstin`, `company_name`, `account_type` from onboarding. B2B GSTIN modal UI in customer app (not wired). | Invoices table with numbering, generation on completion, company address field, PDF rendering, list/download in customer app, email delivery, tax-line structure ready for full GST later. |
| P2 | Business account invoices under company name | `account_type = business`, `company_name`, `gstin` stored on profile. | Billing snapshot taken onto the invoice at generation time so later profile edits don't rewrite past invoices. |

## Decisions confirmed with the user (2026-12-02)

- **Aadhaar review:** 2-hour review target (like the rental KYC queue). Admin queue is oldest-first and flags anything past 2 h. The driver sees "under review, usually within 2 hours" and the expected time. The driver learns the decision **in the app only** (no SMS or push for now).
- **Arrival notice (item 3):** when the driver is within **100–200 m of pickup (inbound)**, the customer is notified with the driver's vehicle number. Geofence distance is a config value, default 200 m.
- **Platform fee (item 5):** user pays a **2% platform fee**, editable from the admin panel together with the 10% driver commission (needs a settings table and admin endpoints, not env vars).
- **Radius (item 2):** straight-line filter (default 5 km, config value) picks the jobs; the Google Routes API route matrix adds road distance and ETA for display.
- **ERP:** separate project, out of scope here.

### Product decisions (2026-12-02, second round)

- **Launch area:** tier-2 cities, starting with Bhiwadi and Greater Noida. The service area and city list are config/DB driven (each city has a name, a centre or polygon, and an active flag), never hard-coded. Bookings outside an active city are refused with a clear message. Test fixtures should move off Bengaluru coordinates as they're touched.
- **Vehicle classes:** general categories with a weight limit per class, kept in config/DB (for example 2-wheeler up to 20 kg, 3-wheeler up to 500 kg, mini truck up to 750 kg, pickup up to 1,500 kg; the final numbers are for the user to confirm). The `vehicle_type` enum stays as the key; the limits and labels live in a `vehicle_classes` table the admin can edit.
- **Cash on delivery:** allowed, switchable from an admin setting. The driver's cash in hand is tracked as ledger entries (collected on completion, settled when deposited), with an optional per-driver cap that blocks new cash jobs.
- **Driver pay model (item 5), still undecided:** support both models through a setting, `driver_pay_model = 'commission_percent' | 'flat_per_trip'`, with `commission_bps` (default 1000 = 10%) and `flat_driver_payout_paise` (for example 20000 = ₹200). The customer platform fee (default 2%) is separate. The fare breakdown shows: base, distance, add-ons, platform fee, and total for the customer; for ops, the driver payout and platform share. The pay model and percentages in force are copied onto each booking when it's accepted, so a later settings change doesn't rewrite past trips. Neither model is hard-coded.
- **Invoices (item 6):** the GSTIN and invoice-number format are still pending from the user. The design takes them from settings (company legal name, address, GSTIN, number prefix, financial-year sequence). Invoices can't be issued until those are filled in, and the admin is told what's missing.
- **Driver documents:** a driving licence is required as well as Aadhaar. **Done on this branch:**
  - licence number, expiry, and front and back photos are part of the submission and the admin review
  - expired licences can't be submitted or approved
  - an approved driver whose licence expires is blocked from jobs until a renewed licence is submitted and approved
- **Fleet vehicles (item 3):** the company will probably provide the vehicles. Vehicles become fleet records that the admin creates and assigns to a driver (with an assignment history). The pickup check compares the plate against the vehicle assigned to that driver at accept time, which is copied onto the booking. The vehicle number in the driver's application becomes optional, kept only for drivers who bring their own vehicle. Dispatch reads the vehicle type from the assigned vehicle, not the application. Until this is built, the current "driver-owned vehicle claimed on approval" logic stays.
- **MSG91 test login:** the widget has a mock number and OTP for testing (kept out of the repo). It works only once `EXPO_PUBLIC_MSG91_WIDGET_ID` and `EXPO_PUBLIC_MSG91_TOKEN_AUTH` are set.

## Task breakdown (priority order)

1. **Persistence foundation**: move bookings and driver status out of `MemoryStore` into Supabase via the API (service key), behind a store interface so tests keep using memory. Add the config tables at the same time: `service_areas` (Bhiwadi, Greater Noida), `vehicle_classes` (weight limits), and `platform_settings` (COD on/off, pay model, fees, company invoice details).
2. **Item 1 – verification**: `driver_documents` table + private storage bucket, driver sign-in (MSG91 flow already exists) and document upload, `GET /v1/driver/verification`, admin endpoints `GET /v1/admin/drivers?status=pending`, `POST /v1/admin/drivers/:id/approve|reject`, admin review screen, server gate on job list/accept/online, decision notification.
3. **Item 2 – radius**: `GET /v1/driver/jobs` returning only pending bookings within `JOB_RADIUS_KM` (default 5) of an online, verified driver; same check on accept.
4. **Item 4 – delivery OTP**: generate on arrival at drop-off, expiry, max attempts, resend with cooldown. Stored in plain text server-side because the customer must be able to read it in their app; never returned to the driver.
5. **Item 3 – vehicle check**: fleet `vehicles` managed by admin + driver assignment, plate confirmation at pickup against the assigned vehicle, 200 m arrival notice to the customer with the plate.
6. **Item 5 – pricing**: configurable pay model (percent commission or flat per trip) + platform fee, snapshot per booking, fare breakdown from the API, customer app uses it. COD toggle and driver cash-in-hand ledger.
7. **Item 6 – invoices**: invoice on completion with GST billing snapshot, list/download in customer app, email. Blocked on the GSTIN and numbering format from the user.
8. **P2**: business invoices under company name (falls out of 7).

## Status on branch `feat/driver-verification`

| Item | State |
| --- | --- |
| 1 Verification | Aadhaar + driving licence. API, migration, admin review screen and driver sign-in/upload/status screens written. API gate tested. Driver upload not yet run on a device (needs a new dev build and the migration applied). |
| 2 Radius | API only (`GET /v1/driver/jobs`, accept re-check), tested. Driver home is still the `SAMPLE_JOB` demo; bookings still in the in-memory store. |
| 4 Delivery OTP | API only, tested. Customer app does not show the OTP yet (still reads the old `delivery_pin`). |
| 3, 5, 6 | Not started. |

## Going live with item 1

1. Review and apply `supabase/migrations/20261202000000_driver_verification.sql` **before** deploying the API. With a Supabase key set, the API reads `driver_verifications`; without the table, going online, accept and transition return 500.
2. Audit existing roles: the old sign-up trigger took the role from client-writable metadata. Check every `user_roles` row with `role <> 'customer'` and remove any nobody granted.
3. First admin: create an email/password user in Supabase Auth, then `insert into public.user_roles (user_id, role) values ('<uuid>', 'admin');`.
4. Set `ADMIN_ALLOWED_ORIGINS` on Render to the admin console's URL, and `VITE_API_BASE_URL` / `VITE_SUPABASE_*` for the admin build.
5. Rebuild the driver dev build (new native modules: `expo-image-picker`, `expo-secure-store`, MSG91 widget).
