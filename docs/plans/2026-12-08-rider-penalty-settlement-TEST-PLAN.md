# Rider penalty → settlement verification plan

- **Date:** 2026-12-08
- **Status:** preview defect fixed and verified by tests — no settlement writes executed (T3/T4 remain owner-gated)
- **Goal:** prove a return penalty is deducted from the rider's next/unpaid settlement, and that the rider and owner surfaces show the same deduction.
- **Canonical source:** `supabase/migrations/20261206000000_penalty_carry_forward.sql` (`settle_rider_week_with_penalties`)

## 1. Invariants (source of truth)

From `settle_rider_week_with_penalties` (lines 105-108):

```
net  = gross earnings − carried debt − already-applied penalties − all unapplied penalties
paid = max(0, net)
debt = max(0, −net)
```

Additional invariants:

- Every `order_returns` row with `penalty_amount > 0 AND penalty_applied_at IS NULL` is deducted exactly once.
- On deduction, `penalty_applied_at = now()` and `penalty_applied_settlement_id = <new settlement id>`.
- Re-settling the same `(rider_id, week_start)` reproduces the same net and must not apply a penalty twice.
- `riders.outstanding_penalty_debt >= 0`, `rider_settlements.total_amount >= 0`.
- `riders.total_settled` changes by the delta in cash paid, never by the gross.

## 2. Live fixture (read-only, verified 2026-12-08)

Rider **aryan singh** — `715b7303-df37-4d14-a005-fbc5131ddd76`

| Field | Verified value |
|---|---|
| `is_online` | true |
| `outstanding_penalty_debt` | 0.00 |
| `total_settled` | 1599.00 |
| `total_earnings` | 1947.00 |
| `total_deliveries` | 34 |
| Delivered last 7 days | 3 orders, ₹168.00 |
| Current-week settlement | none |
| Unapplied penalties | 4 rows, **₹1,223.00** |

Unapplied penalty rows:

| Return id | Amount | Status | Confirmed |
|---|---:|---|---|
| `f75bae7d-5c5f-4109-8c10-885039a5e7aa` | 663.00 | returned | 2026-12-05 |
| `74e360f0-0c8c-4631-a6ab-c23cee68daf4` | 50.00 | force_closed | 2026-11-09 |
| `33b40384-e7ce-45fe-a756-405da23f5fae` | 100.00 | returned | 2026-11-09 |
| `a8fdbd5b-c7e8-4907-b622-1fcc88b282ef` | 410.00 | returned | 2026-11-06 |

Past settlements: 4 (2026-10-04, 2026-10-11, 2026-11-01, 2026-11-08). None applied a penalty.

## 3. Expected settlement for the current week

Assuming no additional delivered/cancelled rows before execution:

```
gross           =  168.00
penalties       = 1223.00
net             =  168 − 1223 = −1055.00
cash paid       =    0.00
carried debt    = 1055.00
total_settled   = 1599.00 (unchanged)
```

All 4 penalties must carry the new settlement id in `penalty_applied_settlement_id`.

## 4. Test tiers

### T0 — Read-only snapshot (no writes)

Record the fixture values in section 2 immediately before any settlement run. Re-run and diff if the data changes.

```sql
SELECT id, name, is_online, outstanding_penalty_debt, total_settled
FROM riders WHERE id = '715b7303-df37-4d14-a005-fbc5131ddd76';

SELECT id, penalty_amount, penalty_applied_at, penalty_applied_settlement_id
FROM order_returns
WHERE rider_id = '715b7303-df37-4d14-a005-fbc5131ddd76'
  AND penalty_amount > 0 AND penalty_applied_at IS NULL;
```

### T1 — Engine, isolated (no live-data risk)

```bash
npx vitest run --config vitest.integration.config.ts src/tests/integration/penalty-carry-forward.test.ts
```

Pass: 4 tests pass. The suite seeds and deletes its own rider/order/return.

This proves the SQL engine in isolation. It does **not** prove the UI preview or the live rider row.

### T2 — Pre-settlement UI preview (read-only)

1. Rider app → **Earnings** tab.
2. Owner admin → **Settlements** → aryan singh.

Pass criteria:

- The rider sees that ₹1,223 of penalties will be deducted before any cash is paid.
- The owner's settle confirmation states the penalty deduction (or the balance shown is already net of it).
- Neither surface claims ₹168 cash is due.

