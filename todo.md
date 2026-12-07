# TODO — remaining work (updated 2026-12-07)

Completed work has been removed. Git history keeps the old evidence and decisions.

## Merge first — code is built, not on `main`

- PR #49 — gateway fee deducted at refund stages 1–3.
- PR #50 — stage-3 refund closes on the net entitlement; cancelled-orders page live-refreshes.
- PR #51 — friendly daily order number (`G4B-0042`).
- PR #52 — 4-digit handover and pickup codes.
- PR #53 — paid orders released to the owner only after the free-cancel window.
- PR #54 — docs, skills, ticket housekeeping (current branch).

Merge notes:
- #53 conflicts with #49 (`src/app/actions/trackActions.ts`) and #51
  (`scripts/apply_migrations.mjs`). Merge #49–#52 first, rebase #53, re-run CI.
- #51 and #53 both add a migration named `20261206000001_*`. Renumber one.
- `apply_migrations.mjs` re-runs every listed migration; both new files are idempotent.

## Do now — database

- [ ] Apply `supabase/migrations/20261206000000_penalty_carry_forward.sql` to the
      `.env` DB (`node scripts/apply_migrations.mjs`). The function
      `settle_rider_week_with_penalties` and the `riders.outstanding_penalty_debt`
      column are missing right now, so settlement fails in this environment.
- [ ] Run the live test and confirm it ran (not skipped):
      `npx vitest run --config vitest.integration.config.ts src/tests/integration/penalty-carry-forward.test.ts`

## Not built — tickets

- [ ] **#43 — GST invoice serial.** Per-financial-year `INV/26-27/0001`, allocated
      once at print, only when `tax_enabled`. With tax off the bill stays a plain
      `RECEIPT` with `Bill No` and no GSTIN. Skipped for now; prerequisite for #56.
- [ ] **#45 — refund food GST; hide GST/GSTIN when tax is off.** GST is refunded,
      never retained as owner income. Stage 2 and stage 3 both retain the delivery
      fee when a rider is assigned. Itemised cancel preview.
- [ ] **#46 — owner dashboard egress.** Select only rendered columns and fetch rows
      changed since the last cursor instead of re-reading 50 rows every 15 s.
- [ ] **#47 — returns + refund sweep.** Refund starts immediately on cancel, not on
      handback. Handback OTP records the return, pays the return leg when it
      happens, and applies the penalty. The ~10-minute sweep only retries failed
      refunds. Needs a scheduler: Vercel Hobby cannot run a 10-minute cron; Pro can,
      or GitHub Actions / `pg_cron`.
- [ ] **#48 — tracking layouts.** Ready / out-for-delivery / delivered per
      `docs/design/references/`, static map, 3-stage line, cancel sheet, negative
      progress bar fixed. Build as T1/T2/T3 if split across sessions.
- [ ] **#56 — GST credit note** (blocked by #43). Not in this batch.
- [ ] **Profile lock — no ticket yet.** Block `acceptOrder` when
      `outstanding_penalty_debt > 0` or a cancelled return is past SLA. The rider can
      still log in and see the debt; he just cannot take new orders.

## Decision — 2026-12-07 (refund + rider accountability)

1. Rider assigned = delivery cost earned. The refund keeps the delivery fee,
   whether or not he picked up.
2. Refund = total − cancellation fee − delivery fee (if a rider was assigned) −
   gateway fee. GST is inside the refund.
3. The rider sees the cancelled-leg money on his dashboard immediately; it is
   settled later like any other earning.
4. If he had the food and did not return it: the return stays open, the penalty
   applies at settlement, and his profile is locked until it is resolved.
5. Nothing is withheld from the rider at cancel time. Accountability is at
   settlement, not at the refund.
6. No allowance, percentage, or holdback.

Code changes:
- `src/lib/cancellation.ts` — stage 2 also retains the delivery fee; stage 3 stops
  subtracting `foodGst`.
- `src/app/actions/orderActions.ts` — delete `deferRefund`; always refund on cancel.
- `src/app/actions/ownerActions.ts` — `confirmFoodReturn` records the return and
  penalty only; remove the `executeRefund` call.

## Spec/ticket correction — approval needed

The tracker is converted, but it still describes the old handback-gated refund:

- Spec #38: "Refunds start automatically when a rider confirms the handback."
- #47: "handback OTP auto-triggers the refund."
- #45: retains the ride cost only at stage 3; the new decision retains it at stage 2.
- #44: stage-3 refund closes itself (still valid, but the timing changes).

No spec or ticket has been edited. Say the word and I will update #38, #44, #45,
#47 and the local tickets to match the 2026-12-07 decision.

## Decisions already fixed

- Customer may cancel until delivered; no owner approval.
- Refund starts immediately on cancel at every stage.
- Refund = total − cancellation fee − Razorpay's real gateway fee − delivery fee
  (when a rider is assigned). GST is fully refunded.
- COD has no gateway fee.
- Rider is paid the assigned leg from acceptance even if the order is cancelled;
  the return leg is paid only when the food is actually returned.
- Penalty is deducted at settlement; a shortfall carries forward as
  `outstanding_penalty_debt`.
- Free-cancel window: 30 s now, 60 s later. One config drives the owner list, the
  bell, and `acceptOrder`; online orders anchor on `paid_at`, COD on `created_at`.
- All order codes are 4 digits; the customer handover code is never printed and
  never shown to the rider.
- `friendly_id` format: `G4B-0042`, daily counter, IST midnight reset.
- Bill is `TAX INVOICE` only when `tax_enabled`; otherwise a plain `RECEIPT`.
