# 11: Rider profile lock — stop a rider with penalty debt or an overdue return from accepting new orders

**Tracker reference:** none yet (this ticket fills the gap noted in `todo.md`)
**Blocked by:** 09 (return lifecycle and settlement state) and ENV-01 (the `outstanding_penalty_debt` column and settlement function must exist in the database).
**Blocks:** none

## What to build

Block a rider from accepting a new order when either is true:

- `riders.outstanding_penalty_debt > 0`, or
- the rider has a cancelled-order return that is still pending and is older than the return SLA (`RETURN_FORCE_CLOSE_MINUTES`, the same value the stale-return sweep uses).

The rider can still log in, open the dashboard, and see the debt and the reason
for the lock. Only taking new work is blocked. The guard is server-side, so it
cannot be bypassed by the UI.

This applies to the **rider** accept action (`riderActions.server.ts`), not the
owner's accept action in `ownerActions.ts` (that one accepts a customer order on
the restaurant side). There is no separate batch-claim action today, so the
single accept path is the only place to guard.

## Acceptance criteria

- [ ] Accepting a new order is refused when `outstanding_penalty_debt > 0`.
- [ ] Accepting a new order is refused when the rider has a pending return older than the SLA.
- [ ] Accepting a new order is allowed when the debt is zero and no return is past the SLA.
- [ ] The boundary is clear: a return exactly at the SLA is not yet overdue; just past it is.
- [ ] The refusal returns a stable, human message that tells the rider to settle the debt or return the food before taking new orders.
- [ ] The rider can still authenticate, load the dashboard, and see the debt and lock reason.
- [ ] The owner-side `acceptOrder` is unchanged.

## Files likely to change

- `src/app/actions/riderActions.server.ts` — `acceptOrder`: read the rider's debt and pending returns before assigning the order; return the stable refusal.
- `src/app/actions/riderActions.ts` — re-export only; likely no change.
- `src/lib/cancellation.ts` — reuse `RETURN_FORCE_CLOSE_MINUTES` for the SLA; add a small helper only if it keeps the query readable.
- `src/app/rider/dashboard/page.tsx` — show the outstanding debt and the lock reason next to the existing penalty notice.
- `src/components/rider/*` — only if a banner or notice component is needed.

## Tests to write

- **Unit — accept blocked by debt:** `outstanding_penalty_debt > 0` refuses the accept and does not update the order.
- **Unit — accept blocked by overdue return:** a pending return older than the SLA refuses the accept.
- **Unit — accept allowed:** debt zero and no overdue return succeeds as before.
- **Unit — boundary:** a return exactly at the SLA is allowed; just past it is refused.
- **Unit — dashboard:** the debt and lock reason are visible while the rider can still log in.
- **Integration:** after ENV-01, a settlement that leaves positive debt makes the rider fail the accept guard.

## Notes

- This lock is about accountability at settlement, not a holdback at cancel time. Nothing is withheld from the rider when the order is cancelled.
- The debt is rider-wide and is written by `settle_rider_week_with_penalties`; it is deducted from later settlements until it reaches zero.
- Do not hide the rider from the login page or delete their session; the spec explicitly keeps login and debt visibility.
- Do not add an owner override in this ticket unless the product decision changes; the spec says the rider settles the debt or returns the food.
