# 07: Admin order card — de-emphasise disabled delivery action

**GitHub:** #18
**Blocked by:** None (can start immediately)
**Status:** ready-for-agent

**What to build:** Trim the visual weight of the out-for-delivery action row without
demoting the only enabled action. On rider-assigned orders, Override is the only live
control; on non-rider orders, Delivered is. Keep the live control comfortably tappable and
de-emphasise the disabled one instead of hiding or shrinking the live one.

**Skills:** frontend-design, tailwind-patterns — load before editing.

## Acceptance criteria

- [ ] On rider orders, Override remains enabled and comfortably tappable.
- [ ] The disabled Delivered control is visually secondary and does not compete with the live action.
- [ ] Accessible names "Override" and "Delivered" are unchanged; the existing owner-delivery-override and acceptance-payout E2E specs pass.
- [ ] No handler or behaviour change.
