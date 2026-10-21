# go4bite — Security Findings & Fix Tracker

Scope: Next.js 16 + Supabase RLS + Razorpay + Electron + Capacitor rider APK.

Merged from the former `todo.md` findings checklist and `docs/security-attack-plan.md` (`OPERATION: BREAK-GO4BITE`). Distinct issues live in `batch_todo.md` (Phase 2 bug register).

**Rules of engagement:** run on `localhost` + a throwaway Supabase project + Razorpay **test** keys. Never probe a live deployment.

---

## Fix Priority (dependency order — do top-down)

1. **Rotate + purge secrets** (L1) — everything else is moot while `JWT_SECRET`/service keys are in git/Electron history.
2. **Redis/Upstash rate limiter** (batch P21) — kills the amplifier behind 8 other findings.
3. **Server-side COD gate** (L3.1) — direct revenue loss, 1-line fix.
4. **Signed tracking URLs + field projection** (batch P2, L4.3) — PII leak.
5. **Admin `token_version` + role/alg pinning** (batch P15, L2.2-L2.3).
6. **`deliver_order` arrival proof + GPS velocity check** (L5.2, L5.3) — payout fraud.
7. **Auth+rateLimit on `verifyPaymentSignature`**, zero-rupee guard, paise-safe rounding (L3).
8. **Upload hardening** (L6.4).
9. **Push token scoping, quoteOrder throttle, license fail-open alerting** (batch P8, P6; L5.7).

Add a `tests/unit/security/` attack-test per level (extend existing `env-audit`, `secdefPinLint`, `searchPathPins` gates).

Also: **I3** (route manual refund status through `initiateRefund`).

Note: `src/lib/razorpay.ts` and auth code require approval per AGENTS.md before changes.

---

## LEVEL 1 — Secret Archaeology (lowest skill, highest payoff)

**Goal: get `JWT_SECRET` / `service_role` key → total compromise without touching the app.**

| # | Attack | How | Expected result | Fix |
|---|--------|-----|-----------------|-----|
| 1.1 | Git history dump | `git log -p -- .env` / `git rev-list --all \| xargs git grep SUPABASE_SECRET_KEY` | Old commits + `.env` in history leak `JWT_SECRET`, `SUPABASE_SECRET_KEY`, `CRON_SECRET`, `CENTRAL_SUPABASE_SERVICE_ROLE_KEY` → forge `admin_session` cookie, bypass all RLS | Rotate **all** keys now; `git filter-repo`; add `.env` history scan to CI |
| 1.2 | Electron installer extraction | Install `release/*.nsis.exe` → read `resources/.env` | Historical builds bundled plaintext service keys (see `docs/security-audit-2026-10-09.md:22-24`) | Verify `outputFileTracingExcludes` actually excludes; rebuild installer; revoke old keys |
| 1.3 | Client bundle audit | `npm run build` → grep `.next/static` for `secret\|key\|token` | Confirms no `NEXT_PUBLIC_` secret leak (env-audit test exists — verify it runs in CI) | Keep `env-audit.test.ts` as merge gate |
| 1.4 | Onboarding JSON on disk | Compromise (or inspect) server disk: `onboarding/<slug>.json` | Contains plaintext `supabaseSecretKey` + `adminPassword` (`onboardingActions.ts:130-135`) | Stop writing secrets to disk; read from env/central DB |

---

## LEVEL 2 — Identity & Session Attacks

**Goal: become admin/rider/customer without credentials.**

| # | Attack | How | Fix |
|---|--------|-----|-----|
| 2.2 | **JWT forgery** (needs 1.1 leak) | `SignJWT({role:'admin'}).sign(JWT_SECRET)` → one secret signs admin+rider+customer (`auth.ts:5-13`) | Per-role secrets or HKDF-derived; add `iss`/`aud` |
| 2.3 | **Role confusion** | `verifyCustomerSession` (`auth.ts:134-148`) doesn't check `role` claim — rider token presented as customer session verifies signature | Check `role` in every verify fn + pin `jwtVerify(..., {algorithms:['HS256']})` (`auth.ts:35,69,115,143`) |
| 2.4 | **Pickup OTP attacks** | a) DB leak = plaintext OTPs (`order_pickup_otps.otp_code`, `riderActions.server.ts:614-621`); b) `verifyPickupOtp` has no `rateLimit` → fan out across 1000 orders in parallel | Hash OTPs at rest; `rateLimit` on verify |
| 2.5 | **Customer impersonation via order creation** | `createOrder` accepts any 10-digit phone, no OTP proof (`orderActions.ts:426-441`) → attacker gets `customer_session` bound to victim's phone | OTP-verify phone before session issuance |
| 2.6 | **Cookie hardening** | `secure` flag depends on `NODE_ENV` (`authActions.ts:113-119`); no `__Host-` prefix → subdomain shadowing on shared hosting | Always `secure:true`, `__Host-` prefix, `sameSite:'strict'` for admin |
| 2.8 | **Setup takeover/SSRF** (non-prod gated) | `provisionRestaurant` accepts arbitrary `supabaseUrl` → SSRF to `https://` metadata hosts; default `SETUP_TOKEN` in `.env` (`onboardingActions.ts:47-52`, `setupGate.ts`) | Allow-list `*.supabase.co`; hash-compare token; never accept secret key as input |

---

## LEVEL 3 — Payment & Money-Flow Attacks

**Goal: eat free, steal refunds, break the money invariants.**

| # | Attack | How | Fix |
|---|--------|-----|-----|
| 3.1 | **COD bypass (HIGH — client-only gate)** | Set `NEXT_PUBLIC_ENABLE_COD=false`, then call server action directly: `createOrder({payment_method:'cod'})` via devtools → order `confirmed`, unpaid, kitchen cooks (`orderActions.ts:376`, gate only in `CheckoutForm.tsx:28`) | Server-side check: reject `cod` when `NEXT_PUBLIC_ENABLE_COD!=='true'` |
| 3.2 | **Unauthenticated verify oracle** | `verifyPaymentSignature` (`orderActions.ts:623-793`) has no session + no rate limit → unlimited probing/enumeration of other orders' payment state | Add `verifyCustomerSession` ownership + `rateLimit` |
| 3.3 | **Zero-rupee COD order** | Admin creates `discount_percent:100` offer (allowed, `offers.ts:27-77`) + `free_delivery threshold:0` → `total_amount=0` passes `CHECK(>=0)` (`order_total_guard.sql:36`) → free confirmed COD orders | Guard `finalTotal > 0` for COD in RPC + block 100% offers |
| 3.4 | **Webhook replay/flood** | No `x-razorpay-event-id` ledger (`webhook/route.ts:9-45`); state-machine guards prevent double-credit (done right) — verify with concurrent duplicate events; flood endpoint to starve the 30/min bucket | Store event IDs, dedupe; alert on flood |
| 3.5 | **1-paise float drift DoS** | Item prices summing to ₹X.005 → `round2` vs Razorpay paise mismatch → legit payment flagged `requires_refund` (`paymentVerify.ts:44`, `billMath.ts:19`) → customer paid, order stuck | Integer paise end-to-end; tolerate ±1 paise or use banker's rounding |
| 3.6 | **Cron silence = refund black hole** | Unset `CRON_SECRET` → all 3 crons 401 forever, no alarm → `requires_refund` orders never recover (`cronAuth.ts:3-9`) | Startup assertion + alerting when crons stop succeeding |
| 3.7 | **Refund race audit** | Double-refund blocked by atomic `refund_processing` claim (`ownerActions.ts:1322-1328`) — but confirm `recoverStuckRefunds` + concurrent owner click can't interleave on a second serverless instance | Write a concurrent integration test (two parallel `initiateRefund` calls) |

