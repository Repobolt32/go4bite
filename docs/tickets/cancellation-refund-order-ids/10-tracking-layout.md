# 10: Tracking — Ready / out-for-delivery / delivered layouts and cancel sheet

**GitHub:** #48
**Blocked by:** 07 (#45), 04 (#42)
**Status:** ready-for-agent

**What to build:** The tracking page uses the reference layouts for Ready, Out for delivery, and Delivered, keeps the current static Google map, adds an itemised cancel sheet, and no longer renders a negative progress bar before confirmation.

**Skills:** frontend-design, tailwind-patterns, webapp-testing — load before editing.

## Acceptance criteria

- [ ] Ready shows the map, rider card and call, a three-stage line, a code placeholder, and Cancel plus Call Restaurant.
- [ ] Out for delivery shows the map, ETA, rider details, the three-stage line, the 4-digit code card, and a cancel entry.
- [ ] Delivered shows no map and offers receipt, View Bill, Rate, and Help.
- [ ] The cancel sheet is itemised (Sub Total / GST / Delivery fee / Order total / retained lines / Refund to you) with a reason and Keep/Cancel.
- [ ] The post-assignment five-row stepper and the prose cancel panel are gone.
- [ ] The progress bar never renders negative at created.
- [ ] The map remains the current static image; no animated map.
- [ ] Tests cover the three states, the cancel sheet, and the progress bar.

## Build note

The references live in `docs/design/references/` and are now tracked. Treat them as layout references only:

- `cancel-confirmation.png` shows "GST retained" — ticket 07 overrides it (GST is refunded).
- `tracking-out-for-delivery.png` says cancelling retains food GST — same override.
- The header shows `#G4B2048`; the agreed order-number format is `G4B-0042`.
