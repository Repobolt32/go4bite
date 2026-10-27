# go4bite — Open Work Tracker

Last cleaned: 2026-10-26. This file now tracks **open** work only. The previous
security findings + evidence log are preserved in git history
(`git show 7216990:todo.md`). `batch_todo.md` remains the Phase 2 bug register.

**Rules of engagement:** localhost + throwaway Supabase + Razorpay **test** keys.
Never probe a live deployment. A fix needs a server-side proof — hiding a button
or adding a client flag is not a fix.

---

## P0 — Cancelled-food handback (found live 2026-10-26)

Context: order `4be88945-6792-4e07-bb57-d96db8c5281c` (₹635, stage-3 cancel
after rider pickup). Refund ₹590 processed (Razorpay `rfnd_TsY8tO04c61bot`).
`order_returns` row `0e50b814…` is `pending`, `return_leg_earning ₹53`, rider
`715b7303…` is blocked from new offers.

- [ ] **R-1 Owner has no UI to close a food return.**
  The dashboard renders only `confirmed | preparing | ready | awaiting_pickup_otp | out_for_delivery`
  (`OwnerDashboardClient.tsx:405-407`), so a cancelled order drops out and
  `hasPendingReturn` never renders. `/admin/cancelled-orders` shows only the
  refund toggle. `confirmFoodReturn` / `forceCloseReturn` (`ownerActions.ts:1867/1899`)
  exist but are unreachable from any screen.
  **Effect:** return stays `pending` forever; rider is permanently offer-blocked.
  **Fix:** pending-returns panel on the owner dashboard + return control on the
  cancelled-orders card.

- [ ] **R-2 No handback handshake.** Rider sees only the nav card
  (`ReturnToRestaurantCard.tsx`); there is no "I handed it back" action, photo,
  or OTP. The owner physically inspects the food and clicks confirm — fine — but
  there is no audit trail of what was returned or its condition.

- [ ] **R-3 Return-handover OTP.** New feature: rider must verify the handback at
  the restaurant with an OTP (reuse the hashed + rate-limited pickup-OTP
  infrastructure, `20261022000000_pickup_otp_hashing.sql`). No return OTP exists
  today.

- [ ] **R-4 Penalty / deduction.** Force-close pays `return_leg_earning` for both
  `returned` **and** `force_closed` (`settlementActions.ts`), and the cancelled
  trip's `rider_earning` is paid regardless. A rider can keep/eat the food, wait
  20 min, get force-closed, and still be paid.
  **Add:** `Confirm returned` (normal) vs `Confirm with penalty` (reason
  required, deduct food cost from the rider payout, forfeit the return-leg
  earning, persist the deduction in the settlement ledger).

- [ ] **R-5 Force-close evidence + escalation.** Force-close needs only 20 min
  (`RETURN_FORCE_CLOSE_MINUTES`) and stores no reason/photo/notes (`notes`
  column is unused). Require a reason + evidence; suspend a rider after N
  force-closes/penalties.

- [ ] **R-6 Indefinite block.** While a return is pending the rider can log in,
  but offers are empty and `acceptOrder` rejects with "Returning an order -
  finish the handback first" (`riderActions.server.ts:337`, offers gate ~1160).
  No cron/SLA fires if the owner never acts. Decide alerting / auto-escalation.

- [ ] **R-7 Pickup OTP bypass on manual dispatch.** Pickup OTP is issued only when
  the rider taps "arrived" (`riderActions.server.ts:631`). Owner manual dispatch
  (`ownerActions.ts:225`) skips it entirely — order `4be88945…` has **0**
  `order_pickup_otps` rows and `pickup_otp_verified_at = null`.
  Decide: require OTP for manual dispatch, or write an explicit bypass flag +
  audit entry.

- [ ] **R-8 Payout rule review.** `cancelledAfterPickup` pays `rider_earning` even
  if the food is never returned. Keep paying the trip leg, but tie return-leg pay
  and penalties to the resolved return state.