---

## LEVEL 4 — Authorization, IDOR & PII

**Goal: read every customer's phone/address and rider GPS.**

| # | Attack | How | Fix |
|---|--------|-----|-----|
| 4.3 | **Rider PII over-collection** | `getOffersForRider` does `select('*')` on all unassigned orders (`riderActions.server.ts:1115-1145`) → rogue rider harvests every pending customer's phone/address | Project only offer-card fields; fetch PII post-accept |
| 4.5 | **RLS regression probe** | With anon key: `GET /rest/v1/rider_locations?select=*`, `orders`, `orders_broadcast`, `riders_tracking`, `order_pickup_otps` → all must 401/0-rows; run live `rpc execute` probes for `deliver_order`, `increment_rider_settlement`, `join_batch` as anon | Automated CI probe against staging DB (post-migration smoke) |

---

## LEVEL 5 — Business-Logic Fraud Chains

**Goal: monetize — fee evasion, payout fraud, reputation manipulation.**

| # | Attack chain | Steps | Fix |
|---|--------------|-------|-----|
| 5.1 | **Delivery-fee evasion** | Spoof `lat/lng` to within `~21m` of resto coords (`distanceActions.ts:111` proximity override) → distance 0.01 km → ₹30 slab, real address 15 km away. No geocode-vs-address verification anywhere (`orderActions.ts:201-214`) | Verify pin vs geocoded address; flag >200m mismatch; keep fee on real address |
| 5.2 | **Rider payout farm (CRITICAL chain)** | Burner customer COD orders (cheap, fee-minimized via 5.1) → accomplice rider `accept → startRiding → markOrderAsDeliveredRider` — `deliver_order` RPC (`20260509:22-28`) checks only `rider_id`+status, **no GPS/arrival proof** → earnings + `BONUS_6/10` accumulate → admin settles week (`settlementActions`) | Velocity/arrival check before `deliver_order`; require OTP always; anomaly detection on delivery cadence |
| 5.3 | **Rider GPS spoofing** | `record_rider_location` accepts any valid-range coords (`riderLocationWrite.ts:29-90`) → phantom ETA, fake proximity for dispatch | Velocity cap (reject >120 km/h deltas), map-match, distance-from-route sanity |
| 5.4 | **Kitchen DoS via order flood** | Rotate burner phones: 10/min **per phone**, no IP/global cap on `createOrder` (`orderActions.ts:338`) → hundreds of `confirmed` orders live 5-45 min before auto-cancel → staff overwhelmed | Composite IP+phone limit; per-IP global order cap; captcha at threshold |
| 5.6 | **Rating/reputation fraud** | 3 burner COD orders → 3 five-star ratings per dish (threshold default 3) → inflated scores; admin insider can drop threshold to 1 (`settingsActions.ts:50`) | Tie rating to non-refunded delivered orders; minimum spend; anomaly flags |
| 5.7 | **License/SaaS evasion (platform loss)** | Block egress to license URL → `fail_open` keeps orders flowing (`license.ts:99-113`); deploy without license env → `unconfigured` = free forever (`orderActions.ts:329-337`) | Shorter fail-open TTL; alert on persistent fail_open; hard block after N hours |

---

## LEVEL 6 — Availability, Cost & Infra Burn

| # | Attack | How | Fix |
|---|--------|-----|-----|
| 6.2 | **Global bucket DoS** | Off-Vercel, all clients share `untrusted` bucket (`clientIp.ts:20`) → 1 attacker exhausts 30/min webhook bucket → real Razorpay retries get 429 → payments stall | Require `TRUST_PROXY=1` config at startup; alert on shared-bucket saturation |
| 6.4 | **Upload abuse** | MIME from `file.type` (client-controlled), extension from filename not allowlisted → SVG/HTML polyglot into public bucket (`adminActions.ts:827-839`) | Magic-byte sniff; extension allowlist; storage bucket `allowed_mime_types`; re-encode via sharp |

---

## Additional tracked findings (from the original `todo.md`)

- [x] **I3 — `updateRefundStatus` marks refunds without touching the payment provider**
  - File: `src/app/actions/orderActions.ts` (`updateRefundStatus`, ~:985+), admin-gated
  - Description: Flips an order paid→refunded purely in the DB; no Razorpay refund call or provider-state verification. A rogue or mistaken admin can mark refunded while Razorpay still holds the customer's money.
  - Exploit: Admin (or compromised admin session) marks an order refunded to close a support ticket; funds are never returned, creating chargeback/fraud exposure. The legitimate path (`initiateRefund`) does verify provider capture, so this is an inconsistent bypass.
  - Remediation: Route the manual status change through `initiateRefund` (provider call + `refund_processing` claim), or make `updateRefundStatus` a read-only reconciliation that refuses a `refunded` transition unless a provider refund id is present.

---

## Verified Secure (no action)

- **Payments/webhook:** `src/app/api/webhook/razorpay/route.ts` verifies HMAC on the raw body with a tenant-scoped secret, enforces provider truth (`verifyProviderCapture`: status `captured` + exact paise match) before marking paid; idempotent early-returns; guarded count-checked updates; refund events reconciled. `initiateRefund` clamps to provider captured amount and atomically claims `refund_processing`. `generateRazorpayOrder` requires customer session + `orderIds` membership + phone match. `createOrder` recomputes pricing server-side (`computeOrderPricing`); SQL RPC guards the total; idempotency keys handled.
- **Crons:** `complete-stuck-orders`, `reconcile-payments`, `recover-refunds` gate on timing-safe SHA-256 `CRON_SECRET` comparison, fail-closed if unset.
- **Secrets/git:** no tracked `.env*`; history contains only `.env.example`; no hardcoded live keys in source; `.env` git-ignored. Production deps: 0 vulns.
- **Electron:** `contextIsolation:true`, `nodeIntegration:false`, `sandbox:true`; fixed preload API allowlist; packaged builds read owner-supplied `env.json` from `app.getPath('userData')`; `build.files` excludes `.env*` (verified no `.env` in `release/`); server-URL allow-list; `no-sandbox` only when unpackaged; `bell.html` uses `textContent`.
- **DB/RLS:** RLS enabled everywhere; public catalog anon-read only; PII/financial tables service-role only; views use `security_invoker` and are anon-revoked; all `SECURITY DEFINER` functions `SET search_path` + revoked from PUBLIC/anon/authenticated. Sole exception is the anon `rider_locations` read (tracked in `batch_todo.md` P1).
- **Input handling:** centralized validators (`isValidUUID/Phone/Address/Quantity/...`); explicit column allow-lists; no raw SQL interpolation (PostgREST/RPC params only); no `dangerouslySetInnerHTML`/`eval`; billable Google Routes/Matrix calls rate-limited with element caps and timeouts.

