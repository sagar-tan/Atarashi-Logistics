# Atarashi Logistics: Competitor Feature and Spec Sheet

Prepared 2 December 2026 for internal review and for Amit sir. Research only: no code was changed.

**What this covers.** Features of on-demand intra-city parcel and goods apps in India (Porter, Rapido Parcel, Uber Parcel/Courier, Ola Parcel, Borzo, Shadowfax Flash, Dunzo, Swiggy Genie, Blowhorn, plus Lalamove as a reference outside India). These are compared with what Atarashi Logistics has built today and on the in-progress branch `feat/driver-verification`.

**How to read the evidence.** Every competitor claim has a footnote `[n]` in the Sources list. Each source has a confidence tier:

- **A**: read directly on the company's own page or store listing.
- **B**: from a web-search summary of the company's page, not opened in full.
- **C**: third-party, news, or social media.

`?` means no source was found. It does not mean the feature is absent. Public pages often lag the app, so treat any `✗` as "not stated publicly" until someone checks it in the app.

---

## 0. Headline findings

1. **Atarashi has a rich-looking customer UI over an API that is not production-ready.** Bookings, driver status and earnings live in the API's in-memory `MemoryStore` (`apps/api/src/store/memory-store.ts`) and are wiped on every Render restart. The booking schema accepts exactly one pickup and one drop. Multi-stop, packers & movers, insurance, helpers, rating, chat, cancel and GST invoices exist only as client-side UI. **No booking-lifecycle feature counts as done until persistence lands.**
2. **The Indian market has narrowed.** Dunzo went offline in January 2025, Swiggy Genie shut in May 2025, and Lalamove has been banned in India since November 2020. The live comparison set is **Porter** (market leader, 2W to 2.5 t trucks), **Uber Parcel / Courier XL**, **Rapido Parcel**, and **Borzo**.
3. **Table stakes that Atarashi is missing:** real dispatch and live tracking, cancellation and waiting-time rules, cash and wallet payments end to end, auto-generated invoices, recipient PIN/OTP visible in the customer app, support, and declared-value or liability terms.
4. **Where Atarashi can stand out.** Several of Amit sir's priorities are things competitors do not advertise, so they can be selling points:
   - Admin-verified Aadhaar KYC.
   - Vehicle-plate check at pickup.
   - A delivery OTP enforced on every order. Uber's PIN is optional [U1].
   - Automatic GST invoices for business accounts without Porter's 50-trips/month threshold [P1].

---

## 1. Competitor status (December 2026)

| Competitor | Status | Scope | Evidence |
|---|---|---|---|
| **Porter** | Live, market leader | 2W, 3W, Tata Ace, Pickup 8ft, Tata 407, plus Packers & Movers and Enterprise. Claims 21+ cities, 7.5 lakh+ driver partners and 10,000+ enterprise clients. | [P1][P2][P5] A |
| **Uber Parcel / Courier XL** | Live | Bike parcel up to 5 kg. 3W up to 500 kg and 4W up to 750 kg (Courier XL went live in Delhi NCR and Mumbai in May 2025). | [U1][U2] A, [U3] C |
| **Rapido Parcel** | Live, few published details | The homepage lists "Parcel: quick, secure & insured" with no terms. Bike limit reported as 5 kg. A 3W option up to 50 kg was reported in February 2025. | [R1] A, [R2][R3] C |
| **Ola Parcel** | **Uncertain** | Launched October 2023 in Bengaluru on Ola Electric 2Ws at ₹25 per 5 km. Found no later news on expansion or shutdown. | [O1] C |
| **Borzo (ex-WeFast)** | Live | Foot, bike, 3W and mini truck up to 1,000 kg. Same-day and scheduled delivery, COD, API, Shopify plugin. | [B1][B2][B3][B4] A |
| **Shadowfax Flash** | **Uncertain** | Launched December 2023 as a 30-minute pick-and-drop app aimed at Dunzo's users. Shadowfax now promotes B2B hyperlocal delivery. | [S1] C, [S2] B |
| **Dunzo** | **Offline** since January 2025 | n/a | [D1] C |
| **Swiggy Genie** | **Shut** since May 2025. Reports say permanent; Swiggy calls it temporary. | n/a | [G1][G2] C |
| **Blowhorn** | **Uncertain** | Mini trucks under 2 t, B2B focus, COD remitted 3 times a week. Its Shopify app is now delisted. | [BH1] A, [BH2] C |
| *Lalamove* (reference only) | **Banned in India** since November 2020 | Features below come from its SG, PH and HK pages and are design ideas only. | [L1] C, [L2] B |

