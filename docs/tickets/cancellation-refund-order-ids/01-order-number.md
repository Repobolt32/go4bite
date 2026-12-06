# 01: Order — professional daily order number (friendly ID)

**GitHub:** #39
**Blocked by:** None (can start immediately)
**Status:** ready-for-agent

**What to build:** Every order carries a short, human-readable number of the form `PREFIX-0042`, assigned when the order is created, reset daily at IST midnight, and printed everywhere an order is referenced. Historical orders are backfilled so no surface shows a blank number or a raw identifier fragment.

## Acceptance criteria

- [ ] New orders get a unique friendly number at insert; the serial resets per IST order day and widens beyond 4 digits when a day exceeds 9999 orders.
- [ ] Existing orders are backfilled in creation order per IST day.
- [ ] The prefix is configuration-driven (default `ORD`); this clone configures its own prefix; no restaurant-specific string is baked into migrations, code, or tests.
- [ ] A unique index prevents duplicate (order day, friendly number) pairs.
- [ ] Tracking header, owner order card, bill, KOT, and WhatsApp render the number through the shared formatter; none shows blank or a raw UUID fragment when a friendly number exists.
- [ ] Legacy rows without a friendly number still fall back safely.
- [ ] Integration tests cover the trigger, IST reset, backfill, and uniqueness; component tests cover display.
