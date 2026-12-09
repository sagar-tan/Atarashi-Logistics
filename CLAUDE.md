# CLAUDE.md

Guidance for working in this repository. Read `README.md` for setup; this file holds the context that is not obvious from the code.

## What this project is

Atarashi Logistics is an India-first parcel delivery platform, modeled on a ride-hailing flow: a customer books a parcel pickup and delivery, a nearby driver accepts it, and the booking moves through a lifecycle until completion. Money is stored in paise (integer), and vehicle types are bike, auto, car, and pickup.

## Workspace layout

| Path | What it is | State |
| --- | --- | --- |
| `apps/customer` | Expo / React Native customer app (Expo SDK 58, Expo Router) | Phone login, booking (cash, wallet, online), live tracking, push |
| `apps/driver` | Expo / React Native driver app (Expo SDK 58, Expo Router) | Verification, GPS (background while online), jobs, handover codes, push |
| `apps/web` | Next.js 15 website + operations console at `/admin` | Public pages and live admin, deployed on Vercel |
| `apps/api` | Fastify 5 TypeScript API, Docker image deployed to Render | Bookings, payments, payouts, push, driver verification, admin |
| `packages/domain` | Shared zod schemas and types (`@atarashi/domain`) | Booking, item, verification schemas |
| `supabase/` | Supabase config and SQL migrations | Applied to project `nbqliwsohowolmyooovs` |

npm workspaces at the root (`apps/*`, `packages/*`). Node 22.11+ is required (`engines`, `engine-strict=true`).

## Commands

```bash
npm install                 # from repo root
npm run dev:customer        # Expo dev server for the customer app
npm run dev:driver          # Expo dev server for the driver app
npm run dev:web             # Next.js dev server (website + /admin), port 3000
npm run dev:api             # tsx watch on apps/api/src/server.ts
npm run build:web
npm run build:api
npm run typecheck           # typecheck every workspace (web, api, customer, driver)
npm test                    # run automated unit & API test suites (domain, api)
npm run lint                # oxlint across apps and packages
```

Per-app lint: `npx expo lint` (mobile), `npx oxlint apps/web` (web).
For Expo packages, always use `npx expo install <pkg>` so versions match SDK 58. Do not use `npm install <pkg>` for native Expo deps.

## Current implementation

**Database (`supabase/migrations/`, initial schema in `20261102000000_initial_platform_schema.sql`)**
- Extensions: PostGIS and pgcrypto, both in the `extensions` schema. Private helper schema `app_private`.
- Trigger `on_auth_user_created` copies new `auth.users` rows into `public.profiles`.
- Enums: `app_role` (customer, driver, admin, moderator), `vehicle_type`, `parcel_size`, `booking_status` (pending, assigned, picked_up, in_transit, completed, cancelled, timed_out), `payment_method` (cash, online, wallet), `payment_status`.
- Tables: `profiles`, `user_roles`, `vehicles`, `driver_status` (GiST index on live location), `vehicle_pricing` (per vehicle type; commission in basis points), `bookings` (pickup and dropoff geography points, fare fields in paise), `booking_events` (status audit trail), `wallet_ledger` (idempotency key, unique).
- Later migrations add: wallet orders, driver verification, saved addresses, item details, booking persistence (`booking_handover_codes`, service role only), booking payments, commission and driver payouts, and push tokens.
- The Packers & Movers tables (`20261202120000_packers_movers.sql`) are still in the database but no code uses them; the feature was removed on 2026-12-09.
- RLS is enabled on every public table. Policies scope reads to the owning customer or driver. Customers can see assigned driver profiles and live location only while a booking is `assigned`, `picked_up`, or `in_transit`.
- Grants: authenticated users can only update `profiles.full_name` and `profiles.email`. Writes to bookings, wallet, and pricing have no client grant, so they belong in the API with the service key.
- `supabase/config.toml`: local stack, Postgres 17, auth site URL `http://localhost:8081`, phone (SMS) signup with confirmations enabled.

