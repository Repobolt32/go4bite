# 02: Penalty carry-forward engine (deduct once, carry debt)

**GitHub:** #14
**Blocked by:** 01 (#12)
**Status:** ready-for-agent

**What to build:** When an owner force-closes or accepts a handback with a penalty, that
penalty must be deducted exactly once from the rider's next settlement — even if it exceeds
that week's earnings or the week has no deliveries. Money columns stay non-negative; any
leftover becomes outstanding debt applied to later earnings. A penalty-only week becomes
settleable.

## Acceptance criteria

- [ ] `order_returns` gains an explicit applied-penalty marker; a penalty is counted in at most one settlement.
- [ ] `riders` gains a positive outstanding-debt field; the three existing money CHECK constraints (`>= 0`) remain in force.
- [ ] Settlement applies all unapplied penalties, not only those confirmed inside the requested week; sets the paid amount to `max(0, net)`; carries the shortfall to debt; reduces debt with later earnings.
- [ ] `hasSettlementActivity` returns true when unapplied penalties exist, even with no deliveries.
- [ ] Integration test (real DB, CHECK constraints exercised, not mocked): low/no-earnings penalized week settles; cash paid floored at 0; debt equals the shortfall; the next settlement absorbs the debt; no penalty is double-counted; all money columns remain `>= 0`.