---

## Open (real)

- [ ] **1. Migration not applied to live DB** — `20261019000000_harden_dish_ratings.sql` is committed and registered in `apply_migrations.mjs`, but it was never actually run. The DB constraints/grants aren't active until someone applies it. This is a deployment step, not a code bug.

- [ ] **2. Rider logout offline-marking race** — `rider/dashboard/page.test.tsx:292`; `setRiderOnline` intermittently called 0 times (failed 2 of 4 contexts). Possibly a real product race, not just a test flake.

---

# Goal Session — Verification Criteria (TDD)

**Mode:** `/goal` + TDD. Every finding is fixed only after its VC is **RED on current code** and **GREEN after the fix**. A VC is a business-outcome assertion, not a lint/build check. Lint, typecheck and build are guardrails — they are never evidence that a finding is fixed.

**Evidence rule (important):** the status column below is a **static read of the code/migrations, not a test result**. It tells the goal session what to expect and where to look. No VC may be reported as RED or GREEN in a progress update until the exact drive has been executed against the throwaway Supabase project (or the stated artifact) and the command/test output has been pasted into the Evidence Log at the end of this file. "The code looks wrong" is a hypothesis; the RED run is the proof.

**Definition of done for one finding**

1. Write the VC as an executable test first (paths below). Run it on the untouched code and record the failure. If it already passes, the VC is wrong or the finding is stale — stop and re-scope.
2. Implement the smallest fix that turns it GREEN without weakening any existing VC.
3. Re-run the targeted test, then the Tier-2 gate (`npm run lint && npx vitest run <touched> && npm run build`).
4. Only then tick the finding.
5. Operational VCs (Level 1, live RLS, migration apply) need captured command/provider evidence in this file — a test cannot prove them.

**Test locations**

| Layer | Path |
|---|---|
| Action/unit | `src/tests/unit/security/vc-<finding>.test.ts` |
| Component | `src/tests/unit/security/vc-<finding>.test.tsx` |
| DB/RLS/integration | `src/tests/integration/security/vc-<finding>.test.ts` |
| E2E | `e2e/security/vc-<finding>.spec.ts` (only for user-visible chains) |

**Global acceptance rule:** the attacker action must fail **at the server**, not merely in the UI. Hiding a button, disabling a form, or adding a client-side flag is a FAIL even if the screen looks correct.

**Real-DB test harness rules**

- Run only against the throwaway project in `.env` (never a live deployment), with Razorpay test keys.
- Every fixture uses a unique `TAG` prefix (e.g. `E2ESEC<timestamp>`), and `afterAll` deletes every seeded row and asserts 0 leftovers.
- DB denials are confirmed with an oracle: seed the row with the service role, prove it exists, then attempt the attacker read/write with the anon/role key.
- A "denied" assertion accepts either `error !== null` or `data.length === 0`, but never a transport error (`fetch failed`) — that is test-infra failure, not proof.
- Money/identity invariants must be asserted on **rows**, not return types: read the order/rider row before and after and compare `payment_status`, `order_status`, `total_amount`, `total_earnings`, `total_deliveries`.
- Migration evidence = row in `supabase_migrations.schema_migrations` **plus** `pg_constraint` / `pg_proc` definitions **plus** a live insert/call that the DB rejects.

---

## Goal-level success criteria

The goal is complete only when all of the following are true:

- [ ] Every VC whose static read says **expected RED** is GREEN, and the RED run output is preserved in the commit/PR notes.
- [ ] Every VC marked **existing guard** still passes — no regression was introduced while fixing neighbours.
- [ ] No VC is satisfied by trusting client input (`payment_method`, `file.type`, `lat/lng`, `role`, `total_amount`, `distance_km`, `threshold`, `percent`) without server re-derivation.
- [ ] The money invariants hold: COD order total > 0; a paid order is never marked refunded without provider evidence; a rider payout is never credited without delivery proof.
- [ ] The authorization invariant holds: admin, rider and customer tokens are not interchangeable; every mutation re-checks ownership server-side.
- [ ] The PII invariant holds: a rider cannot obtain customer phone/address before accepting an order; anon cannot read PII/GPS tables.
- [ ] `npm run lint && npm run test && npm run build` pass at session end (Tier 3), with the actual output recorded.
- [ ] No secret value appears in git history, the installer, `.next/static`, or `onboarding/*.json`.

---

## LEVEL 1 — Secret archaeology

These are operational VCs. Evidence = command output / provider response, not a unit test.

| VC | Business rule | Drive | PASS | Static read (UNRUN) |
|---|---|---|---|---|
| **VC-1.1** | A leaked historical key must be worthless after remediation. | Run a history scanner (`gitleaks`/`trufflehog`) over `git rev-list --all`; then present the old `JWT_SECRET`-signed admin cookie and old service key to the deployed test project. | Scanner reports **0 live secrets**; old admin cookie → 401; old service key → 401. New keys exist only in the secret manager. | **UNRUN — action required** |
| **VC-1.2** | A shipped installer must not contain server credentials. | Install `release/*.exe`, inspect `resources/` and the asar; run the packaged app with only owner-supplied `env.json`. | No `.env` / key material in the installer; app starts from `userData/env.json`; grep for `service_role`, `JWT_SECRET`, `SUPABASE_SECRET_KEY` = 0 hits. | **UNRUN — verify artifact** |
| **VC-1.3** | Browser JavaScript must never receive a server secret. | Build, then scan `.next/static/**/*.js` for actual secret **values** (not names). | 0 hits; `env-audit` runs in CI on every merge. | **UNRUN — existing guard, re-verify** |
| **VC-1.4** | Onboarding must not write credentials to disk. | Run `provisionRestaurant` with a fake slug against the throwaway project; inspect `onboarding/<slug>.json`. | File is absent, or contains only non-secret metadata — no `adminPassword`, `supabaseSecretKey`, `supabaseUrl` credentials. The clone reads secrets from env/central DB. | **GREEN (verified TDD)** |

---

## LEVEL 2 — Identity & session

