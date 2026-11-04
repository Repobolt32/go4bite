# go4bite — Open Work Tracker

Last cleaned: 2026-10-31. Open work only. Previous security evidence log:
`git show 7216990:todo.md`. Phase 2 bug register: `batch_todo.md`.

**Rules of engagement:** localhost + throwaway Supabase + Razorpay **test** keys.
Never probe a live deployment. A fix needs a server-side proof — hiding a button
or adding a client flag is not a fix.

---

## Decisions (2026-10-29)

- **Customer URL:** print `https://go4bite.com/<slug>` on QR / visiting cards.
  Today: `302` redirect to `https://<slug>.go4bite.com/<rest>` with
  `Cache-Control: no-store`. v2 serves the path natively. Printed QR must never
  change → **slug is immutable after printing**.
- **Supabase:** one project per clone; separate Supabase accounts (free plan =
  2 active projects per org). No shared DB.
- **Vercel:** Pro required — Hobby is non-commercial only.
- **Domain:** `go4bite.com` at Hostinger; DNS access available. Wildcard
  `*.go4bite.com` needs Vercel nameservers or `_acme-challenge` delegation.
- **Trial end:** keep the DB, never delete it. Build v2 after 3–4 accepted
  trials; do not wait for 10+ customers.
- **Maps keys:** browser key restricted to `go4bite.com`, `www`,
  `*.go4bite.com`, `go4bite.vercel.app`, localhost; Maps JavaScript API only.
  Server key: Routes API only, no referrers. Quotas/budget still to set.
- **COD-only trials:** Razorpay per-restaurant KYC is the blocker; do not
  promise online pay on day 1.
- **Delivery / rider payout pricing (2026-10-30, decided to update):** slab-based
  and owner-editable — ≤2 km ₹30, >2–3.5 km ₹40, >3.5 km ₹X/km. Replaces the
  current `calculateRiderEarning` formula (delivery fee + ₹2/km dead miles).
  Open: customer-fee coupling, beyond-3.5 km exact formula, dead miles/bonus,
  batch payout (tracked in P-7).

---

## P0 — Trial launch blockers

- [ ] **T-1 Redirect app on `go4bite.com`.**
  - [ ] Point `go4bite.com` at a small Vercel project (or the template).
  - [x] Resolve first path segment → restaurant deployment; `302` +
    `Cache-Control: no-store`.
  - [x] Reserved slugs: `admin`, `api`, `track`, `checkout`, `rider`, `setup`,
    `www`, `app`, `login`, `assets`.
  - [ ] Add `*.go4bite.com` wildcard DNS + cert (Hostinger → Vercel
    nameservers, or delegate `_acme-challenge`).
  - [ ] Add `<slug>.go4bite.com` to each clone's Vercel project.
- [x] **T-2 COD forced ON for trial clones.** `clone-lib` now writes
  `NEXT_PUBLIC_ENABLE_COD=true` by default (`enableCod: false` opts out).
- [ ] **T-3 Owner order alert when the admin tab is closed.** Today the bell
  needs an open tab or Electron (`admin/layout.tsx:177-207`,
  `BellNotification.tsx:37-58`). Decide: require Electron for trials, or add
  web push/email.
- [x] **T-4 Admin password reset for the operator.** `npm run reset-password --
  <slug>` upserts `owner_credentials` (`scripts/reset-password.mjs`); running it
  against a real DB is an operator step.
- [x] **T-5 `CRON_SECRET` + admin health banner.** Health banner polls
  `/api/health` every 5 min; clone checklist covers `CRON_SECRET`. Setting the
  Vercel secret is an operator step.
- [x] **T-6 Maps/coords validation at onboarding.** Missing Maps keys or
  `0,0` coords now fail validation; both keys are required in the form.
- [x] **T-7 Printer settings.** Connection + characters/line (32/35/42/48,
  default 48) + Test Print; hardware check is operator-only.
- [x] **T-8 Location edit in Settings.** Map pin + lat/lng saved to
  `app_settings`; checkout/order/distance read DB coords with env fallback.
- [x] **T-9 Track fix: verify + commit.** Committed as `a15bab2`
  (`getRecentOrdersForSession` / `recoverOrdersByPhone`, `RecentOrdersList`,
  `TrackRecoveryForm` are in the tree).
- [x] **T-10 Commit the uncommitted batch + tag a release.** Stale: the working
  tree is committed clean; tags `v0.1.0`, `apk-latest` exist. Re-tag only if a
  new cut is needed.
- [ ] **T-11 Google Maps quotas + budget alert.** Daily cap on Maps JavaScript
  + Routes; billing budget alert. Console step.
- [x] **T-12 Terms / Privacy pages.** Placeholder pages linked from checkout;
  legal approval is pending.