---

## 2. Feature matrix

**Atarashi status key:**

- **Done**: works end to end and is persisted.
- **Partial**: real server code exists but something is missing. A note "(branch)" means it is on unmerged `feat/driver-verification`, API-tested but not run on a device.
- **Simulated**: the UI exists but runs on hard-coded or client-only data.
- **Missing**: nothing exists.

**Competitor cell key:** `✓` stated, `✗` stated as not offered, `?` no source found. Footnotes point to the Sources list.

### 2.1 Customer app

| Feature | Porter | Uber | Rapido | Borzo | Others / reference | **Atarashi** |
|---|---|---|---|---|---|---|
| Vehicle classes | 2W, 3W, Ace 750 kg, Pickup 1 t, 407 2.5 t, Supro, Super Carry [P2] | Bike ≤5 kg; 3W ≤500 kg; 4W ≤750 kg [U1][U2] | Bike (~5 kg) [R2]; 3W ≤50 kg [R3] | Foot, bike, car, 3W, mini truck ≤1,000 kg [B2][B4] | Ola: e-2W only [O1] | **Partial**: bike, auto, car, pickup in schema and pricing. No weight or volume limits. |
| Instant fare quote | ✓ "Estimate" tab [P1] | ✓ | ? | ✓ upfront pricing [B4] | | **Partial**: `POST /v1/pricing/quote` exists, but the customer UI shows its own hard-coded fares (three price sources, per the audit). |
| Fare structure published | Distance + vehicle + duration; tolls included; parking extra [P2] | Tolls included, parking extra [U2] | Base ₹35 for 2 km + ₹15/km (weak source) [R2] | Min ₹80 + ₹8/km; weight slabs ₹0 to ₹150 [B2] | Ola ₹25 per 5 km at launch [O1] | **Partial**: base + per-km per vehicle in `constants/pricing.ts`. No tolls, weight slabs, surge or platform fee. |
| Multi-stop / multiple drops | Partial: extra stops change the fare [P2] | ? (several packages, one order) [U1] | ? | ✓ ₹15 to ₹20 per extra point [B2] | Lalamove up to 20 stops [L2] | **Simulated**: `multi-stop-route-card.tsx` UI only. The schema allows one drop. |
| Scheduled booking | ✗ "no advance booking" [P2] | ✓ on bike parcel [U1] | ? | ✓ scheduled and same-day [B4] | | **Simulated**: UI only (packers flow). |
| Cheaper slow tier | ? | ? | ? | ✓ same-day, book by 4 pm, up to 40% cheaper [B4] | | **Missing** |
| Helper / labour add-on | Conflicting: FAQ says none [P2]; app listing says the driver helps load [P6] | ✗ "no helpers" [U2] | ? | ✓ loading fee by weight (₹30 to ₹120); porters [B2][B4] | Lalamove helper tiers [L2] | **Simulated**: helper fee added client-side only. |
| Packers & movers | ✓ quote calculator, packing tiers, furniture dismantling [P7] | ? | ? | ? | | **Simulated**: 3,000-line `packers-movers-modal.tsx`, no backend. |
| Waiting / loading-time charge | Fare changes if loading exceeds 60 min [P2] | 30 min free, then ₹3.50/min [U2] | ? | ? | | **Missing** |
| Cancellation fee | ₹50 after a partner is assigned [P2] | ₹40 after driver arrives (3/4W) [U2] | ? | Pickup charge once the courier reaches pickup [B1] | | **Simulated**: cancel UI, no server rule or transition. |
| Live tracking | ✓ map, driver contact, ETA, SMS on assignment [P2][P6] | ✓ [U1][U2] | ✓ SMS tracking (weak source) [R2] | ✓ [B4] | | **Simulated**: driver "found" after 2.5 s; no location stream. |
| Share tracking with recipient | ? | ✓ share trip [U1] | ? | ✓ shareable live link [B4] | | **Missing** |
| Delivery PIN / OTP | ? | ✓ optional, chosen by sender [U1][U2] | ? | ? | | **Partial (branch)**: server OTP with expiry, retries and resend. The customer app still reads the old `delivery_pin`. |
| Proof of delivery (photo/sign) | ✗ for enterprise [P1] | ? | ? | ? | | **Simulated**: "photo captured" in the driver demo. |
| In-app call / chat with driver | ✓ driver contact [P6] | ✓ call/message [U1] | ? | ✓ courier contact by SMS [B2] | | **Simulated**: chat UI. No number masking. |
| Payment: cash | ✓ cash to driver at drop [P2] | ? | ? | ✓ [B4] | | **Partial**: `payment_method: cash` accepted. No cash reconciliation. |
| Payment: online (UPI/card) | Card/net-banking via wallet recharge [P1] | ? | ? | ✓ card [B4] | | **Partial**: Razorpay order, verify and webhook for wallet top-up only. Bookings are not charged. |
| Wallet | ✓ no expiry, non-refundable, forfeited after 1 yr inactive, promo credit expires [P4] | ? | ? | ✓ Borzo balance [B4] | | **Partial**: `GET /v1/wallet` and Razorpay top-up are real, but the store is in memory and `wallet_orders` is not applied to Supabase. |
| Coupons / promos / cashback | ✓ cashback within 24 h, promo credit [P4] | ? | ✓ first-ride parcel offers (weak) [R2] | ? | | **Missing**: the ₹500 welcome bonus is server-credited, but there is no coupon engine. |
| Business / enterprise account | ✓ for 50+ trips/month; GST cert or PAN; multi-user; web dashboard; bi-weekly statement [P1] | ? | ? | ✓ dedicated support, bulk [B4] | Blowhorn B2B [BH2] | **Partial**: onboarding stores `account_type`, `company_name`, `gstin`. GSTIN modal is UI only. |
| Credit / postpaid billing | ✓ enterprise only, after checks [P1] | ? | ? | ✓ postpaid balance [B1] | | **Missing** |
| GST / tax invoice | Emailed after the trip; GST 5% reverse charge; TDS handling [P2] | Auto invoice, downloadable [U2] | ? | ? | | **Simulated**: fake "invoice downloaded" alerts. No invoice table. |
| API / e-commerce plugins | Enterprise API page (2W, prepaid only) [P5] | ? | ? | ✓ API, Shopify, bulk spreadsheet upload [B2] | Blowhorn Shopify (delisted) [BH1] | **Missing** |
| COD collected for merchants | ✗ API is prepaid only [P5] | ? | ? | ✓ [B2][B3] | Blowhorn remits 3×/week [BH2] | **Missing** |
| Goods insurance / liability | ✗ not insured; liability only on proven reckless driving, capped at goods value or 10× freight [P3] | Not insured; optional "Item Protection" mentioned [U1] | "Insured" claimed, no terms [R1] | Declared value + 0.85% + GST fee, max ₹50,000 [B1] | | **Simulated**: ₹15 insurance chip, client-side only. |
| Prohibited-items policy | ? | ✓ published list [U1][U2] | ? | ? | | **Missing** |
| Ratings | ? | ? | ? | ✓ app-store reviews only | | **Simulated**: rating UI, not stored. |
| Support | help@porter.in; Freshdesk help centre [P1][P8] | 24/7 in-app [U2] | ? | Chat in app/web [B1] | | **Missing** |
| Login | ? | Uber account | Rapido account | Phone [B2] | | **Partial**: MSG91 phone OTP plus onboarding (commit `7ee6b5e`, on unmerged branch `feat/api-security-msg91-razorpay`; not run end to end). |

