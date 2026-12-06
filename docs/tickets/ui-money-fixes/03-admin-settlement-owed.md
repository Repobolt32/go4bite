# 03: Admin settlement — settle penalty-only / owed weeks

**GitHub:** #16
**Blocked by:** 02 (#14)
**Status:** ready-for-agent

**What to build:** The admin payout panel must let the owner settle a rider whose week is
penalty-only or whose balance is negative, and show cash actually paid separately from
outstanding debt. Settle must no longer be blocked merely because the net balance is `<= 0`.

## Acceptance criteria

- [ ] Settle is enabled when unapplied penalties exist, even when the net balance is zero or negative.
- [ ] The panel shows outstanding penalty debt and cash actually paid as separate values.
- [ ] Settlement history reflects the carried debt and the cash paid.
- [ ] Existing positive-payout behaviour is unchanged.
- [ ] Unit tests cover penalty-only and owed-week enabling logic.
