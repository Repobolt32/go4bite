# ADR 0002: Penalty accounting — cash-paid settlements with carried debt

## Status

Proposed — in force once a human approves and merges the PR carrying this
record (issue #12).

- **Date:** 2026-12-06
- **Supersedes:** decision D3-3 ("negative week totals are allowed") of
  `docs/plans/2026-10-26-phase3-return-money-sla-PLAN.md`.
- **Related:** implementation tickets #14 (carry-forward engine), #16 (admin
  settlement), #17 (rider earnings visibility).

## Context

**Settlement math can go negative.** A settlement credits delivered earnings,
cancelled-after-pickup legs, and completed return legs, then subtracts every
penalty recorded on `order_returns` (`computeSettlementBreakdown` in
`src/lib/riderPayout.ts`). When a penalty exceeds the week's earnings the
result is a negative number — the measured motivating case is ₹216 earned
against a ₹410 food-return penalty, a net of −₹145.

**The schema forbids negative money.** The money columns on
`rider_settlements` (`total_earnings`, `total_bonus`, `total_amount`) and
`riders.total_settled` carry `CHECK (... >= 0)` constraints (migration
`20260917010000_wave_g_db_integrity.sql`). A negative net therefore cannot be
stored as the settlement amount: `settle_rider_week` would fail its upsert,
and the rider's cumulative settled total would be pushed below zero. The
phase-3 plan's D3-3 ("negative week totals are allowed") is not implementable
against these constraints and is superseded (see Decision D6).

**Penalties have no exactly-once record.** Penalties are stored as
`order_returns.penalty_amount > 0`. Settlement currently selects return rows
whose `confirmed_at` falls inside the requested week, but nothing on the row
records that a settlement already counted the penalty. A week-scoped read
alone cannot guarantee that a penalty is deducted exactly once across
re-settles, and a penalty confirmed in a week with no earnings is invisible
to every later settlement window.

**Penalty-only weeks are blocked.** `hasSettlementActivity` ignores penalties
unless they ride on a paid return leg, so a week whose only event is a
penalty looks like "no payable activity" and cannot be settled at all.

**The rider-facing surface misleads.** With no settlement row the earnings
view says "Unsettled", which reads as money still coming — even when the
rider actually owes the owner.

## Decision

Option A, six sub-decisions. D1–D4 define the money model; D5 rejects the
alternative; D6 records the supersession.

### D1 — Penalties are never written as negative money

A penalty is always a positive magnitude on the return that incurred it.
Neither a settlement nor a rider's cumulative totals ever stores a negative
amount, and no money column's `>= 0` CHECK is relaxed.

### D2 — Settlement amount is the cash actually paid: `max(0, net)`

For one settlement let `E` be the earnings credited (delivered orders,
cancelled-after-pickup legs, completed return legs), `P` the sum of every
unapplied penalty being applied, and `D` the outstanding debt carried into
the settlement. Then:

```
gross = E - P
net   = gross - D
cash paid            = max(0, net)
outstanding debt out = max(0, D - gross)
```

In short: settlement amount = cash actually paid = `max(0, net)`.

`rider_settlements.total_amount` stores `cash paid` — the money actually
handed to the rider — never the signed net. The rider is never paid a
negative amount, and the owner never collects cash from the rider at
settlement.

### D3 — Unabsorbed penalty becomes positive outstanding debt carried forward

When `gross` is negative, the week's earnings could not absorb all applied
penalties; the shortfall is added to the rider's positive outstanding penalty
debt. That debt is carried forward and absorbed by later earnings before any
cash is paid (the `D` term in D2). Debt is never represented as a negative
balance and never reduces a stored amount below zero.

### D4 — Each penalty is applied at most once via an explicit marker

An `order_returns` penalty is counted in a settlement at most once. Applying
it writes an explicit applied-penalty marker on the row, recording which
settlement applied it; a marked penalty is never counted again. Every
unapplied penalty is eligible for the next settlement regardless of the week
it was confirmed — the confirmation window is not the application boundary.
Re-settling a week applies only penalties that no earlier settlement marked.

### D5 — Rejected alternative: per-rider running ledger

The alternative considered was a per-rider running ledger: a separate
append-only table of debits and credits whose sum is the rider's balance.
Rejected because:

- It creates a second money authority beside `rider_settlements`; every audit
  and payout screen would have to reconcile two sources that can drift.
- The settlement RPC is already the atomic place where money changes hands.
  A ledger adds a second write path and a new partial-write failure mode for
  every settlement.
- Penalties already live on `order_returns`; replaying them into a ledger
  duplicates evidence without adding any.
- A stored ledger balance invites negative balances and the same
  "does the rider owe us?" ambiguity this decision removes. An explicit
  applied marker plus a single non-negative debt figure is simpler to keep
  correct and to explain to a rider.

### D6 — The phase-3 "negative week totals are allowed" plan is superseded

Decision D3-3 of `docs/plans/2026-10-26-phase3-return-money-sla-PLAN.md`
("negative week totals are allowed") is superseded by this ADR. Stored
settlement amounts are cash paid and are never negative; an unabsorbed
penalty is positive outstanding debt instead. Do not implement negative
stored week totals.

## Consequences

**Positive.** Settlement, admin, and rider screens can all speak one model:
cash paid (never negative) plus outstanding debt (never negative). The
`>= 0` constraints stay in force, so a bug that would pay a negative amount
fails loudly in the database. Penalties are auditable exactly once from the
return row itself.

**Accepted costs.** Debt can outlive the week that created it and is only
recovered from future earnings; this record does not define a cash-collection
or write-off path. A penalty-only week is settled as ₹0 cash plus debt, so
the settlement row alone no longer tells the whole story — the debt figure
must be shown beside it.

**Implementation contract for #14.** Add an explicit applied-penalty marker
to `order_returns` and a positive outstanding-debt field to `riders`; keep
every money CHECK constraint unchanged. A settlement applies all unapplied
penalties (not only those confirmed inside the requested week), sets the
paid amount to `max(0, net)` per D2, carries the shortfall to debt, and
reduces debt with later earnings. `hasSettlementActivity` returns true when
unapplied penalties exist even with no deliveries. Integration tests against
the real DB must prove: a low/no-earnings penalized week settles, cash paid
is floored at 0, debt equals the shortfall, the next settlement absorbs the
debt, no penalty is double-counted, and all money columns stay `>= 0`.

**Implementation contract for #16 and #17.** The admin panel shows cash
actually paid and outstanding penalty debt as separate values and enables
settling penalty-only / owed weeks. Rider earnings shows "Rider owes owner
₹X" whenever outstanding debt is positive — including when no settlement row
exists — instead of a generic "Unsettled". Positive, partial, and settled
states are unchanged.

Any departure from this record is a new decision: amend via a superseding
ADR, not in an implementation PR.
