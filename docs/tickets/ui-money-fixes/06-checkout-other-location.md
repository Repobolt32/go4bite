# 06: Checkout — "Other location" map picker

**GitHub:** #15
**Blocked by:** 05 (#13)
**Status:** ready-for-agent

**What to build:** Below the saved addresses, add an explicit "Other location" row that
opens a map picker so a customer can choose a new point (Swiggy/Zomato style). Detect
Location lives inside that picker instead of being the competing primary action. A
deliberate pin drop/fix confirms the address. The map loads only when the picker is opened.

**Skills:** frontend-design, tailwind-patterns, webapp-testing — load before editing.

## Acceptance criteria

- [ ] An "Other location" row appears below the saved address rows and opens the map picker.
- [ ] Detect Location remains available and keeps its exact label and button role (existing E2E specs click it).
- [ ] Choosing a custom pin sets address, coordinates, and fee, and unblocks submit.
- [ ] The map is not loaded until the picker or Detect is used.
- [ ] Existing E2E specs that click "Detect Location" still pass.
