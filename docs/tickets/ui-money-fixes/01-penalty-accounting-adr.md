# 01: Penalty accounting — record Option A decision (ADR + glossary)

**GitHub:** #12
**Blocked by:** None (can start immediately)
**Status:** ready-for-agent

**What to build:** Write down the decided penalty accounting model so every downstream
ticket builds on one source of truth. Option A: settlements store the cash actually paid
(`max(0, net)`), the three non-negative money CHECK constraints stay in place, any penalty
a week cannot absorb becomes a positive outstanding debt carried to the next settlement,
and each `order_returns` penalty is applied at most once via an explicit marker.

## Acceptance criteria

- [ ] ADR records: penalties are never written as negative money; settlement amount = cash actually paid = `max(0, net)`; unabsorbed penalty is positive outstanding debt carried forward; each penalty is applied once via an explicit marker.
- [ ] ADR lists the rejected alternative (per-rider running ledger) and why it was rejected.
- [ ] ADR notes that the older phase-3 plan's "negative week totals are allowed" is superseded.
- [ ] GLOSSARY.md defines: penalty, net payout, cash paid, outstanding penalty debt, applied penalty, carry-forward. Glossary contains no implementation detail.
