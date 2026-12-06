# 04: Rider earnings — show outstanding penalty debt

**GitHub:** #17
**Blocked by:** 02 (#14)
**Status:** ready-for-agent

**What to build:** A rider who owes money must see that clearly and see the debt carried
into the next payout, instead of a generic "Unsettled" state that implies money is coming.
This must work even when no settlement row exists yet.

## Acceptance criteria

- [ ] The earnings view shows "Rider owes owner ₹X" whenever outstanding debt is greater than zero, including when no settlement row exists.
- [ ] The dashboard penalty banner wording matches what will actually be deducted from the next payout.
- [ ] Positive, partial, and settled states are unchanged.
- [ ] Unit tests cover owed-without-settlement and owed-after-settlement.
