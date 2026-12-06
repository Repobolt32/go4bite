# 02: Owner release — hide and gate paid orders until the free-cancel window ends

**GitHub:** #40
**Blocked by:** None (can start immediately)
**Status:** ready-for-agent

**What to build:** A paid order becomes visible and acceptable to the owner only after the customer's free-cancel window. The window is measured from payment for online orders and from creation for COD. One configurable value drives the owner list, the confirmed-orders query, the bell/ring, the Accept button, and the client countdown; the server refuses acceptance inside the window.

## Acceptance criteria

- [ ] Every transition to paid stamps a payment timestamp: signature verification (including revived orders), the payment-captured webhook, and the payment-reconciliation job.
- [ ] The release anchor is payment time for online orders and creation time for COD.
- [ ] One shared policy function owns stage resolution, the free-cancel window, and the released predicate; no caller re-derives the window.
- [ ] The owner order list hides confirmed orders inside the window; the confirmed-orders query applies the same rule.
- [ ] Accepting an order inside the window is refused server-side with a stable error; the same action succeeds at the boundary.
- [ ] The client countdown is anchored on payment time, so the order record returned to the client carries it.
- [ ] The bell/ring and the Accept button become available together.
- [ ] The auto-reject copy mismatch is confirmed and either corrected or explicitly noted.

## Tests

- [ ] Online order paid at 40 s stays hidden until payment + 30 s.
- [ ] COD appears at creation + 30 s.
- [ ] Accept denied at 29.9 s and allowed at 30.0 s.
- [ ] All three payment paths stamp the timestamp.