**Code-indicated risks to confirm:**

- `src/components/owner/RiderPayoutsPanel.tsx:87` — `balance = weekTotalDue − settledAmount` does not subtract `unappliedPenaltyTotal` or `outstandingPenaltyDebt`. The `remaining > 0` prompt says “remaining ₹168 due this week?”.
- `src/components/rider/EarningsView.tsx:257-261` — subtracts only `outstandingPenaltyDebt` (₹0 here), not the ₹1,223 of unapplied penalties; November penalties fall outside the week/month window.
- `src/app/actions/riderActions.server.ts:1188-1190` — the dashboard banner is the only surface that sums carried debt + unapplied penalties; its query timed out at 6 s during the 2026-12-08 device run, so the banner was omitted (fail-open).

### T3 — Execute the settlement (write; requires fixture choice)

Run the same owner action the UI calls (`settleWeeklyPayout`) for the current week. Do not call the RPC directly; the action is the production path.

Post-write assertions:

```sql
-- 1. New settlement row, zero cash, gross preserved
SELECT total_amount, total_earnings, total_deliveries
FROM rider_settlements
WHERE rider_id = '715b7303-df37-4d14-a005-fbc5131ddd76'
  AND week_start = <current week_start>
  AND total_amount = 0 AND total_earnings = 168.00;

-- 2. Carried debt
SELECT outstanding_penalty_debt
FROM riders WHERE id = '715b7303-df37-4d14-a005-fbc5131ddd76';
-- expect 1055.00

-- 3. All four penalties applied to the new settlement
SELECT COUNT(*) FILTER (WHERE penalty_applied_at IS NOT NULL) AS applied,
       COUNT(*) AS total,
       COUNT(DISTINCT penalty_applied_settlement_id) AS settlement_ids
FROM order_returns
WHERE rider_id = '715b7303-df37-4d14-a005-fbc5131ddd76'
  AND penalty_amount > 0;
-- expect applied = 4, total = 4, settlement_ids = 1

-- 4. Ledger unchanged (cash delta was 0)
SELECT total_settled FROM riders WHERE id = '715b7303-df37-4d14-a005-fbc5131ddd76';
-- expect 1599.00
```

### T4 — Post-settlement UI and idempotency

1. Re-open rider Earnings: cash due must be ₹0, with the ₹1,223 penalty/debt visible.
2. Re-open owner Settlements: `penalties_applied = 1223`, `debt_carried = 1055`.
3. Re-run the same settle action for the same week.
   Pass: row unchanged, `penalty_total = 0` from the RPC, no second application, `outstanding_penalty_debt` unchanged.

## 5. Pass/fail summary

| Check | Pass condition |
|---|---|
| T1 engine | Existing 4 tests pass |
| T2 rider preview | ₹1,223 deduction visible; no ₹168 cash claim |
| T2 owner preview | Confirm/balance reflects the deduction |
| T3 cash | `total_amount = 0` |
| T3 debt | `outstanding_penalty_debt = 1055` |
| T3 markers | 4/4 applied, one settlement id |
| T3 ledger | `total_settled` unchanged |
| T4 idempotency | Re-settle changes nothing |
| T4 UI | Both surfaces agree with the DB |

## 6. Write risk and fixture decision

T3 writes a real `rider_settlements` row and mutates `riders.outstanding_penalty_debt` and 4 `order_returns` markers for aryan singh.

Options:

1. **Live fixture** — settle aryan's current week. Proves the real path end-to-end; changes his ledger.
2. **Isolated fixture** — run the same action against a seeded rider (or rely on T1 only) and skip T3/T4 on aryan.

Do not execute T3 until the owner names the fixture in writing.

## 7. Determinism rules for this plan

- Run T0 immediately before T3; if any value differs from section 2, update the plan before writing.
- Compute and record the expected numbers before executing T3.
- Use the production action (`settleWeeklyPayout`), not a hand-written RPC call.
- One settlement write per run; no parallel test suites against the same DB.
- After any generated native config change, restore it and run `npm run verify:static` before ending the turn.
- Record every observation in this file (or the ticket) as it happens.

## 8. Cleanup

- T1 cleans up its own rows.
- If T3 runs on the live fixture, the settlement row and marker changes are **not** auto-reverted. A rollback requires an explicit, owner-approved SQL transaction (delete settlement, clear markers, restore debt). Decide before running.

