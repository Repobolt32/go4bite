# 05: Checkout — default to a saved address without GPS

**GitHub:** #13
**Blocked by:** None (can start immediately)
**Status:** ready-for-agent

**What to build:** Checkout should preselect an address so the customer does not have to
press Detect Location to move forward. Default order: cached last-used address if it
matches a saved entry, else the most recently saved address, else nothing. Selecting a
saved row already confirms its location without GPS; keep that. Default selection must NOT
open the map (avoids a billable map load the customer never asked for).

**Skills:** frontend-design, testing-patterns — load before editing.

## Acceptance criteria

- [ ] With saved addresses but no matching cache, the most recently saved address is selected on load, its location and delivery fee are set, and location is confirmed.
- [ ] A cached last-used match still takes priority when present.
- [ ] No saved addresses => nothing selected (current behaviour unchanged).
- [ ] Default selection does not open or initialise the map.
- [ ] Unit tests for address book, checkout journeys, and cache hydration updated and green.
