# 04: Order codes — 4 digits everywhere (handover and pickup)

**GitHub:** #42
**Blocked by:** None (can start immediately)
**Status:** ready-for-agent

**What to build:** Both order codes — the customer handover code and the rider pickup code — become 4 digits everywhere they are generated, validated, displayed, or tested. The handover code stays invisible to the rider and is never printed.

## Acceptance criteria

- [ ] Delivery/handover and pickup codes are generated and validated as 4 digits across UI copy, rider screens, and tests.
- [ ] Pickup-code collision retries against restaurant-scoped active codes still work.
- [ ] The handover code is never printed on bill or KOT and never rendered in rider UI; a regression test proves the print payload never carries it.
- [ ] Admin 2FA and track-recovery OTPs remain 6 digits.
- [ ] Orders in flight at deploy remain verifiable, or are regenerated safely so no customer or rider is locked out.
- [ ] Tests cover generation, validation, the print-payload guarantee, and rider UI absence.

## Build note

Changing the format can invalidate codes minted before the deploy. Decide the transition explicitly: accept old and new formats for a window, or regenerate active codes for non-terminal orders. Do not silently strand an in-flight handover.