---

## P1 — Trial polish (non-blocking)

- [x] **P-1 LicenseLock hides the whole menu.** `HomeClient` now keeps the menu
  browsable with a banner; checkout still shows the full lock.
- [ ] **P-2 Delivery fee slabs + hours not editable.** Hardcoded
  `src/lib/pricing.ts`; `open_time/close_time` not exposed
  (`settingsActions.ts:36-75`).
- [x] **P-3 Online pay hidden with no explanation.** Checkout + admin now show
  "Online payment is disabled" when keys are missing.
- [x] **P-4 Razorpay webhook config check.** Returns `503` with a clear config
  reason for missing secret or tenant/credential failure.
- [ ] **P-5 No customer WhatsApp/SMS confirmation.** Success page only
  (`checkout/success/page.tsx:30-45`).
- [x] **P-6 Rider APK optional.** Browser `/rider/login` documented as the
  default in `docs/DEPLOY-CHECKLIST.md`; APK needs `google-services.json` + FCM.
- [x] **P-7 Rider payout slabs (owner-editable).** Decided 2026-10-30:
  rider-only, ≤2 km ₹30, >2–3.5 km ₹40, >3.5 km per-km × total distance,
  no dead miles, no nightly bonus, batch = sum of both stops. Implemented by
  `docs/plans/2026-10-30-rider-payout-slabs-PLAN.md`.
- [ ] **P-8 Owner override for rider deliveries.** An owner cannot close a
  rider-assigned order today — `ownerActions.ts:397` refuses with
  `RIDER_SETTLES`; only the rider can, and the VC-5.2 gate refuses when the
  rider's GPS is stale/missing ("You are not at the delivery address",
  `riderActions.server.ts:32`, 200 m). Add an audited owner override
  (`delivery_override_at/by`, reuses `deliver_order`) so a rider physically at
  the door is never stuck, plus refresh `getCurrentPosition` on the Deliver tap.
- [ ] **P-9 Rider-shares-OTP pickup handover.** Current direction is
  owner-held: `PickupOtpPanel` shows the code and the rider types it into
  `TerminalView`. Flip it: the rider's app shows a pickup code and the owner
  verifies it before handover (industry pattern: StartMessaging/Zomato clones).
  No migration needed; new rider read + owner verify actions, swap both UIs,
  update vc-2.4/lifecycle/e2e tests. ~half day.

---

## P2 — Returns / payout hardening

- [ ] **R-4 Penalty / deduction.** Force-close pays `return_leg_earning` for
  `returned` and `force_closed` (`settlementActions.ts:159-165`). Add "Confirm
  with penalty" (reason required, deduct food cost, forfeit return-leg pay,
  persist in ledger).
- [ ] **R-5 Force-close evidence + escalation.** `forceCloseReturn`
  (`ownerActions.ts:1956-1987`) stores no reason/photo/notes. Require evidence;
  suspend after N force-closes.
- [ ] **R-6 Indefinite rider block.** Pending return blocks offers with no
  SLA/alert. Decide alerting / auto-escalation.
- [ ] **R-8 Payout rule review.** Cancelled-after-pickup pays `rider_earning`
  even if food is never returned; tie return-leg pay to resolved state.

---

## P3 — Security tracker

- [x] **VC-1.1** Rotate leaked keys + purge git history — INVENTORY ONLY, approval-gated.
  2026-10-27: `git log --all --full-history -- .env` is empty; only `.env.example`
  was ever committed (019ca6c, 938ac8e). Current `.env` key names inventoried
  (JWT_SECRET, CRON_SECRET, SUPABASE_SERVICE_ROLE_KEY, RAZORPAY_KEY_SECRET, …);
  no secret values printed or committed. No rotation/purge executed — nothing
  to purge from history; rotation remains the user's call.
- [x] **VC-1.2** Verify installer artifact contains no credentials.
  2026-10-27: added `.env*` to `next.config.ts` `outputFileTracingExcludes`;
  `npm run build` exit 0. `rg -il "sk_test|sk_live|rzp_(live|test)_[A-Za-z0-9]{16,}" .next`
  → no matches. Direct value scan of `.next/static` + `.next/server` for
  JWT_SECRET/CRON_SECRET/SUPABASE_SERVICE_ROLE_KEY/RAZORPAY_KEY_SECRET → NONE.
  Electron packaging ships only `electron/.next/standalone/**/*` and
  `scripts/copy-standalone.js` skips `.env*`. No `release/` or APK present.