### 2.2 Driver / partner app

| Feature | Porter | Uber | Rapido | Borzo | **Atarashi** |
|---|---|---|---|---|---|
| Onboarding & KYC | App registration, city-office document check, dummy order [P5b] | ? | ? | 18+, phone, ID photo, document approval [B5] | **Partial (branch)**: driver sign-in, Aadhaar upload, admin review queue, verified-driver gate. Not run on a device. |
| Documents checked | RC, fitness, insurance, PUC, DL, PAN, bank, address (search summary) [P5c] | ? | ? | ID [B5] | **Partial (branch)**: Aadhaar only. No DL, RC, PUC or bank. |
| Joining fee | Conflicting: "no registration fee" [P5b] vs ₹500 [P5c] vs ₹200–300 [P9] | ? | One-time joining fee for parcel/food [R4] | ? | **Missing** (decision needed) |
| Job dispatch & radius | ? (assignment model not public) | ? | ? | Courier picks from list [B5] | **Partial (branch)**: `GET /v1/driver/jobs` filters by 5 km straight line, re-checked on accept. Driver home still shows the `SAMPLE_JOB` demo. |
| Vehicle-plate check at pickup | ? | ? | ? | ? | **Missing** (Priority 1, item 3) |
| Earnings view | ✓ daily earnings [P5b] | ? | ? | ✓ balance [B3] | **Simulated**: API endpoint exists, but the screen uses hard-coded figures. |
| Payout cadence | Weekly [P5b] | ? | ? | Weekly: Monday balance paid by Wednesday (2020–21 page) [B3] | **Missing** |
| Incentives / referral | Minimum assured income, incentives, referral bonus for 1 t and 3 t vehicles [P5b] | ? | ? | Referral points [B6] | **Missing** |
| COD handling by driver | Cash at drop; shortfall in cash [P2] | ? | ? | Courier collects; commission and security fee deducted from balance [B6] | **Simulated**: COD ₹350 and a "₹5,000 limit" hard-coded. |
| Training | Booking training for enterprise users [P1]; dummy order for partners [P5b] | ? | ? | ? | **Missing** |
| Safety / SOS | ? (not found for India) | Driver SOS to police (rides) [U4] | ? | Partner health insurance tie-up [B7] | **Simulated**: SOS UI in driver demo. |
| Rate the customer | ? | ? | ? | ? | **Missing** |
| Partner subscription instead of commission | ? | Moved drivers to subscription in 2025 [U5] | Auto/cab SaaS ₹9–29/day (2024); parcel not stated [R5] | ? | **Missing** (decision needed) |