**API (`apps/api`)**
- `buildApp()` in `src/app.ts` returns a Fastify instance with `trustProxy: true`.
- Routes (all under `/v1` except `/health`): MSG91 phone login, onboarding, pricing quotes, bookings (create, list, view, cancel), online and wallet booking payments (Razorpay order, verify, webhook, refunds), wallet top-ups, driver status and jobs (accept, transitions, handover codes, earnings net of commission), driver verification, push-token registration, and admin endpoints (overview, bookings, driver verification, payouts).
- Repos are injectable through `buildApp()` options: memory versions for tests, Supabase versions in production. The API refuses to start in production without Supabase.
- Push: `src/lib/push.ts` (Expo push service) and `src/lib/booking-notifications.ts`. "New job nearby" pushes only go out for bookings drivers can see (cash, or paid).
- `src/server.ts` listens on `0.0.0.0:$PORT` (default 8080) and closes on SIGINT/SIGTERM.
- Docker: multi-stage `apps/api/Dockerfile` on `node:22-alpine`. Render blueprint in `render.yaml` (`atarashi-api`, health check `/health`). Auto-deploy has not been firing; trigger deploys by hand after merging to `main`.

**Mobile apps (`apps/customer`, `apps/driver`)**
- Root layout is a plain Expo Router `Stack`, headers hidden, background `#f7f8f5`.
- `src/lib/supabase.ts` creates a Supabase client with AsyncStorage session persistence and auto-refresh tied to app foreground state. It throws at startup if `EXPO_PUBLIC_SUPABASE_URL` or `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` is missing.
- Customer: MSG91 phone login, server-priced booking with cash, wallet or online (Razorpay) payment, the live tracker in `orders/[id]`, order history, saved addresses.
- Driver: phone login, verification upload, going online with GPS (background tracking only while online, after an in-app disclosure), job list, accept, pickup and delivery codes, earnings.
- Push: `expo-notifications`. Android needs `google-services.json` in each app folder; `app.config.js` adds it only when the file exists, and token registration fails quietly without it. The FCM V1 key is uploaded to EAS, never committed.
- OTA updates via `expo-updates`. Publishing with `eas update --environment` uses Expo's stored env, not the local `.env`, so the `EXPO_PUBLIC_*` values must be set in Expo's environments first.
- Native features such as maps, location and push need a development build, not Expo Go. An OTA update cannot add native modules.
- Both apps have a shared `src/components` and `src/hooks` set copied from the Expo template, including a web variant of several files.

**Website and admin (`apps/web`)**
- One Next.js 15 App Router app, following the Atarashi-Website pattern. Public pages live in `app/(site)` (home, drive with us, contact, privacy policy, account deletion) and use the Atarashi Group brand.
- The operations console is under `/admin`. `middleware.ts` sends signed-out users to `/admin/login`, and `app/admin/(console)/layout.tsx` checks the `admin` role in `user_roles` on the server. `/admin` is `noindex` and disallowed in `robots.txt`.
- Sessions use `@supabase/ssr` cookies. Env: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_API_BASE_URL` (see `.env.example`). Admin data comes from `apps/api` with the user's access token.
- `react`/`react-dom` are pinned to the same exact version as the root install; a second copy breaks `next build` (`useContext` of null).

**Shared domain (`packages/domain`)**
- Zod schemas for vehicle type, booking status, parcel size, coordinates, booking creation, item details and driver verification.
- Hand-written `index.js` and `index.d.ts` side by side. Keep them in sync when changing schemas.

## Design and brand

- **Logo and identity:** from the Atarashi website (`C:\Users\tw_strat\Atarashi-Website`). Copies in `design/brand/`: `logo.png` (wordmark with "Group"), `emblem.png`, `app-icon-512.png`, `apple-icon-180.png`. The website is the Atarashi Group brand: primary red `#D9432B`, secondary amber `#F4A340`, dark `#111111`, light `#F4F1EC`, background `#FAF9F6`. Fonts are Manrope (body) and Plus Jakarta Sans (display).
- **App design direction:** the Atarashi EcoCharge mobile app (`C:\Users\tw_strat\Atarashi EcoCharge\ecocharge-frontend`). The full reference (tokens, shared components, screen patterns) is in `design/reference/ecocharge-mobile.md`. Summary: neomorphic light mode, canvas `#F4F7F4`, white cards, mint accent `#6EE787`, charcoal `#111813`, capsule buttons and floating tab bar, no glassmorphism. Its project-wide rules are in `design/reference/ecocharge/AGENTS.md`, and the emblem is in `design/reference/ecocharge/emblem.png`.
- **Applied in the mobile apps:** both home screens use the EcoCharge mint palette (tokens in `src/theme/theme.ts`, identical in `apps/customer` and `apps/driver`) with the Atarashi emblem in the header. Shared components: `src/components/ui/neomorph-card.tsx` and `pill-button.tsx`. Icons come from `lucide-react-native`. Keep the two copies in sync. The Atarashi Group red is not used in the apps.
- The Atarashi website's `atarashi-business-context` skill holds company facts. Use it for any copy and do not invent corporate details.

