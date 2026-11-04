# Refund Money-Loss Fixes (Bugs A + B) — PLAN

Date: 2026-11-04
Status: IMPLEMENTED (2026-11-04) — Bugs A + B fixed via TDD; deferred hardening below still open. Cleanup item at the end awaits user confirmation.
Scope: two confirmed money-loss bugs found in the payment audit (2026-11-04) and confirmed by an independent adversarial review. Low-severity hardening items are listed at the end, deferred.

## Context: how refund state flows today

- `src/lib/refundExecution.ts` `executeRefund`: requires `paid|requires_refund` → atomic claim to `refund_processing` (L124-130) → `razorpay.payments.refund()` (L139-143) → **immediately marks `refunded`** (L145-152). Catch path verifies provider before rollback (L162-208): fully refunded → `refunded`; partial → `requires_refund` keep-retryable; nothing → `requires_refund`.
- `src/app/actions/ownerActions.ts` `runRefundRecovery` (~L1329-1656): sweeps `refund_processing` rows, resolves entitlement via `resolveRefundAmountPaise` (stored `cancellation_refund_amount`, else full residual), auto-refunds stale `requires_refund` rows; after `refund()` it also **immediately marks `refunded`** (L1529-1541) and after the residual top-up refund sets `closed = true` on a bare return (L1600-1604).
- `src/lib/webhookHandlers.ts` `handleRefundEvent` (L374-429):
  - `refund.processed` → update `{ payment_status: 'refunded' }` `.in(['refund_processing','requires_refund','paid'])` — **no amount/entitlement check, no count check** (L388-399). Selects only `id, payment_status` (L377). Refund entity interface (L22-28) has no `amount`.
  - `refund.failed` → `requires_refund` `.in(['refund_processing','requires_refund'])` (L402-414) — cannot reopen `refunded` rows; no count check.
- No cron/sweep ever re-examines `refunded` rows (`reconcile-payments` skips any `amount_refunded > 0` as `already-refunded` at L101-107).
- SDK refund entity type: `status: 'pending' | 'processed' | 'failed'` [verified: `node_modules/razorpay/dist/types/refunds.d.ts:66`]. Razorpay refunds can be created pending and later fail; `refund.failed` is a documented webhook event.
- Razorpay `refund.processed` payload contains `payload.refund.entity.amount` and `payload.payment.entity.{amount, amount_refunded, order_id}` — amounts ARE available for entitlement checks [verified: Razorpay webhook payload docs via Tavily, 2026-11-04].

## Bug A (HIGH) — refund marked `refunded` before Razorpay confirms; failure locks the order

**Symptom:** `executeRefund` and `runRefundRecovery` mark the order `refunded` the moment `payments.refund()` returns, without checking `refund.status`. Razorpay refunds start `pending` and can later `fail`. When that happens: order shows `refunded`, customer never got money, `refund.failed` handler can't reopen it (guard excludes `refunded`), and no sweep watches `refunded` rows. Permanent silent money loss. No attacker needed.

**Fix:**

1. `src/lib/refundExecution.ts` L145-152 — after `refund()` returns, branch on `refund.status`:
   - `'processed'` → mark `refunded` (current behavior).
   - anything else (`'pending'`/`'failed'`/undefined) → do NOT close. Row is already in `refund_processing` from the claim (L124-130); log and return success with the refund object. Close-out happens via `refund.processed` webhook (see Bug B fix) or the recovery sweep re-reading `amount_refunded`.
   - Keep the existing catch/verify path unchanged.
2. `src/app/actions/ownerActions.ts` L1529-1541 — same: only close when `refund.status === 'processed'`; otherwise leave `refund_processing` for the next sweep.
3. `src/app/actions/ownerActions.ts` L1600-1604 (residual top-up) — don't set `closed = true` on a bare `refund()` return; check status; if not `processed`, leave `refund_processing` (next sweep self-heals via `amount_refunded`).
4. `src/lib/webhookHandlers.ts` L402-414 (`refund.failed`) — with 1-3, failed events hit rows still in `refund_processing`, so the existing guard works. While touching it: add `.select()`/count check and log 0-row guard misses accurately (currently logged as success).

**Behavior change (intended):** refunds finalize asynchronously — order sits in `refund_processing` for minutes (normal-speed refund) until webhook/sweep closes it. Today's "instant refunded" was a lie.