### 2.3 Admin / ops tools

Competitors rarely publish their internal tools. Only the customer-facing enterprise consoles are known.

| Capability | Competitor evidence | **Atarashi** |
|---|---|---|
| Enterprise web dashboard: balance, trips, users, statements | Porter [P1][P5] | **Missing** for customers |
| Admin sign-in & roles | ? | **Partial (branch)**: admin sign-in, `requireRole('admin')` |
| Driver KYC review queue | ? | **Partial (branch)**: oldest-first queue, 2 h SLA flag |
| Live dispatch map / manual assign | ? | **Simulated**: static mockup |
| Bookings table, search, refunds | ? | **Simulated**: empty static table |
| Pricing / commission / platform-fee config | ? | **Missing**: the agreed settings table is not built |
| Support desk / ticketing | Porter Freshdesk help centre [P8] | **Missing** |
| COD reconciliation, driver payouts | Borzo weekly settlement [B3] | **Missing** |
| Reports / analytics | ? | **Missing** |

### 2.4 Business model

| | Porter | Uber | Rapido | Borzo | **Atarashi plan** |
|---|---|---|---|---|---|
| Driver take-rate | Not published | Moved to subscription in 2025 [U5] | Subscription for autos and cabs [R5] | Not published | 10% commission (agreed), configurable |
| Customer platform fee | Not published | ? | ? | 0.85% + GST "security fee" only on declared value [B1] | ~2% (agreed), configurable |
| Surge / peak pricing | Not published | ? | ? | ? | Not planned yet |
| Paid add-ons | Packers & movers packing tiers [P7] | Wait time ₹3.50/min [U2] | ? | Per stop, weight slab, loading fee, declared-value cover [B1][B2] | Helper and insurance chips (simulated) |
| Business plans | Enterprise credit for 50+ trips/month [P1] | ? | ? | Postpaid balance [B1] | GST invoices for business accounts (agreed) |