- [x] **VC-1.3** Re-verify `.next/static` secret scan runs in CI.
  2026-10-27: added `.github/workflows/security.yml` (repo secret scan via
  `security_scan.py --scan-type secrets --fail-on-match`, build, artifact `rg`
  scan, env-audit tests). Local negative/positive: canary `sk_test_canary` in
  `src/app/scan-canary.tmp.ts` → exit 1 CRITICAL; removed → exit 0 SECURE.
  CI green: run 40465714600 (head fd1b196) PASSED — repo scan, build,
  build-output scan, env-audit. First run 40465561014 failed `npm ci`
  (electron-printer Linux prebuilt 404); workflow now installs with
  `npm ci --ignore-scripts` (Electron-only dep, unused by the web build).
- [x] **VC-4.5** Anon-key RLS/RPC probe.
  2026-10-27: `node scripts/test_db_probes.mjs` exit 0. Anon EXECUTE false for
  `settle_rider_week`, `force_close_stale_returns`, `deliver_order`;
  `order_return_otps` absent from anon grants; `rider_locations` anon grants
  `[]` (locked by 20261023000000). `db_now` grants anon EXECUTE → VC-4.5-A.
  Broad anon SELECT grants on legacy tables all have RLS enabled and
  service-role-gated policies → VC-4.5-OBS.
- [x] **VC-OPEN-1** `20261019000000_harden_dish_ratings.sql` verified applied.
  2026-10-27 live DB: `dish_ratings` relrowsecurity=true; grantees only
  postgres + service_role; `chk_app_settings_rating_threshold` present;
  `idx_dish_ratings_order_deleted` present. No `db push` needed.
- [x] **VC-OPEN-2** Rider logout offline-marking race.
  2026-10-27: handler already awaits `setRiderOnline(..., false)` before
  `logoutRider` and `router.push` (`rider/dashboard/page.tsx:340-345`).
  5 consecutive `npx vitest run src/app/rider/dashboard/page.test.tsx
  --pool=threads` runs: 28/28 each, exit 0.
- [x] Verify batch **P21/P8/P6** status.
  2026-10-27: P6 already throttled (`quote_order_ip_*`, 10/min) + license gate;
  `orderActions.quote.test.ts` + `pushSubscriptionActions.test.ts` 15/15.
  P8 ownership unit tests pass (steal/delete-scoped cases). P21 accepted risk
  (D4-2): in-memory limiter is per-instance; Redis/Upstash deferred.
- [x] **VC-4.5-A** `db_now` grants anon EXECUTE — accepted risk 2026-10-27.
  Returns only the database timestamp; no data/privilege exposure. Not
  hot-fixed per Phase 4 Task 3 Step 3.
- [x] **VC-4.5-OBS** Broad anon SELECT grants on legacy tables — accepted risk
  2026-10-27. Every listed table has RLS enabled and service-role-gated
  policies; re-audit when multi-tenant RLS lands.
- [x] **P6/P8 final-sweep unit cover** 2026-10-27: committed test files had
  lagged the shipped behavior — ported fixes to
  `orderLifecycle.test.ts` / `ownerActions.test.ts` /
  `ownerSearchDispatch.test.ts` (V-2 `refunded_amount` refund payload; R-7
  dispatch lands `awaiting_pickup_otp` with pickup OTP + route-polyline mock).
  4 files / 167 tests green; full unit suite 316 files / 2681 tests / 0 failed.
- [x] **CS-04 migration-allowlist coverage** 2026-10-27:
  `scripts/apply_migrations.mjs` allowlist was missing the three Phase 3
  migrations `20261026000000_order_refunded_amount.sql`,
  `20261026100000_return_handback_otp.sql`,
  `20261026200000_return_penalty_evidence.sql` (apply order made
  chronological). runnerCoverage test 4/4 after fix.
- [x] **VC-P4-4 / P8 manual two-rider probe** 2026-10-27 (CDP): two isolated
  browser profiles /rider/login → real UI logins (throwaway riders
  P8Probe_Rider_A/B, deleted after), each dashboard rendered its own identity
  only. Rider A's `push_subscriptions` row (seeded web token) was the only row
  and survived both live sessions untouched (no row for B, no re-ownership).
  Action-level ownership rules (save-claim other rider's token → rejection;
  delete scoped to `rider_id = session`) covered by
  `pushSubscriptionActions.test.ts` 15/15; no UI surface invokes
  delete/claim paths, so the passive-dashboard probe is the full live surface.
- [x] **E2E admin-cookie staleness (sweep 4.x)** 2026-10-27:
  `failure-path-sweep.spec.ts` signed fake admin JWTs without
  `token_version`; shared DB `admin_session_state.token_version=1` rejected
  them ("Access Denied", deterministic in both clones — not a branch bug).
  Fixed test-side: fetch current global token_version and embed it, mirroring
  the committed `cod-cancel-window.spec.ts` pattern. Sweeps 10/10 after fix.
  Same latent issue still exists in `cod-happy-path.spec.ts` /
  `batch-posthoc-merge.spec.ts` legacy `signAdminJWT` (untouched — file owns
  passing suite; revisit when those specs next run).