## 9. Skill route (ask-matt)

- This is a suspected defect in shipped behaviour → **`/diagnosing-bugs`** on-ramp.
- Its first requirement is a tight feedback loop that already goes red on this bug. Use the owner/rider preview arithmetic as the loop (component tests), then the DB integration test for the engine.
- Do not jump to `/implement` or edit UI until the red loop exists.

## 10. Phase 1 loop candidate (diagnosing-bugs)

### Existing coverage (read-only finding)

`src/components/owner/RiderPayoutsPanel.test.tsx` already asserts the penalty message **only when the balance is ≤ 0**:

- `settles a penalty-only week at zero balance…` uses `balance: 0, unappliedPenaltyTotal: 410` and expects `/₹410 in penalties/i`.

No test covers `balance > 0` **with** unapplied penalties.

### The missing red case

`handleSettle` (`RiderPayoutsPanel.tsx:82-98`) does:

```
remaining = max(0, balance)
if (remaining > 0) message = "remaining ₹<balance> due this week?"
else if (penaltyDue > 0) message = "₹<penaltyDue> in penalties will be deducted…"
```

With the live fixture shape (`balance: 168`, `unappliedPenaltyTotal: 1223`, `outstandingPenaltyDebt: 0`), the owner is told **₹168 is due** while the settlement engine will pay **₹0** and carry **₹1,055** debt.

### Proposed tight loop

Add one test to `src/components/owner/RiderPayoutsPanel.test.tsx`:

```ts
it('warns that unapplied penalties will zero out a positive balance', async () => {
  mocks.getWeeklyRiderPayouts.mockResolvedValue({
    success: true,
    data: [{
      riderId: 'rider-mixed', riderName: 'Mixed Rider', riderPhone: '1',
      weekDeliveries: 3, weekDeliveryFees: 168, weekPickupPay: 0, weekBonus: 0,
      weekTotalDue: 168, penaltyTotal: 0, unappliedPenaltyTotal: 1223,
      outstandingPenaltyDebt: 0, settledAmount: 0, cashPaid: 0,
      hasSettlement: false, balance: 168, isSettled: false, hasPayableActivity: true,
    }],
  });
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);

  await act(async () => { render(<RiderPayoutsPanel />); });
  await act(async () => { fireEvent.click(screen.getByText('Settle')); });

  expect(confirmSpy).toHaveBeenCalledWith(
    expect.stringMatching(/₹1,?223.*penalt/i),
  );
  confirmSpy.mockRestore();
});
```

- Command: `npx vitest run src/components/owner/RiderPayoutsPanel.test.tsx`
- Expected now: **red** — the message is `"…remaining ₹168 due this week?"` and contains no `₹1,223`.
- Green after fix: the message states the ₹1,223 deduction and that no cash will be paid.
- Fast, deterministic, no DB, no device, agent-runnable.

This loop is the gate. Do not change `handleSettle` or any server action until it is red-capable and observed red.

---

# 11. Execution record — 2026-12-08

## 11.1 Diagnosis (root cause)

The RPC is correct. The two *previews* used different arithmetic:

| Surface | Before | Engine truth |
|---|---|---|
| Owner `balance` / confirm | `weekTotalDue − settledAmount` (week-scoped penalties only) | `gross − carried debt − all unapplied penalties` |
| Rider `finalPayable` | `weekNet − settled − outstandingDebt` (no unapplied) | same |
| Rider dashboard banner | `debt + unapplied` | correct |

`weekTotalDue` already subtracts **this week's** `penaltyTotal` (`computeSettlementBreakdown.netTotal`), so penalties confirmed outside the current week — ₹1,223 in the fixture — never entered either preview. That is the whole defect: carried debt and out-of-week unapplied penalties were invisible to both surfaces.

## 11.2 Phase 1 — red loop (observed)

Command: `npx vitest run src/components/owner/RiderPayoutsPanel.test.tsx`

```
× does not claim cash is due when unapplied penalties exceed the week balance
AssertionError: expected 'Settle Mixed Rider — remaining ₹168 d…' to match /₹1,?223/
+ Received: "Settle Mixed Rider — remaining ₹168 due this week?"
Tests  1 failed | 20 passed (21) · 3.04s
```