| VC | Business rule | Drive | PASS | Static read (UNRUN) |
|---|---|---|---|---|
| **VC-2.2** | One leaked secret must not mint every role; tokens must be issuer/audience scoped. | Sign `{role:'admin'}` with the customer/rider secret; replay with `iss`/`aud` from another role. | `verifyAdminSession` → false; `verifyRiderSession` → false; only the role-specific secret+claims pass. | **GREEN (verified TDD)** |
| **VC-2.3** | A token is valid only for the role it was issued for. | Put a valid **rider** JWT in `customer_session`; put a valid customer JWT in `rider_session`; present `alg:none`/`HS512`. | `verifyCustomerSession` → `{success:false}` (currently succeeds — this is the core RED); rider verify → false; non-HS256 → false. | **GREEN (verified TDD)** |
| **VC-2.4a** | A DB dump must not reveal usable pickup codes. | Issue an OTP, read `order_pickup_otps.otp_code`; verify the real code. | Stored value ≠ plaintext code (hash/salt); `verifyPickupOtp(code)` still succeeds; a wrong code still fails. | **GREEN (verified TDD)** |
| **VC-2.4b** | OTP guessing must be throttled per rider and per order. | Fire 20 wrong `verifyPickupOtp` calls in parallel/second. | After the configured budget (≤10/min), calls return a rate-limit error; no further DB attempts; the correct code is not brute-forceable across 1,000 orders. | **GREEN (verified TDD)** |
| **VC-2.5** | A session must prove phone ownership, not just claim a number. | Call `createOrder` with a victim's 10-digit phone and no OTP proof; inspect `Set-Cookie`. | No `customer_session` cookie is issued for the unproven phone; a previously issued victim session is not reused; order creation either requires proof or stays guest-only with no order binding. | **GREEN (verified TDD)** |
| **VC-2.6** | Session cookies must be unforgeable across subdomains and transport. | Invoke admin/customer login with `NODE_ENV=development`; inspect `Set-Cookie`; attempt a sibling-subdomain overwrite. | Admin cookie uses `__Host-` prefix, `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`; customer cookie at minimum `Secure` always (not NODE_ENV-gated). A sibling subdomain cannot set/override the admin cookie. | **GREEN (verified TDD)** |
| **VC-2.8** | Setup must not be usable as an SSRF pivot or with a default token. | Call `provisionRestaurant` with `supabaseUrl=https://169.254.169.254/latest/meta-data`, `http://localhost:5432`, and the documented default token. | Rejected **before** any network call (`createClient`/`fetch` spy not called); only `https://<project>.supabase.co` accepted; token comparison is constant-time; default/empty token rejected. | **GREEN (verified TDD)** |

---

## LEVEL 3 — Payments & money flow

| VC | Business rule | Drive | PASS | Static read (UNRUN) |
|---|---|---|---|---|
| **VC-3.1** | COD exists only when the deployment enables it, enforced server-side. | Set `NEXT_PUBLIC_ENABLE_COD` unset/`false`; call `createOrder({payment_method:'cod'})` directly (not via UI). | `{success:false}` with a "cash on delivery unavailable" error; `create_order_with_items` RPC is never called; no `orders` row exists. | **GREEN (verified TDD)** |
| **VC-3.2** | Payment verification is not an anonymous oracle. | Call `verifyPaymentSignature` with no cookie; then with a customer session that does not contain the target order; then 11 times/minute. | First two return `Unauthorized`/`not your order` before provider lookup; the 11th is throttled. No order/payment state is disclosed. | **GREEN (verified TDD)** |
| **VC-3.3** | A confirmed order must never have a zero collectable total. | Create a 100% discount + free-delivery offer, then place a COD order. | `validateOfferConfig` rejects 100% (or the COD path rejects), and `finalTotal <= 0` is refused; no `confirmed` zero-rupee order exists. | **GREEN (verified TDD)** |
| **VC-3.4** | The same provider event must be applied at most once, even concurrently. | POST the same `payment.captured` body + `x-razorpay-event-id` twice in parallel; then repeat serial. | Exactly one paid transition / one revenue increment; second response is an idempotent 200; event ledger has 1 row; concurrent duplicate does not double-credit. | **GREEN (verified TDD)** |
| **VC-3.5** | The amount the customer pays and the amount the server expects are the same integer paise. | Price vector summing to `₹X.005` (e.g. 100.005); run pricing → `verifyProviderCapture` with the provider's rounded amount. | DB total, Razorpay order amount, and expected paise are identical (`10001` for the vector); capture check passes; order is not parked in `requires_refund`. No `round2` vs `Math.round` split. | **GREEN (verified TDD)** |
| **VC-3.6** | A missing cron secret must alarm, never silently black-hole refunds. | Start with `CRON_SECRET` unset; run a cron; check health/alert output; then configure it and process a `requires_refund` order. | Unset → explicit configuration error + alert/health `degraded` (not a silent 401 loop); configured → `recover-refunds` moves the order to a terminal refund state within one run. | **GREEN (verified TDD)** |
| **VC-3.7** | Two refund attempts must still produce one provider refund. | Call `initiateRefund` twice in parallel on the same paid order (two server instances if available). | Exactly one `payments.refund` call; one success, one "already in progress"; final DB `refunded`; provider `amount_refunded` equals the DB amount once. | **GREEN (verified TDD)** |

---

## LEVEL 4 — Authorization, IDOR & PII

| VC | Business rule | Drive | PASS | Static read (UNRUN) |
|---|---|---|---|---|
| **VC-4.3** | A rider sees only what is needed to decide to accept; customer PII comes after acceptance. | Call `getOffersForRider` as an online rider with pending candidates; enumerate returned keys. | Every offer object's keys ⊆ the offer-card allowlist (`id`, `distance_km`, `duration_seconds`, `order_status`, `prep_deadline`, `created_at`, coarse pickup area). No `customer_name`, `customer_phone`, `delivery_address`, `items`, notes, or `razorpay_*`. Full detail is fetchable only after `acceptOrder` succeeds. | **GREEN (verified TDD)** |
| **VC-4.5** | Anon key must not read PII/GPS or execute privileged RPCs. | Against the throwaway DB with the anon key: `GET /rest/v1/{rider_locations,orders,orders_broadcast,riders_tracking,order_pickup_otps}?select=*`; `POST /rest/v1/rpc/{deliver_order,increment_rider_settlement,join_batch}`. | Every table read returns 0 rows or 401; every RPC returns permission denied; no row counts leak. The known `rider_locations` anon-read exception must be gone. | **UNRUN — expected partial RED** |

---

## LEVEL 5 — Business-logic fraud