- [ ] **cod-happy-path smoke** — deferred per user decision 2026-10-27: COD is
  an optional delivery channel (toggle), test showed `TypeError: fetch failed`
  (outbound network flap, not a code regression; survived a solo re-run in the
  same window). Re-run the spec once e2e infra/network is stable; the
  mandated smoke set otherwise 14/15.
- [x] **Observation:** `npm run test:e2e:smoke` collects 31 tests, not 15 —
  CLI file args bypass the projects' `testIgnore`, so the three serial-global
  specs (`failure-path-sweep` / `offer-scenarios` / `discount-offer`) always
  ride along. Not a VC failure (30/31 incl. extras pass); candidate future
  cleanup of the smoke script or config testIgnore.
- [x] **SEC-1a (CRITICAL, shipped) — Guest order recovery must not mint a
  session from a phone number alone.** `recoverOrdersByPhone`
  (`trackActions.ts:294`) used to sign `customer_session('', orderIds, false)`
  after any valid 10-digit phone, so a guessed number unlocked `getOrderById`
  (address/PII), rider location, cancel + refund, help messages and ratings.
  Phone is the only identity anchor in checkout — no email is collected, so
  email verification is not a fix.
  - Shipped: lookup disabled entirely — no DB query, no order IDs, no session,
    no cookie; `/track` shows static "use the ordering device / call the
    restaurant" guidance. Cancel/help/ratings still require the original
    session cookie from the ordering device.
  - Residual: sessions minted through the old path before deploy remain valid
    until their 7-day expiry (customer JWT has no iat/epoch); no key rotation
    performed because it would log out every customer incl. active orders.
- [ ] **SEC-1b (follow-up) — Verified recovery via phone OTP.** 6-digit SMS OTP
  bound to a **server-side pending-recovery record** (never client-supplied
  phone), latest code only, 3 attempts, 5-min expiry, single use; mint a
  session scoped to the verified order IDs (≤30 min); cancel/help/ratings
  require a fresh OTP. Send 3/15 min per phone, 10/hr per IP; generic
  responses to prevent enumeration. New billable SMS API (MSG91/Twilio/…)
  needs approval; add tests for no-session-without-OTP, replay/expired code,
  and enumeration-safe response.
- [ ] **SEC-2 (IMPORTANT) — Webhook ledger drops events that fail processing.**
  `webhook_events` records only "seen" (`20261020000000_webhook_event_ledger.sql`):
  a 500 after the claim makes the Razorpay retry look like a duplicate (ACK
  200), so a refund event can be lost. Add `status` (pending/processing/
  processed/failed), `attempts`, `last_error`, `processed_at`; ACK only after
  the event is durably stored; process via a worker with retry/backoff +
  dead-letter + admin replay; extend the reconcile cron to refunds.
- [ ] **SEC-3 (LOW, hardening) — Internal helper exported from a `'use server'`
  file.** `runRefundRecovery` (`ownerActions.ts:1404`) is imported by the cron
  route; the dev build exposes an action ID (the prod manifest currently does
  not). Move the core to `src/lib/refundRecovery.ts` (`import 'server-only'`),
  keep only an admin-authenticated wrapper in `ownerActions.ts`, and add a
  static gate so `'use server'` modules cannot export internal helpers.
---

## Closed since last clean

- R-1, R-2, R-3, R-7 — `8ab80ae`.
- T-9 — `a15bab2`; T-10 — tree committed clean, tags exist.
- V-1..V-6, R-9 — `1190af6`, `3a8bc91`.
- BUG-1..BUG-10 — `c0f5cb0`, `7f7fbd5`.
- `cod-cancel-window.spec.ts` order — `added63`.

---

## Business invariants (must not weaken)

- **Money:** confirmed only with a collectable total; paid only on provider
  capture; refunded only on provider refund; COD paid only at delivery. A failed
  refund stays queued — never close an order as refunded below the entitlement.
- **Dispatch:** `out_for_delivery` requires verified pickup (or an explicit,
  audited owner bypass); `delivered` requires ownership + arrival proof; earnings
  move only with delivery or an owner-approved cancellation/return resolution.
- **Returns:** a rider with a pending handback gets no new work; only an owner
  confirm/penalty resolution clears it; a penalty deducts from payout and is
  persisted.
- **Identity/PII/Tenancy:** role-scoped tokens; no pre-accept customer PII; no
  anon PII/GPS; restaurant-specific values only via env / clone config.