---

## 3. Prioritised gap list

Sizes: **S** ≈ 1–3 days, **M** ≈ 1–2 weeks, **L** ≈ 3–6 weeks, for one developer working with Claude, including tests. These are rough.

### 3.1 Must-have for launch

| # | Gap | Why (evidence) | Size |
|---|---|---|---|
| 1 | **Persist bookings, driver status and wallet in Supabase** behind the store interface; apply `wallet_orders` | Everything else depends on it. A restart wipes orders today. | M |
| 2 | **Real booking flow**: customer app uses the server quote and real `POST /v1/bookings`; remove the fake-booking fallback and simulators | All four live competitors quote and book server-side. | M |
| 3 | **Real dispatch and driver app**: replace `SAMPLE_JOB` with `GET /v1/driver/jobs` (5 km radius), accept, and status transitions | Amit sir priority 2. The API is on the branch. | M |
| 4 | **Live location and tracking**: driver location stream (Supabase Realtime or polling), customer map, ETA | Table stakes [P2][U1][B4] | M |
| 5 | **Driver KYC end to end**: merge the branch, run on a device. Add DL, RC and bank details beyond Aadhaar. | Amit sir priority 1. Porter checks RC, DL, insurance, PUC [P5c] | S (merge) + M (extra docs) |
| 6 | **Delivery OTP shown in the customer app** (branch API) and **plate check at pickup**, with a 200 m arrival notice | Amit sir priorities 3 and 4. Uber's PIN is optional [U1]; a mandatory OTP is a differentiator. | M |
| 7 | **Pricing config**: 10% commission and 2% platform fee in a settings table plus admin UI; server fare breakdown shown to the customer | Amit sir priority 5. Competitors show upfront fares [B4]. | M |
| 8 | **Auto invoice on completion**: invoice table, numbering, GST billing snapshot, PDF, list/download/email | Amit sir priority 6. Uber auto-invoices [U2]; Porter emails invoices [P2]. **Tax treatment needs a CA** (Porter uses 5% reverse charge [P2]). | L |
| 9 | **Cancellation and waiting-time rules** with fees in the state machine | Porter ₹50 [P2], Uber ₹40 and ₹3.50/min [U2], Borzo [B1] | S–M |
| 10 | **Payments for bookings**: cash and wallet debit at completion, Razorpay for online, driver cash ledger | Porter cash and wallet [P2]; Borzo cash, card, wallet [B4] | M |
| 11 | **Push notifications**: assignment, arrival with plate, OTP, delivered, KYC decision | Table stakes. No push setup exists. | M |
| 12 | **Terms, liability and prohibited items**: published T&C, declared value, item value cap | Porter liability cap [P3]; Uber prohibited list [U1]; Borzo declared value [B1] | S (copy + checkbox) |
| 13 | **Admin ops minimum**: live bookings list, driver list, manual cancel/refund, pricing settings | Needed to run day one | M |
| 14 | **Remove invented data** (fake names, wallet, history, invoices); keyboard and error fixes from the audit | Store review and trust risk | S–M |

### 3.2 Fast-follow (first 4–8 weeks after launch)

