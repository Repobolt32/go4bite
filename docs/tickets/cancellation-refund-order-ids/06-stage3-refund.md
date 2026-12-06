# 06: Cancelled orders — stage-3 refund closes itself and the page live-refreshes

**GitHub:** #44
**Blocked by:** 03 (#41)
**Status:** ready-for-agent

**What to build:** A dispatched-order refund closes itself when the provider reports it, without waiting for the daily sweep, and the cancelled-orders page shows current status while it is open.

## Acceptance criteria

- [ ] The refund-processed handler reads the cancellation stage and provider fee and compares the provider's lifetime refunded amount against the net entitlement.
- [ ] A fully refunded order closes to refunded; a partial refund stays retryable.
- [ ] Cancelled-order transitions revalidate the cancelled-orders page.
- [ ] The page polls while the tab is visible (about 20 seconds) and requests only the columns it renders.
- [ ] Tests cover the net-entitlement close, the partial case, and the revalidation behaviour.