| VC | Business rule | Drive | PASS | Static read (UNRUN) |
|---|---|---|---|---|
| **VC-5.1** | The fee follows the real delivery address, not a spoofed pin. | Place an order whose address geocodes 15 km away but whose pin is ~20 m from the restaurant; run `computeOrderPricing`. | Pin/address mismatch >200 m is flagged and the fee is computed from the verified address distance (₹ slab for ~15 km), not the 0.01 km proximity override; a mismatched order is not silently accepted at the cheap slab. | **GREEN (verified TDD)** |
| **VC-5.2** | Earnings require proof of delivery, not just a status flag. | Accomplice rider: accept → start → call `markOrderAsDeliveredRider`/`deliver_order` with no GPS arrival proof and/or no pickup OTP. | Delivery is refused; order stays `out_for_delivery`; `riders.total_deliveries` and `total_earnings` are unchanged; no `BONUS_6/10` progress. A genuine arrival (GPS within tolerance + OTP) still succeeds. | **GREEN (verified TDD)** |
| **VC-5.3** | A rider cannot teleport or fabricate a location history. | Send two `recordRiderLocation`/`updateLocation` pings 60 s apart implying >120 km/h (e.g. 3 km jump), or ping from outside the route corridor. | The spoofed ping is rejected/ignored; the last trusted location and ETA stay unchanged; legitimate ≤120 km/h pings still update. | **GREEN (verified TDD)** |
| **VC-5.4** | Order flooding is capped per IP and globally, not per phone only. | Fire 11 `createOrder` calls in a minute from one IP with 11 different burner phones. | The per-IP cap blocks the surplus (and no order rows are created for blocked calls); a legitimate second household on the same IP within the cap still orders. Captcha/challenge appears at threshold. | **GREEN (verified TDD)** |
| **VC-5.6** | Reputation counts only real, settled deliveries. | Submit ratings from three burner COD orders that were cancelled/refunded/never delivered; then set the rating threshold to 1 as admin. | Ratings without a delivered, non-refunded order owned by the session are rejected; cancelled/refunded orders do not move dish scores; threshold < configured minimum is rejected server-side. | **GREEN (verified TDD)** |
| **VC-5.7** | License enforcement fails safe, not free-forever. | Block egress to the license URL for N hours; deploy with license env unset. | `fail_open` is bounded (short TTL + alert); after the policy window orders are refused with a clear message; `unconfigured` is not treated as unlimited in production. No silent indefinite free service. | **GREEN (verified TDD)** |

---

## LEVEL 6 — Availability & infra

| VC | Business rule | Drive | PASS | Static read (UNRUN) |
|---|---|---|---|---|
| **VC-6.2** | Off-platform deployments must not silently collapse every client into one attacker-controlled bucket. | Start production-mode off Vercel with `TRUST_PROXY` unset; call the webhook 31×. | Startup/config check refuses or marks health `degraded` with an actionable error; when `TRUST_PROXY=1` and trusted IP headers exist, a trusted client gets its own bucket and spoofed `x-forwarded-for` does not change it. | **GREEN (verified TDD)** |
| **VC-6.4** | Uploaded content must be a real raster image, judged by bytes. | Upload: (a) `%PDF` bytes labelled `image/png`; (b) an SVG/HTML polyglot; (c) filename `x.svg`/`x.html`; (d) valid PNG. | (a)–(c) rejected before storage; (d) stored with a server-derived `image/png`; public URL does not serve `text/html`; extension comes from the allowlist, not the filename. | **GREEN (verified TDD)** |

---

## Additional tracked findings

### VC-I3 — Manual refund cannot lie about provider state

**Rule:** DB `payment_status='refunded'` is allowed only when the provider confirms a refund.

- **Drive:** call `updateRefundStatus(orderId,'refunded')` on a paid Razorpay order with a mocked provider whose `amount_refunded=0`.
- **PASS:** either the call delegates to `initiateRefund` (provider `payments.refund` called once, DB updated after success), or it refuses the transition because no provider refund id/evidence exists. DB never says `refunded` while the provider says `amount_refunded=0`.
- **FAIL:** DB flips to `refunded` with zero provider calls — today's behavior.
- **Status: GREEN (verified TDD).**

### VC-OPEN-1 — The hardening migration is actually live

**Rule:** a committed migration is not a fix until the database enforces it.

- **Drive:** on the throwaway/staging DB, query `supabase_migrations.schema_migrations` for `20261019000000`; inspect the dish-rating constraints; then attempt a rating that violates the new threshold.
- **PASS:** version is recorded, the constraint exists, and the violating INSERT is rejected by the DB (not just by app code).
- **Status: UNRUN — expected RED (deployment step).**

### VC-OPEN-2 — Logout reliably marks the rider offline

**Rule:** after logout/unmount, dispatch must not treat the rider as online.

- **Drive:** render the rider dashboard, go offline, trigger logout, unmount; repeat the 4 contexts that previously flaked; assert `setRiderOnline(token, riderId, false)` and the persisted `riders.is_online=false`.
- **PASS:** exactly one offline transition completes in every context; a rider who logs back in is online only after the explicit online call.
- **Status: UNRUN — reported intermittent.**

---

## Business invariants that no VC may weaken

- **Money:** an order is `confirmed` only with a collectable total; `paid` only after provider capture; `refunded` only after provider refund; COD is `paid` only at delivery.
- **Dispatch:** `out_for_delivery` requires a verified pickup; `delivered` requires rider ownership + arrival proof; earnings move only with `delivered`.
- **Identity:** role is part of the verified claim; sessions are per-role; revocation (`token_version`) is checked on every request.
- **PII:** no customer phone/address to a rider pre-accept; no anon read of orders/GPS/OTP; admin-only actions re-verify admin server-side.
- **Tenancy:** no restaurant-specific values in code/tests/migrations; clone data stays in env / `docs/clone-config.sql`.
- **Failure mode:** unknown/unavailable security dependencies fail closed for money and identity; license may fail open only within a bounded, alerted window.

## Stop conditions (do not fake GREEN)

- A VC that passes on the untouched code → mark the finding stale and investigate, do not "fix" it.
- A test that only asserts a UI element is hidden → reject; re-drive the server action directly.
- A mock-only proof for a DB invariant → replace with an integration test against the throwaway Supabase.
- A fix that requires weakening `src/lib/razorpay.ts` or auth code → stop for approval per AGENTS.md.

---

## Evidence Log (fill during the goal session)

No VC is GREEN until its actual output is pasted here. One row per executed VC.