| Gap | Evidence | Size |
|---|---|---|
| Multi-stop bookings (schema `stops[]`, per-stop pricing and OTP) | Borzo ₹15–20/stop [B2]; Lalamove 20 stops [L2] | M |
| Scheduled bookings | Uber [U1], Borzo [B4]; Porter lacks it [P2], so it is an opening | M |
| Share live-tracking link with recipient | Uber [U1], Borzo [B4] | S |
| Helper / loading add-on priced server-side | Borzo slabs [B2]; Uber has none [U2] | S |
| Declared-value goods cover (opt-in % fee with cap) | Borzo 0.85% + GST, ₹50k cap [B1] | S–M (needs insurer or own liability policy) |
| Ratings both ways, stored, feeding dispatch | Common practice | S |
| Driver weekly payouts (RazorpayX or manual export) and earnings screen | Porter weekly [P5b]; Borzo weekly [B3] | M |
| Coupons / referral codes | Porter cashback and promo credit [P4] | M |
| In-app support: help centre, raise issue on an order | Porter Freshdesk [P8] | S–M |
| Number masking for driver and customer calls | Privacy expectation | S–M (Exotel or similar) |
| Proof of delivery photo stored | Porter does not offer it to enterprise [P1], so it is an opening | S |

### 3.3 Later (3-month horizon and beyond)

| Gap | Evidence | Size |
|---|---|---|
| Business accounts: multi-user, monthly statement, postpaid credit | Porter enterprise [P1] | L |
| Merchant API, Shopify plugin, bulk CSV upload | Borzo [B2]; Porter API [P5] | L |
| COD collection for merchants with remittance | Borzo [B2]; Blowhorn [BH2] | L |
| Same-day / batched cheaper tier | Borzo up to 40% cheaper [B4] | L (needs batching) |
| Packers & movers backend (survey, quote, crew) | Porter [P7] | L |
| Heavier vehicles (Pickup 8ft, 407) | Porter [P2] | S per vehicle (config) + ops |
| Driver subscription option | Uber [U5], Rapido [R5] | M |
| Driver SOS and partner accident insurance | Uber SOS [U4]; Borzo health tie-up [B7] | M |
| Surge / peak pricing | Not published by Indian players | M |
| ERP integration | Separate project per the 2 Dec 2026 decision | n/a |

---

## 4. Differentiators worth copying

1. **Borzo's declared-value cover.** The customer states the goods value, pays a small fee, and gets clear liability up to a cap [B1]. Porter and Uber both say goods are not insured [P3][U2], so a transparent cover is a real selling point. It needs an underwriting partner or a self-insured cap.
2. **Mandatory delivery OTP plus plate check.** Uber's PIN is optional [U1], and no competitor publishes a vehicle-number check. Atarashi can market "verified driver, verified vehicle, verified handover" because Aadhaar KYC is admin-reviewed.
3. **Uber's waiting-time rule.** 30 minutes of free loading, then a per-minute fee [U2]. It is simple, fair to drivers and easy to show in the fare breakdown.
4. **Borzo's same-day tier.** Book by 4 pm and pay up to 40% less [B4]. Good for SME merchants and for filling idle driver time.
5. **Business accounts without a volume threshold.** Porter Enterprise needs 50+ trips a month [P1]. Offering GST invoices and a company profile to every business user from day one is a cheap edge.
6. **Scheduled booking.** Porter says it does not offer advance booking [P2]. Uber and Borzo do [U1][B4].
7. **Merchant integrations.** Borzo's API, Shopify module and bulk spreadsheet upload [B2] are the route into B2B volume once the core is stable.
8. **Transparent wallet rules.** Porter publishes clear wallet terms: no expiry, no transfer, promo credit expiry, forfeiture after a year of inactivity [P4]. Atarashi should publish equivalent rules before taking top-ups.

---

## 5. Questions and inputs needed