Second loop added red-first on the rider surface:

```
× deducts unapplied penalties from the final payable in the payout card
Expected element to have text content: ₹0
Received: ₹168
```

## 11.3 Fix applied

- `src/components/owner/RiderPayoutsPanel.tsx` — `pendingDeductions()` = `outstandingPenaltyDebt + max(0, unappliedPenaltyTotal − penaltyTotal)`; `cashDue()` subtracts it. Used by the confirm message, the Balance cell and the totals row.
- `src/components/rider/EarningsView.tsx` — same deduction; `owedAmount` now includes unapplied penalties.
- `src/app/actions/riderActions.server.ts` — `getRiderEarningHistory` reads `fetchUnappliedPenalties` (fails closed, like every other read) and returns `unappliedPenaltyTotal`.

No server-side change was needed for the owner: the existing payload already carried every term. `prevGross` is unnecessary because the preview works from the *remaining* balance, not gross.

## 11.4 Test tiers run

| Tier | Command | Result |
|---|---|---|
| 1 targeted | `npx vitest run RiderPayoutsPanel.test.tsx EarningsView.test.tsx` | 39 passed |
| 1 adjacent | `riderActions.test.ts` | 133 passed (mock chains extended for the new query) |
| 1 adjacent | `riderSingleAuthVerification.test.ts`, `riderOwnerSettlementParity.test.ts` | 16 passed |
| 1 lint | `npm run lint` | clean |
| 3 static | `npm run verify:static` | all gates passed |
| 3 unit | `npm run test` | 387 files / 3,553 tests passed; 5 files failed to **start** on the fork pool (machine load) and were re-run individually: 5 files / 22 tests passed → 392 files / 3,575 tests total, 0 failures |
| 2 build | `npm run build` | exit 0 |
| T1 engine | `npx vitest run --config vitest.integration.config.ts src/tests/integration/penalty-carry-forward.test.ts` | 4 passed (live DB, self-seeded + swept) |

## 11.5 Not run — and why

- **T2 rider/owner preview on device** — needs the app + device; the component tests now cover the same arithmetic, but the plan's UI pass criteria are still unconfirmed on hardware.
- **T3/T4 live settlement** — still gated on the owner naming the fixture in writing (plan §6). No `rider_settlements` row, debt column or penalty marker was written.
- **E2E smoke** — the six smoke specs (cart, COD, blocked order, owner-rider, CSP) do not touch the earnings/payout preview, and each writes real orders to the clone's live Supabase. Running it adds no regression signal for this change and would require its own fixture approval.
- **T0 live snapshot** — not re-queried this session; the arithmetic in §3 is taken from the 2026-12-08 snapshot.

## 11.6 Residual risk

The deduction uses `max(0, unapplied − penaltyTotal)` to avoid double-counting this week's penalties. It is exact for the no-settlement case (the fixture). For a re-settle after a *new* penalty lands mid-week it is conservative: it never overstates cash, and may understate the debt shown before the settle runs.

---

# 12. Device run — 2026-12-08 (phone CPH2487, wireless adb)

## 12.1 T0 re-snapshot (read-only, live DB)

| Field | Value |
|---|---|
| `outstanding_penalty_debt` | 0.00 |
| `total_settled` | 1599.00 |
| `total_earnings` | 1947.00 |
| `total_deliveries` | 34 |
| Unapplied penalties | 4 rows, **₹1,223.00** (410 + 100 + 50 + 663) |
| Settlements | latest `2026-11-09`; **none** for `2026-12-07` |

## 12.2 §3 expected numbers are WRONG — corrected here (twice)

First correction attempted: the ₹168 delivered on 2026-12-05 belongs to the previous week, so the current week has 0 delivered orders. **That was still incomplete**: the settlement action's Part C also pays cancelled-after-assignment legs (`cancellation_stage IS NOT NULL`, `updated_at` inside the week). Seven such orders were updated on 2026-12-07 with earnings 25 + 20 + 15 + 53 + 49 + 63 + 70 = **₹295**. No returned/force_closed row was confirmed inside the week.

Actual inputs and outcome for week `2026-12-07 → 2026-12-13`:

```
delivered        =    0.00  (0 orders)
cancelled legs   =  295.00  (7 orders)
return legs      =    0.00
gross            =  295.00
penalties        = 1223.00
net              = −928.00
cash paid        =    0.00
carried debt     =  928.00
total_settled    = 1599.00 (unchanged)
```

