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

- [ ] **VC-1.1** Rotate leaked keys + purge git history (UNRUN).
- [ ] **VC-1.2** Verify installer artifact contains no credentials (UNRUN).
- [ ] **VC-1.3** Re-verify `.next/static` secret scan runs in CI (UNRUN).
- [ ] **VC-4.5** Anon-key RLS/RPC probe — `rider_locations` anon read is a known
  exception (`batch_todo.md` P1); verify all privileged RPCs deny anon (UNRUN).
- [ ] **VC-OPEN-1** Apply `20261019000000_harden_dish_ratings.sql` to the live DB
  (UNRUN — deployment step, not a code bug).
- [ ] **VC-OPEN-2** Rider logout offline-marking race
  (`rider/dashboard/page.test.tsx:292`, failed 2 of 4 contexts).
- [ ] Verify whether batch **P21** (Redis/Upstash limiter), **P8** (push token
  scoping), **P6** (quoteOrder throttle) are still open.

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