1. **Launch city and zones.** Bengaluru or Mumbai first? Service-area polygon? The onboarding screen currently offers only those two cities.
2. **Vehicle mix at launch.** Is bike, auto, car and pickup right? Weight and size limits per class? Should Pickup 8ft or Tata 407 come later?
3. **COD policy.** Should customers be able to pay drivers cash for the fare? Will we collect cash on behalf of merchants (COD remittance)? What cash limit per driver, and how do drivers settle the 10% commission on cash trips?
4. **Commission model.** Keep 10% per trip, or also offer a daily or weekly subscription as Uber and Rapido now do [U5][R5]? Any joining fee?
5. **Platform fee.** Should the ~2% customer fee appear as a separate line? Is GST charged on it? This needs a CA's opinion, alongside how Porter's 5% reverse-charge treatment [P2] applies to us.
6. **GST registration and invoice format.** Atarashi's GSTIN, invoice series and numbering, place-of-supply rules, and whether the invoice is issued in Atarashi's name or on the driver's behalf.
7. **Liability and insurance.** Offer declared-value cover? Which insurer? What maximum value? Which items are prohibited?
8. **Cancellation and waiting fees.** What amounts, and when do they apply (after assignment, or after arrival)? How many free waiting minutes?
9. **Driver documents beyond Aadhaar.** Driving licence, RC, insurance, PUC, PAN, bank account. Which are mandatory for the pilot?
10. **Payouts.** Weekly or daily? Manual bank transfer for the pilot, or RazorpayX?
11. **Support channel.** Phone, WhatsApp or in-app chat? Who staffs it, and during what hours?
12. **Business accounts.** Postpaid credit for businesses? Minimum volume? Multiple users per company?
13. **ERP scope.** What should the ERP own: fleet, accounting, inventory, HR? What data must the logistics app hand over (trips, invoices, payouts)?
14. **Packers & movers.** Keep it in the app for launch (it is UI only today), or hide it until there is a backend and crew partners?
15. **Push and SMS.** The KYC decision is in-app only for now. Should customers get SMS for assignment and OTP? MSG91 is already integrated.

---

## 6. Sources

Tier key: **A** page read in full · **B** search summary of the company's own page · **C** third-party, news or social media.

**Porter**

- [P1] Porter Enterprise FAQ (A): https://porter.in/enterprise-faq
- [P2] Porter FAQ, spot (A): https://porter.in/spot-faq
- [P3] Porter Insurance FAQ (A): https://porter.in/insurance-faq
- [P4] Porter Wallet FAQ (A): https://porter.in/porter-wallet-faq
- [P5] Porter Enterprise / API landing page (A): https://porter.in/api-integrations
- [P5b] Porter partners page (A): https://porter.in/partners
- [P5c] Porter partners page, older wording via search (B): https://porter.in/partners. Lists documents and a ₹500 registration fee; conflicts with [P5b].
- [P6] Porter iOS app listing (B): https://apps.apple.com/us/app/-/id1109398410
- [P7] Porter Packers & Movers pages (B): https://porter.in/packers-and-movers/delhi, https://porter.in/blog/move-comfortably-with-porters-house-shifting-solutions
- [P8] Porter help centre (B): https://theporter-help.freshdesk.com/support/solutions/articles/1060000149481-how-can-i-get-a-detailed-trip-fare-breakdown-or-rate-card-information-
- [P9] GrowthX case study, Porter 2W partner app (C): https://growthx.club/proof-of-work/supply-chain/porter/engagement---retention-project-----porter-2w-driver-partner-app|68629ced355e2918875840f9

**Uber**

- [U1] Uber Parcel, Mumbai (A): https://www.uber.com/in/en/b/courier-services/mumbai-maharashtra-in/
- [U2] Uber blog, Parcel 3/4-Wheeler (A): https://www.uber.com/en-IN/blog/introducing-courier-3-4wheeler
- [U3] Inc42, Courier XL launch (C): https://inc42.com/buzz/uber-to-take-on-porter-with-expansion-of-courier-service-for-large-deliveries
- [U4] Upstox, Uber India driver SOS (C): https://upstox.com/news/business-news/latest-updates/uber-india-introduces-sos-integration-instant-cash-out-and-upfront-tipping-for-million-plus-drivers/article-128650
- [U5] Angel One, Uber subscription model (C): https://www.angelone.in/news/market-updates/uber-joins-ola-rapido-with-subscription-model-to-boost-driver-retention

**Rapido**