- [ ] **R-9 Partial-refund UX (BUG-10 follow-up).** If the provider already
  refunded part of a payment elsewhere, the next sweep tops up the gross
  residual and closes. The customer notice should say the exact amount when a
  partial lands (today it shows the order's entitlement). No fee shortfall
  exists — Razorpay refunds are free and fees are not deducted from the refund.

---

## P1 — Payment / refund core

- [x] BUG-1..BUG-9 fixed — commit `c0f5cb0`, merged to master/main (`7f7fbd5`).
- [x] BUG-10 corrected (2026-10-26): the "fee/tax cap" was a false alarm —
  the 400s were **merchant balance insufficiency**. After the balance recovered,
  the last 1726p refund succeeded (`rfnd_TsYWbaqPO2fuFY`, payment fully
  refunded). `providerMaxRefundablePaise` and the close-with-shortfall logic are
  removed: a failed gross refund now stays `requires_refund` and retries. The
  only top-up is the provider's gross residual when an external partial refund
  landed meanwhile (cron path).
- [x] Auto-refund close-outs now set `refund_status='refunded'` (badge fix).
- [ ] Customer track page shows the **exact refund / retained amount** before
  confirming a cancellation (server-computed stage + bill math), and the
  refunded amount after cancelling and after reload.
  *Implemented but unverified — `npm run build` currently fails (see
  "Verification findings" below).*
- [ ] Owner cancelled-order cards show the **refund amount + retained amount**
  (`cancellation_refund_amount` / stage).
  *Implemented but unverified — same build failure.*
- [ ] **Uncommitted:** `src/lib/refundAmount.ts`, `src/lib/refundExecution.ts`,
  `src/lib/cancellation.ts`, `src/app/actions/ownerActions.ts`,
  `src/app/actions/trackActions.ts`, `src/components/OrderTracker.tsx`,
  `src/app/track/order/[id]/page.tsx`,
  `src/components/admin/CancelledOrdersClient.tsx`,
  `src/tests/unit/actions/ownerActions.test.ts`,
  `src/tests/unit/actions/refund-fee-cap.test.ts`,
  `src/tests/unit/actions/trackActions.cancelPreview.test.ts`,
  `src/tests/unit/components/OrderTracker.refundAmount.test.tsx`,
  `src/tests/unit/components/admin/CancelledOrdersClient.refundAmount.test.tsx`,
  `docs/refund-core-fixes-bug-report.md`; `.env` gained `CRON_SECRET`
  (gitignored).
- [ ] Live-test stage 2 (rider accepted, not dispatched). Stage 3 tested 2026-10-26.
- [ ] E2E `cod-cancel-window.spec.ts:130` asserts the late-cancel copy before
  opening the confirm panel — spec order needs fixing (product copy is correct).

---

## Verification findings — refund UI + BUG-10 (2026-10-26, STOPPED before commit)

**Verdict: do NOT commit/ship yet. Build is red; two UI edge cases are wrong.**

Passed:
- [x] Targeted unit tests: **142/142 passed** across
  `refund-fee-cap`, `trackActions.cancelPreview`,
  `OrderTracker.refundAmount`, `CancelledOrdersClient.refundAmount`,
  `ownerActions`, `refundAmount`, `cancellation`.
- [x] `npm run lint`: 0 errors (8 pre-existing warnings in unrelated files).
- [x] Real DB data: order `items` rows do contain `price` (so the preview's
  stage-2/3 math uses the same field as `cancelOrder`). Stored live amounts
  match: `fbf0277d…` stage 1 → 535/535; `4be88945…` stage 3 → 590/635
  (retained ₹45 delivery). Full-gross refund proof for BUG-10: the last
  1726p refund later succeeded (`rfnd_TsYWbaqPO2fuFY`).

Failed / open (must be fixed before ship):

- [ ] **V-1 BUILD FAILS — 4 TypeScript errors (introduced by this work).**
  - `CancelRefundPreview` declares `foodGst`, but `trackActions.ts:117` and
    `OrderTracker.tsx:170` use `keptGst`. Fix: rename to `foodGst` everywhere
    (or add `keptGst` to the interface).
  - `src/app/track/order/[id]/page.tsx:163,165` — `cancelOrder`'s return type
    is a non-discriminated union, so `res.data` is not narrowed by
    `if (res.success)`. Fix: adjust the return type or narrow with
    `'data' in res`.
  - Until fixed, `npm run build` fails; tests pass only because Vitest does
    not typecheck.

- [ ] **V-2 COD orders show a refund that does not exist.** The cancel preview
  and cancelled-card refund display never check `payment_method`. A COD order
  would show "You will get ₹X back" / "Refund: ₹X", though no money was
  collected. Latent live risk: `cancelOrder` stores `cancellation_refund_amount`
  for COD too. Fix: gate the preview/notice/card on `payment_method === 'online'`
  (or payment_status paid/requires_refund).

- [ ] **V-3 Preview can be stale at the 30s boundary.** The amount is computed
  on each 10s poll; `cancelOrder` recomputes at click time. Between 25-35s the
  shown stage 0 amount can differ from the actual stage 1 charge. Server wins
  and the UI corrects after cancelling, but the confirm copy can briefly be
  wrong. Options: compute at click, or refresh preview when opening the panel.

- [ ] **V-4 `docs/refund-core-fixes-bug-report.md` BUG-10 section is WRONG.**
  It still documents `providerMaxRefundablePaise` + close-with-shortfall, which
  was removed (balance insufficiency, not a fee cap). Rewrite before ship.

- [ ] **V-5 Perf: stage-2/3 tracking polls add one `restaurant_profile` query
  every 10s** per viewer (preview needs tax config). Consider caching the tax
  config or computing the preview only on request/open.

- [ ] **V-6 Not committed.** All changes are uncommitted; `.env` also has
  `CRON_SECRET` (gitignored). No code further until V-1..V-4 are approved.

---

## Security tracker — still open

Closed VCs (1.4, 2.2–2.8, 3.1–3.7, 4.3, 5.1–5.7, 6.2, 6.4, I3) and their full
evidence log remain in git history (`git show 7216990:todo.md`).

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