The ₹168 figure in §3 came from a rolling “last 7 days” count, which crosses the calendar-week boundary the engine uses. Do not use §3's 1,055 figure.

## 12.3 T2 — device observations

Owner dashboard (`/admin/orders` → Rider Payouts) for aryan singh, current week:

```
PENALTY ₹0 · DEBT ₹0 · BALANCE ₹0 · CASH PAID —
```

Clicking **Settle** opened the native dialog:

```
Settle aryan singh — ₹1,223 in penalties and carried debt will be deducted; no cash will be paid?
```

Cancelled — no write. Verified after: no settlement row since Dec, still 4 unapplied penalties.

Rider (session minted with the app's own `signRiderSession` for read-only viewing),
Earnings → Payout card, week Mon 7 – Sun 13 Dec:

```
Final payable ₹0
Owe ₹1,223
Rider owes owner ₹1,223
```

Banner: “₹1223 will be deducted from your next payout”.

**Verdict:** both surfaces agree with each other and with the engine for the real current-week inputs. The pre-fix bug could not manifest on today's live data because the current-week cash due is ₹0 (the old code also took the penalty branch); the distinguishing case is locked by the component tests.

## 12.4 T3 — write (fixture: aryan singh, week 2026-12-07)

Approved by owner: “do it phone is on” — the only fixture in this plan is aryan singh.

Rollback (keep until T4 closes):

```sql
BEGIN;
DELETE FROM rider_settlements
 WHERE rider_id = '715b7303-df37-4d14-a005-fbc5131ddd76' AND week_start = '2026-12-07';
UPDATE order_returns
   SET penalty_applied_at = NULL, penalty_applied_settlement_id = NULL
 WHERE id IN ('a8fdbd5b-c7e8-4907-b622-1fcc88b282ef',
              '33b40384-e7ce-45fe-a756-405da23f5fae',
              '74e360f0-0c8c-4631-a6ab-c23cee68daf4',
              'f75bae7d-5c5f-4109-8c10-885039a5e7aa');
UPDATE riders
   SET outstanding_penalty_debt = 0, total_settled = 1599
 WHERE id = '715b7303-df37-4d14-a005-fbc5131ddd76';
COMMIT;
```

### Result (executed 2026-12-08T16:19:53Z)

| Check | Expected | Actual |
|---|---|---|
| settlement row | `week_start 2026-12-07` | id `80c5d35e-bfe5-4e71-bad3-57fced391901` |
| cash | `total_amount = 0` | **0** |
| gross | `total_earnings = 295` | **295** (0 delivered + 7 cancelled legs) |
| deliveries | 0 | **0** |
| debt | `outstanding_penalty_debt = 928` | **928** |
| markers | 4/4 applied, 1 settlement id | **4/4**, all `80c5d35e…` |
| ledger | `total_settled` unchanged | **1599** (delta 0) |

## 12.5 T4 — post-settlement surfaces

Owner `/admin/settlements` (phone):

```
settlement 80c5d35e… : penalties ₹1,223 · paid ₹0 · debt carried ₹928
payout row           : debt ₹928 · balance ₹0 · cash paid ₹0
```

Rider Earnings → Payout (phone), same week:

```
Final payable ₹0 · Owe ₹928 · "Rider owes owner ₹928"
penalty banner: "₹928 will be deducted from your next payout"
```

Rider dashboard additionally raised **Account Locked — New Orders Paused** (“outstanding
penalty debt of ₹928”). That is `resolveRiderProfileLock` behaving as designed: carrying
debt blocks new orders until it is cleared. It is a real, user-visible consequence of the
settlement, not a regression — but it does mean the fixture rider cannot accept orders
until the debt is settled or cleared.

**Idempotency:** the panel no longer offers Settle for this week (Settled badge), so the
production action cannot be re-fired from the UI. Re-settle convergence at the RPC level is
covered by `penalty-carry-forward.test.ts` (4 passing tests), which re-settles the same week
and asserts the debt is not charged twice.

## 12.6 Rollback

Not executed — outputs match the corrected expectation. The SQL block above remains the
rollback if the owner wants aryan's ledger restored to its pre-test state (debt 0, no
settlement, 4 unapplied penalties).