| VC | Command / test | Actual output (trimmed) | Verdict | Date |
|---|---|---|---|---|
| **VC-3.1** | `npx vitest run src/tests/unit/security/vc-3.1-cod-gate.test.ts` | `RED: expected true to be false (res.success was true without env flag). GREEN: ✓ rejects COD order when NEXT_PUBLIC_ENABLE_COD is unset or false (588ms), ✓ allows COD order when NEXT_PUBLIC_ENABLE_COD is true. Test Files: 1 passed, Tests: 2 passed` | **PASS** | 2026-10-19 |
| **VC-4.3** | `npx vitest run src/tests/unit/security/vc-4.3-rider-pii.test.ts` | `RED: expected offer to not have property "customer_name", received "Alice Victim". GREEN: ✓ projects only offer-card allowlist fields and strips all customer PII pre-acceptance (319ms). Test Files: 1 passed, Tests: 1 passed` | **PASS** | 2026-10-19 |
| **VC-2.3** | `npx vitest run src/tests/unit/security/vc-2.3-role-confusion.test.ts` | `RED: rider JWT accepted as customer_session (true), customer JWT accepted as rider_session (true), HS512 accepted (true). GREEN: all 3 rejected ({ success: false }), HS256 pinned. Test Files: 1 passed, Tests: 3 passed` | **PASS** | 2026-10-19 |
| **VC-2.6** | `npx vitest run src/tests/unit/security/vc-2.6-cookie-hardening.test.ts` | `RED: cookie name admin_session without __Host- prefix, secure: false in development, sameSite: lax. GREEN: __Host-admin_session with secure: true, sameSite: strict, path: /; logout clears both; customer_session secure: true always. Test Files: 1 passed, Tests: 2 passed` | **PASS** | 2026-10-19 |
| **VC-I3** | `npx vitest run src/tests/unit/security/vc-i3-refund-integrity.test.ts` | `RED: AssertionError: expected "vi.fn()" to be called with arguments: [ 'order-uuid-1' ], Number of calls: 0. GREEN: ✓ routes status="refunded" through initiateRefund for paid online orders and does not flip to refunded with 0 provider calls, ✓ fails and refuses to mark DB refunded when initiateRefund fails, ✓ allows COD orders to update refund status without calling initiateRefund. Test Files: 1 passed, Tests: 3 passed` | **PASS** | 2026-10-19 |
| **VC-1.4** | `npx vitest run src/tests/unit/security/vc-1.4-onboarding-disk.test.ts` | `RED: AssertionError: expected 'super-secret-admin-password' to be undefined. GREEN: ✓ ensures onboarding/<slug>.json does NOT contain adminPassword, supabaseSecretKey, or credentials (33ms). Test Files: 1 passed, Tests: 1 passed` | **PASS** | 2026-10-19 |
| **VC-2.8** | `npx vitest run src/tests/unit/security/vc-2.8-setup-ssrf.test.ts` | `RED: rejects AWS metadata IP (false vs true), rejects arbitrary third-party domain (false vs true), rejects default tokens (false vs true). GREEN: all 4 passed; metadata IP, localhost/http, and attacker domains blocked before network calls; default/insecure tokens rejected with constant-time SHA256 timingSafeEqual. Test Files: 1 passed, Tests: 4 passed` | **PASS** | 2026-10-19 |
| **VC-3.2** | `npx vitest run src/tests/unit/security/vc-3.2-verify-oracle.test.ts` | `RED: unauthenticated call reached the provider path ("Payment verification failed"); non-owner session proceeded to provider lookup; 11th call not throttled. GREEN: ✓ rejects unauthenticated caller with Unauthorized, ✓ rejects caller whose customer session does not own the order, ✓ throttles >10 calls/min. Added verifyCustomerSession + rateLimit + orderIds/phone ownership before provider. Test Files: 1 passed, Tests: 3 passed. Regression: orderActions.test.ts 83/83 passed (mocks updated for customer_phone + per-order session ids).` | **PASS** | 2026-10-19 |
| **VC-3.3** | `npx vitest run src/tests/unit/security/vc-3.3-zero-rupee-order.test.ts` | `RED: validateOfferConfig accepted percent=100 (true vs false); createOrder with a zero-priced cart returned "Internal Server Error". GREEN: ✓ rejects 100% discount offer, ✓ refuses zero-total order before RPC. Added percent>=100 rejection + subtotal/final-total > 0 guards. Test Files: 1 passed, Tests: 2 passed. Regression: offers.test.ts + orderActions.test.ts passed (277 total across 4 files).` | **PASS** | 2026-10-19 |
| **VC-3.4** | `npx vitest run src/tests/unit/security/vc-3.4-webhook-replay.test.ts` | `RED: all 3 RED — serial duplicate applied the paid transition twice; ledger rpc error returned 200 instead of 500; concurrent duplicates double-updated. GREEN: ✓ applies a serial duplicate exactly once and returns idempotent 200, ✓ fails closed with 500 when the ledger RPC errors, ✓ applies concurrent duplicates exactly once. Added webhook_events ledger + SECURITY DEFINER claim_webhook_event RPC + claimWebhookEvent helper wired into the razorpay webhook route. Test Files: 1 passed, Tests: 3 passed. Regression: api/webhook/razorpay/route.test.ts + actions/money-failure-repros.test.ts passed (44 tests, 3 files).` | **PASS** | 2026-10-19 |
| **VC-3.5** | `npx vitest run src/tests/unit/security/vc-3.5-integer-paise.test.ts src/tests/unit/actions/orderActions.test.ts` | `RED: toPaise is not a function (canonical helper absent); the wiring test's ₹1.005 total was billed as Math.round(1.005*100)=100 paise while round2/ NUMERIC(10,2) yields 101 — the 1-paise drift. GREEN: ✓ rounds half-up on the decimal value, ✓ never splits displayed rupees from billed paise, ✓ ₹100.005 vector → DB total/RP amount/expected paise all 10001 + capture passes, ✓ legitimate half-paise capture not flagged, ✓ truncated legacy amount still flagged. Added toPaise/fromPaise to billMath; normalised computeOrderPricing total to integer paise; replaced Math.round(total*100) with toPaise in generateRazorpayOrder, verifyPaymentSignature, the razorpay webhook, and reconcile-payments cron. Test Files: 2 passed, Tests: 89 passed. Regression: api/webhook/razorpay + money-failure-repros (41) and cron/reconcile-payments + billMath + offers (202) all passed; eslint clean.` | **PASS** | 2026-10-19 |
| **VC-3.6** | `npx vitest run src/tests/unit/security/vc-3.6-cron-secret-failclosed.test.ts src/tests/unit/api/cron` | `RED: /api/health module missing (import error) and recover-refunds returned 401 for an unset CRON_SECRET — indistinguishable from a wrong secret. GREEN: ✓ unconfigured secret → 503 configuration error (not 401), ✓ wrong secret still 401 when configured, ✓ health reports degraded when unset, ✓ GET /api/health → 503 degraded/200 ok, ✓ recover-refunds 503 + explicit CRON_SECRET error when unset, ✓ sweep runs once configured. Added checkCronAuth (503 config error path) + getCronConfigStatus + /api/health; wired into recover-refunds, complete-stuck-orders and reconcile-payments. Test Files: 4 passed, Tests: 26 passed. Updated existing cron tests that asserted 401 for a missing secret.` | **PASS** | 2026-10-19 |
| **VC-5.1** | `npx vitest run src/tests/unit/security/vc-5.1-delivery-fee-evasion.test.ts` | `RED: spoofed 0.01 km pin priced at 0.01 km/₹30 instead of the 15 km address; unverifiable cheap pin still accepted. GREEN: ✓ 0.01 km pin + 15 km address → distance_km 15 / fee ₹120 (never the cheat slab), ✓ honest 0.02 km address keeps ₹30, ✓ unverifiable suspicious pin fails closed. Added getGoogleMapsRouteDataForAddress (reuses the existing computeRoutes endpoint/SKU with an address waypoint — no new billable integration) and a PROXIMITY_PIN_KM/ADDRESS_MISMATCH_KM guard in computeOrderPricing that re-prices from the verified address and warns. Test Files: 1 passed, Tests: 3 passed. Regression: failure-path-sweep + bug-038-045 + task3-customer-session + full actions/security unit run 919 tests (7 pre-existing auth/ownership test fixtures repaired for role + customer_phone/orderIds); eslint + tsc clean.` | **PASS** | 2026-10-19 |
| **VC-5.2** | `npx vitest run src/tests/unit/security/vc-5.2-delivery-proof.test.ts src/tests/unit/actions/orderLifecycle.test.ts src/tests/unit/actions/riderActions.test.ts` | `RED: rider 1.5 km from the delivery pin was still credited ('success' instead of 'You are not at the delivery address'); an order with no pickup OTP proof was delivered. GREEN: ✓ GPS far from destination refused and deliver_order RPC not called, ✓ missing pickup_otp_verified_at refused, ✓ genuine GPS-within-200m + OTP delivery succeeds and calls deliver_order with the earning. Added durable orders.pickup_otp_verified_at (set by verifyPickupOtp, backfilled in migration), a 200 m haversine arrival check against riders.current_location, and a pickup-proof predicate inside the SECURITY DEFINER deliver_order RPC so earnings cannot be credited via a bare RPC call. Test Files: 3 passed, Tests: 167 passed. eslint + tsc clean.` | **PASS** | 2026-10-19 |
| **VC-5.3** | `npx vitest run src/tests/unit/security/vc-5.3-gps-velocity.test.ts src/tests/unit/lib/riderLocationWrite.test.ts src/tests/unit/api/riderLocationRoute.test.ts` | `RED: a 2.02 km ping in 60 s (~121 km/h) was accepted and written, overwriting riders.current_location and the order ETA. GREEN: ✓ >120 km/h ping refused (rejected:true, no record_rider_location RPC → location/ETA unchanged), ✓ legitimate ≤120 km/h ping still writes, ✓ first ping with no trusted previous location still writes. recordRiderLocation now reads riders.current_location + location_updated_at before writing and rejects impossible travel (>120 km/h, plus >50 m with zero elapsed time); /api/rider/location maps rejections to 400 instead of 500. Test Files: 3 passed, Tests: 14 passed. eslint + tsc clean.` | **PASS** | 2026-10-19 |
| **VC-5.4** | `npx vitest run src/tests/unit/security/vc-5.4-order-ip-rate-limit.test.ts` | `RED: the 11th call from the same IP (new burner phone) reached pricing ("Invalid menu items") instead of being capped. GREEN: ✓ 10 calls from one IP with 10 different phones pass, the 11th is refused before any DB access (no order rows/RPC), ✓ a different IP is not blocked after another IP hits its cap. Added an IP bucket (getClientIp → x-real-ip/cf-connecting-ip when VERCEL/TRUST_PROXY is trusted) alongside the existing per-phone bucket; both are checked before pricing/writes. Test Files: 1 passed, Tests: 2 passed. Regression: orderActions + failure-path-sweep + money-failure-repros + bug-038-045 + vc-3.3 + task2-auth-razorpay-guard + open-bugs-t006-t019 (122 tests) passed. NOTE: no captcha provider exists in the app; the threshold response is an explicit 1-minute refusal (challenge UI would require a new third-party integration).` | **PASS** | 2026-10-19 |
| **VC-5.6** | `npx vitest run src/tests/unit/security/vc-5.6-rating-reputation-fraud.test.ts src/tests/unit/actions/submitDishRatings.test.ts src/tests/unit/actions/submitDishRatings.idempotency.test.ts` | `RED: a delivered order with refund_status='refunded' (and payment_status='refunded', and refund_status='pending') still accepted a 5-star rating and upserted dish_ratings. GREEN: ✓ delivered+refunded rejected, ✓ payment refunded with stale refund_status rejected, ✓ refund pending/requires_refund rejected, ✓ cancelled rejected, ✓ settled paid delivery still accepted, ✓ admin threshold 0 rejected server-side. submitDishRatings now selects payment_status/refund_status and refuses any refunded or in-flight-refund order before the upsert; ownership + delivered checks were already present. Test Files: 5 passed, Tests: 21 passed (incl. read/idempotency/prompt regressions). eslint + tsc clean.` | **PASS** | 2026-10-19 |
| **VC-5.7** | `npx vitest run src/tests/unit/security/vc-5.7-license-failopen.test.ts src/tests/unit/lib/license.test.ts src/tests/unit/actions/licenseActions.test.ts src/tests/unit/actions/orderActions.test.ts` | `RED: 2 failed — after 3 min of blocked egress (LICENSE_FAIL_OPEN_MAX_MS=2min) the state was still fail_open (orders still allowed), and production with license env unset returned unconfigured (unlimited). GREEN: ✓ stays fail_open inside the budget then locks once exhausted (with [license][ALERT] fail-open-budget log), ✓ a successful check resets the budget, ✓ production+unconfigured → locked with an actionable alert and no fetch, ✓ dev/test unconfigured stays non-blocking, ✓ LICENSE_ALLOW_UNCONFIGURED=true escape hatch. Added a 6h default fail-open budget (env override), reset on recovery, production fail-closed unconfigured path, and orderActions now fails closed in production if the license check throws. Test Files: 4 passed, Tests: 120 passed. eslint + tsc clean.` | **PASS** | 2026-10-19 |
| **VC-6.2** | `npx vitest run src/tests/unit/security/vc-6.2-trust-proxy.test.ts src/tests/unit/lib/clientIp.test.ts src/tests/unit/api/webhook/razorpay/route.test.ts` | `RED: 5 failed — getClientIpConfigStatus missing, /api/health returned 200 ok off-Vercel+TRUST_PROXY-unset, no startup alert. GREEN: ✓ off-Vercel production without TRUST_PROXY flagged degraded with actionable TRUST_PROXY guidance, ✓ /api/health → 503 checks.ipBuckets.degraded, ✓ instrumentation register() logs [startup][ALERT], ✓ TRUST_PROXY=1 trusts x-real-ip and ignores rotating x-forwarded-for (distinct trusted clients keep distinct buckets), ✓ 31 webhook calls from one trusted IP with rotating x-forwarded-for pass calls 1–30 and get 429 on 31 (another IP unaffected), ✓ Vercel trusted without TRUST_PROXY. Added getClientIpConfigStatus + src/instrumentation.ts register() + health ipBuckets check. Test Files: 3 passed, Tests: 47 passed. eslint + tsc clean.` | **PASS** | 2026-10-19 |
| **VC-6.4** | `npx vitest run src/tests/unit/security/vc-6.4-upload-magic-bytes.test.ts src/tests/unit/actions/adminActions.test.ts src/tests/unit/components/admin/MenuManagementClient.test.tsx` | `RED: detectImageType module missing; (after adding the detector, pre-wiring) a %PDF labelled image/png would have been stored with contentType image/png and the client filename extension. GREEN: ✓ only PNG/JPEG/WebP/AVIF signatures detected (PDF/SVG/HTML → null), ✓ %PDF labelled image/png rejected before storage, ✓ SVG/HTML polyglots rejected, ✓ x.svg/x.html filenames rejected even with valid raster bytes, ✓ valid PNG stored with server-derived image/png + .png path, ✓ JPEG bytes stored as image/jpeg/.jpg regardless of declared type. uploadDishImage now validates the filename allowlist, detects the real raster type from magic bytes, and uses the detected type/extension for storage contentType. Test Files: 3 passed, Tests: 119 passed. eslint + tsc clean.` | **PASS** | 2026-10-19 |
| **VC-2.2** | `npx vitest run src/tests/unit/security/vc-2.2-jwt-scoping.test.ts src/tests/unit/security/ src/tests/unit/lib/riderTokenEpoch.test.ts src/tests/unit/lib/auth-env.test.ts` | `RED: 2 failed — a correctly scoped admin token signed with JWT_ADMIN_SECRET was rejected (single-secret verifier), while a legacy raw-master admin token was still accepted in production. GREEN: ✓ admin token with the admin secret + iss=go4bite/aud=go4bite:admin accepted, ✓ admin token signed with customer or rider secret rejected, ✓ customer token replayed with admin aud or foreign issuer rejected, ✓ customer sign/verify round-trip works, ✓ rider token signed with customer secret rejected while signRiderSession round-trip succeeds, ✓ legacy raw-master token refused in production. auth.ts now derives a distinct HS256 key per role (JWT_ADMIN_SECRET/JWT_RIDER_SECRET/JWT_CUSTOMER_SECRET override, else HKDF from JWT_SECRET), scopes every token with iss=go4bite + role aud, and only honours unscoped raw-master tokens outside production (dev/e2e) for one-time migration. Test Files: 27 passed, Tests: 108 passed; full unit/actions run 861/862 then fixed the SignJWT test double (setIssuer/setAudience). eslint + tsc clean.` | **PASS** | 2026-10-19 |
| **VC-2.4a** | `npx vitest run src/tests/unit/security/vc-2.4-pickup-otp-hardening.test.ts src/tests/unit/actions/pickupOtpActions.test.ts src/tests/unit/actions/ownerPickupOtp.test.ts` | `RED: hashPickupOtp/decryptPickupOtp absent; issuance wrote the plaintext code. GREEN: ✓ issuance stores otp_code = HMAC-SHA256(orderId:code) (64 hex, never plaintext) plus an AES-256-GCM sealed otp_code_enc, ✓ verify accepts the real code against the hash and rejects a wrong one without changing the order, ✓ legacy plaintext rows still verify during rollout, ✓ owner panel decrypts the sealed copy (legacy plaintext fallback retained). verifyPickupOtp compares hashed rows with a keyed timing-safe HMAC; getOrderPickupOtp decrypts server-side. New migration 20261022000000_pickup_otp_hashing.sql adds otp_code_enc; registered in apply_migrations; DB types updated; E2E reads the code from the owner panel instead of the DB. Test Files: 5 passed, Tests: 22 passed. eslint + tsc clean.` | **PASS** | 2026-10-19 |
| **VC-2.4b** | `npx vitest run src/tests/unit/security/vc-2.4-pickup-otp-hardening.test.ts` | `RED: 20 wrong guesses were never throttled (each one performed DB reads). GREEN: ✓ after 10 attempts for one order/rider the 11th returns "Too many pickup code attempts" before any DB call, ✓ rotating order ids with the same rider is likewise capped per rider before DB access. Added per-order and per-rider rateLimit(10/min) checks in verifyPickupOtp before verifyRiderExists/DB reads, on top of the existing 3-attempt row lockout. Test Files: 1 passed, Tests: 2 passed (part of the 5-test VC-2.4a/b file). eslint + tsc clean.` | **PASS** | 2026-10-19 |
| **VC-2.5** | `npx vitest run src/tests/unit/security/vc-2.5-phone-proof.test.ts src/tests/unit/actions/orderActions.test.ts src/tests/unit/actions/orderLifecycle.test.ts src/tests/unit/actions/submitDishRatings.test.ts src/tests/unit/actions/trackActions.test.ts src/tests/unit/security/vc-2.2-jwt-scoping.test.ts` | `RED: 4/4 failed — createOrder bound the cookie to the unproven victim phone (expected '' got '9876543210'), an unverified session claiming the victim phone was carried forward, phoneVerified was absent, and a legacy (no-claim) token was treated as trusted. GREEN: ✓ createOrder with an unproven phone issues a guest session (phone:'', phoneVerified:false) that only carries the new orderId, ✓ an old unverified victim-phone session is not extended and its prior orderIds are discarded, ✓ a previously verified session for the same phone is preserved with both orderIds, ✓ tokens minted before this change default to phoneVerified:false. Added the phone_verified claim + signCustomerSession(..., phoneVerified) and customerSessionAllowsOrder() capability helper; createOrder no longer stores an unproven phone; payment generation/verification, cancel/help and ratings authorize by signed orderId (phone compared only when verified); the track list pins a proven phone to its number and lets guest sessions use their orderIds. No SMS/OTP provider exists, so unproven flows are guest-only as the pass criteria allow. Test Files: 6 passed, Tests: 161 passed; full unit suite 2506 passed. Fixed two gates surfaced by the full run: template-drift (forbidden literal in older VC-1.4/VC-2.8 tests → +15550100001) and the embedded-postgres Windows dist extraction (environment, not product code). eslint + tsc clean.` | **PASS** | 2026-10-19 |
| **VC-3.7** | `npx vitest run src/tests/unit/security/vc-3.7-refund-race.test.ts src/tests/unit/security/vc-i3-refund-integrity.test.ts src/tests/unit/actions/initiateRefundAmount.test.ts src/tests/unit/actions/ownerActions.test.ts` | `RED (mutation proof): with the atomic claim made non-atomic, two parallel initiateRefund calls both won and both refunded (2 successes). GREEN (existing guard re-verified): two parallel calls on one paid order → exactly one success + one "Refund already in progress or completed", exactly one payments.refund call for 24000 paise, provider amount_refunded = 24000 once, final DB payment_status='refunded'. The guard is the conditional update `.update({payment_status:'refund_processing'}).eq('id').in(['paid','requires_refund']).select().single()` claimed before the provider call, plus F21 provider-state recovery on thrown refunds. Test Files: 4 passed, Tests: 102 passed. eslint + tsc clean.` | **PASS** | 2026-10-19 |
| **Gate** | `npm run verify:predeploy` (HEAD `2217787` + uncommitted E2E fixes) | `lint: 0 errors, 8 warnings; Vitest: 299 passed files / 2557 passed tests, 13 skipped (301 files); build: Compiled successfully; Playwright: 87 passed, 0 skipped, 0 failed, 0 did not run (14.7m). Full scope: Razorpay test keys in gitignored `.env.e2e` (razorpay-csp ×2 + state-ux-repros ×2 now run), rider-trip-sim against an instrumented server on :3010 (RIDER_TRIP_SIM_URL + FETCH_TAP_LOG), capacitor-cart sees >=3 available menu items. Owner `owner_credentials` hash aligned with `.env` ADMIN_PASSWORD by explicit user approval (old row backed up to /tmp/owner-credentials-backup.json); admin token epoch left at 0.` | **PASS** | 2026-10-20 |