- [R1] Rapido homepage (A): https://www.rapido.bike/
- [R2] Cashaly coupon page, and Scribd "Rapido Local" deck (C, weak): https://www.cashaly.com/store/rapido-coupons, https://www.scribd.com/presentation/483567657/Rapido-Local-pptx
- [R3] X post on Rapido 3W parcel (C, weak): https://x.com/bethalaluka/status/1896835866170904703
- [R4] Rapido delivery terms copy on Scribd (C): https://www.scribd.com/document/681200232/c2ba4fa82
- [R5] YourStory, Rapido SaaS model for autos (C): https://yourstory.com/2024/02/rapido-saas-model-auto-drivers-lifetime-zero-commission

**Ola**

- [O1] YourStory, Ola Parcel launch (C): https://yourstory.com/2023/10/ola-launches-parcel-delivery-services-electric-two-wheelers

**Borzo**

- [B1] Borzo refund and cancellation (A): https://borzodelivery.com/in/refund-and-cancellation
- [B2] Borzo COD in India (A): https://borzodelivery.com/in/cities/cash-on-delivery-in-india
- [B3] How Borzo pays couriers, 2020–21 content (A): https://borzodelivery.com/in/how-borzo-pay-couriers
- [B4] Borzo iOS app listing (A): https://apps.apple.com/in/app/id1530403049
- [B5] Borzo courier jobs, Indore (B): https://borzodelivery.com/in/courier-jobs/courier-job-in-indore
- [B6] Borzo courier payments and referral (B/C): https://borzodelivery.com/in/how-much-payment-to-collect-from-clients, https://www.hrkatha.com/news/compensation-benefits/borzos-new-referral-programme-allows-delivery-partners-to-earn-extra/
- [B7] Business Standard, Borzo and Symbo partner insurance (C): https://bsppd.business-standard.com/article/companies/borzo-symbo-join-hands-to-provide-insurance-to-over-50k-delivery-partners-123021700899_1.html

**Shadowfax**

- [S1] Inc42, Shadowfax Flash launch (C): https://inc42.com/buzz/shadowfax-ventures-into-on-demand-delivery-with-new-app-flash-to-take-on-dunzo
- [S2] Shadowfax hyperlocal page (B): https://shadowfax.in/hyperlocal

**Dunzo, Swiggy Genie, Blowhorn, Lalamove**

- [D1] YourStory, Dunzo offline (C): https://yourstory.com/2025/01/dunzo-goes-offline-investors-co-founder-departs
- [G1] Business Today, Genie offline (C): https://www.businesstoday.in/technology/news/story/swiggys-genie-service-quietly-goes-offline-in-key-cities-no-return-date-yet-474648-2025-05-04
- [G2] Entrepreneur India, Swiggy shuts Genie (C): https://india.entrepreneur.com/news-and-trends/swiggy-shuts-down-genie-to-focus-on-core-services/491167
- [BH1] Blowhorn Shopify listing, now delisted (A): https://apps.shopify.com/blowhorn
- [BH2] Blowhorn on Wikipedia (C): https://en.wikipedia.org/wiki/Blowhorn
- [L1] Business Today, Lalamove blocked in India (C): https://www.businesstoday.in/technology/news/story/chinese-lala-cannot-move-in-india-279714-2020-11-26
- [L2] Lalamove FAQ and blog, SG/PH (B): https://www.lalamove.com/en-sg/faq, https://www.lalamove.com/en-ph/blog/additional-delivery-services

**Atarashi repo evidence (read 2 December 2026)**

Baseline: statuses reflect branch `feat/api-security-msg91-razorpay` at `bf3ae5b` plus `feat/driver-verification`. Neither branch is merged to `main` yet.


- `CLAUDE.md`, `AUDIT_REPORT.md`
- `apps/api/src/routes/*`, `apps/api/src/store/memory-store.ts`, `apps/api/src/constants/pricing.ts`
- `packages/domain/src/index.js`: one pickup and one dropoff in `createBookingSchema`
- `apps/customer/src/app/index.tsx`: insurance chip ₹15 and helper fee computed client-side
- `supabase/migrations/*`: `wallet_orders` marked not applied
- `git diff main...feat/driver-verification`, including `docs/priority-1-gap-analysis.md` on that branch