## Conventions and rules

- Never put the Supabase secret key (`SUPABASE_SECRET_KEY`) in a mobile or web client. Only publishable keys go in `EXPO_PUBLIC_*` and `VITE_*`.
- Booking lifecycle mutations and privileged integrations (payments, wallet, pricing changes) go through `apps/api`, not direct client writes.
- Every new public table needs RLS enabled and explicit policies. Use `(select auth.uid())` in policies for performance.
- Server secrets live in Render (and later Cloud Run), never in committed files. `.env` is gitignored; only `.env.example` is committed.
- Expo native config goes in `app.json` and config plugins. Never hand-edit `ios/` or `android/`.
- Expo docs: https://docs.expo.dev/llms.txt. Check the matching `expo` major version before using any Expo API, since SDK changes are frequent.
- Run lint and typecheck before calling a task done.
- **Emulator vs Device Target Protocol:** For all development iterations, edits, testing, and UI verification, **strictly use the Android Studio emulator** (`Pixel_9` / `emulator-5554`). Only install or deploy to a connected physical device via USB debugging when the user explicitly requests to test it themselves.
- **Change log (non-negotiable):** every step is recorded in `NEW_Features.md` at the repo root. Each entry has a timestamp (IST), the request, the goal, and the changes made. Append it as part of the step, never skip it.

## Phase 0 state (2026-12-07): no mock data

- Bookings, booking events, pickup/delivery codes (`booking_handover_codes`, service role only) and driver status/location live in Supabase via `apps/api/src/store/bookings.ts`. The state machine is `apps/api/src/lib/booking-lifecycle.ts`. Memory repos are for tests only; the API refuses to start in production without Supabase.
- `apps/api/scripts/smoke-supabase-bookings.ts` runs one full booking lifecycle against the real database and cleans up.
- Customer app: honest booking flow (server fares, cash only), `orders/[id]` is the live tracker (polls every 5 s). Driver app: real GPS (foreground only), real jobs, pickup/delivery OTP. Admin: overview, bookings, driver verification, payouts.
- Website and admin are deployed on Vercel: https://atarashi-logistics.vercel.app (project `atarashi-logistics`, deployed from `apps/web`, framework set in `apps/web/vercel.json`). Admin is at `/admin`. Its origin must be in `ADMIN_ALLOWED_ORIGINS` on Render. The old `atarashi-logistics-admin` Vercel project is retired. Admin sign-in is email + password; the `admin` role is granted in `user_roles` by SQL only.
- Rule: never add sample data, simulated progress or client-side fallbacks for server data. If the server can't answer, show the error.

## Decisions

- **Parcels only (2026-12-09).** House shifting (Packers & Movers) was removed from the apps, API and website. Don't rebuild it unless the user asks.
- **Two store apps, not one (2026-12-05).** Customer and driver ship as separate Play Store apps, like Rapido and Porter. There is no in-app role/mode switch. Reasons: only the driver app goes through Play's background-location review, a driver-app suspension cannot take down the customer app, and driver reviews stay off the customer rating. The customer app uses foreground ("while using the app") location only, for picking pickup and drop points. Never add `ACCESS_BACKGROUND_LOCATION` or a location foreground service to `apps/customer`. The driver app asks for background location once, in context (first "Go online", after an in-app disclosure), and tracks only while the driver is online.

## Known gaps and open questions

- The README mentions Cloud Run as a future target, but only Render is configured.
- `apps/customer` and `apps/driver` each have an `.claude/settings.json` that enables the `expo` plugin. Keep these in sync.
- Pending user actions: the Firebase project for Android push (company account), rotating the Google Maps key that is in git history, and `GOOGLE_MAPS_SERVER_KEY` on Render (without it, driver job cards show straight-line distance).
