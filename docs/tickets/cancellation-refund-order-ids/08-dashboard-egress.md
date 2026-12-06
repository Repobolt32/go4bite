# 08: Owner dashboard — fetch rendered columns and changes since last update

**GitHub:** #46
**Blocked by:** 02 (#40)
**Status:** ready-for-agent

**What to build:** The owner dashboard fetches only the columns its cards render and fetches changes since the last update, so the polling loop no longer causes egress beyond the free database tier.

## Acceptance criteria

- [ ] The owner order query selects only rendered columns; route polylines and other large unrendered fields are excluded.
- [ ] Polling fetches rows changed since the last known update instead of re-reading the full window every 15 seconds.
- [ ] The client merges updates without losing or duplicating orders.
- [ ] Initial page load remains correct.
- [ ] Tests cover the column selection and the cursor merge, including no lost updates.