## Bug B (HIGH) — `refund.processed` closes partial refunds, stranding the remainder

**Symptom:** any `refund.processed` event marks the order fully `refunded` — even when the refund is a fraction of the entitlement (e.g. provider refunded 4,000p of a 10,000p entitlement). Remainder is never repaid; nothing re-examines the row. Reachable via app-issued partial refunds, dashboard-issued partials (hits the `'paid'` guard), and the `requires_refund` partial states written by `refundExecution.ts:193-208` / `ownerActions.ts:1594-1633`.

**Fix (all in `handleRefundEvent`):**

1. Add `amount?: number` to the refund entity interface (L22-28); add `cancellation_refund_amount` to the L377 select.
2. On `refund.processed`: fetch the provider payment (`getRazorpayClient(...).payments.fetch(razorpay_payment_id)` — same pattern as `handlePaymentCaptured`) for authoritative `amount_refunded`; compute entitlement via existing `resolveRefundAmountPaise` (`src/lib/refundAmount.ts`: stored `cancellation_refund_amount` rupees, else full residual; 0 → nothing).
   - `amount_refunded >= entitlement` → guarded update to `{ payment_status: 'refunded', refund_status: 'refunded', refunded_amount }` + count check (existing `.in` guard fine).
   - Partial, row in `refund_processing`/`requires_refund` → write `refunded_amount`, set/keep `requires_refund` so the sweep tops up the remainder.
   - Partial, row still `paid` (dashboard partial refund) → leave untouched + warn log (preserves intentional P5 behavior; see `src/tests/unit/lib/paymentVerify.test.ts` L88-96).
   - Provider fetch fails → return 500 so Razorpay retries and the event ledger marks failed (fail-closed; same pattern as `handlePaymentCaptured`).
3. `refund.created` / `refund.failed` unchanged beyond the count-check logging from Bug A step 4.

## Regression tests

- `executeRefund` (extend harness in `src/tests/unit/actions/refund-fee-cap.test.ts` / `src/tests/unit/security/vc-i3-refund-integrity.test.ts`): `payments.refund` returning `{ status: 'pending' }` → order NOT marked refunded (stays `refund_processing`); `{ status: 'processed' }` → refunded.
- Webhook (`src/tests/unit/api/webhook/razorpay/route.test.ts` harness):
  - partial refund.processed on `requires_refund` → stays `requires_refund`, `refunded_amount` updated;
  - full refund.processed → `refunded` (update the existing L943+ test: select mock must return `cancellation_refund_amount`, payload refund entity needs `amount`, provider fetch mock needs `amount`/`amount_refunded`);
  - provider fetch failure → 500;
  - partial on `paid` → untouched.
- Sweep (`src/tests/unit/api/cron/recover-refunds.test.ts`): pending-status refund stays open, closes on next sweep.
- Existing partial-state fixture: `src/tests/unit/actions/refund-fee-cap.test.ts` L206-235 (61,774 of 63,500 paise refunded, row `requires_refund`) must stay green.

## Cleanup

- Delete temp repro file `src/tests/unit/security/payment-audit-repro.test.ts` (untracked, 2 red tests proving these bugs) once the regression tests above land. Needs explicit user confirmation to delete.

## Verification (Tier 2 — behavior change)

`npm run lint` + targeted vitest on the touched suites + `npm run build`.

## Deferred hardening (audit findings, low severity — not in this fix)

- SDK webhook/payment signature compare is plain `===` (not timing-safe) in razorpay 2.9.6 and latest 2.9.8; practical exploit refuted (64-hex HMAC, TLS, jitter, rate limits, event-id ledger). Impact amplified if a webhook bypass ever occurred — Bug B fix adds provider re-verification, which also mitigates this.
- Admin webhook secret accepts 4 chars (`paymentSettingsActions.ts` L116-118); weak DB value overrides env secret.
- `verifyProviderCapture` doesn't assert `payment.order_id`; not exploitable (signature binds order_id|payment_id) — belt-and-braces only.
- Per-instance in-memory rate limits (documented BUG-003).
- Reconcile blind spots (MEDIUM, separate): `classifyPaymentDivergence` masks DB-paid + provider-partial, pending/failed + captured-and-partially-refunded, and under-refunded `refunded` rows.
