# 10: Tracking page — Ready, Out for delivery, and Delivered layouts, an itemised cancel sheet, and a progress bar that never goes negative

**Tracker reference:** #48 (reference only; do not create or edit the GitHub issue from this work)
**Blocked by:** 07 (itemised refund preview and GST suppression) and PR #52 (4-digit order codes) merged.
**Blocks:** none

## What to build

Replace the post-assignment five-row stepper and the prose cancel panel with the
three reference layouts. Keep the current static Google map image; do not build
an animated or live-updating map. Use the itemised preview data from ticket 07
for the cancel sheet, and make the progress bar safe at `created`.

### Ready

- Map visible.
- Rider card with a call button.
- Three-stage line: Confirmed / On the way / Delivered.
- Code placeholder.
- Cancel and Call Restaurant actions.

### Out for delivery

- Map visible.
- ETA pill.
- Rider name and call button.
- Three-stage line.
- 4-digit code card.
- "Need to cancel?" entry.

### Delivered

- No map.
- Receipt, View Bill, Rate, and Help.

### Cancel sheet

- Green refund headline.
- Itemised lines: Sub Total, GST (only when tax is on), Delivery fee, Order total, retained lines, Refund to you.
- A reason field and Keep / Cancel actions.

## Acceptance criteria

- [ ] Ready renders the map, rider card and call, the three-stage line, the code placeholder, and Cancel plus Call Restaurant.
- [ ] Out for delivery renders the map, ETA pill, rider name and call, the three-stage line, the 4-digit code card, and the "Need to cancel?" entry.
- [ ] Delivered renders no map and shows receipt, View Bill, Rate, and Help.
- [ ] The cancel sheet is itemised exactly as ticket 07 defines it, with a reason and Keep / Cancel.
- [ ] The post-assignment five-row stepper is gone, and the prose cancel panel is gone.
- [ ] The progress bar never renders a negative value at `created`.
- [ ] The map remains the current static image; no animated map is introduced.
- [ ] Every order code shown on the page is 4 digits; the handover code is never shown in rider UI.

## Files likely to change

- `src/components/OrderTracker.tsx` — the three states, the three-stage line, the code card, and the progress-bar fix.
- `src/components/TrackerSheet.tsx` — the sheet container and expand/collapse behaviour.
- `src/app/track/order/[id]/page.tsx` — pass the new preview data and any rider name/status props.
- `src/components/BillDetails.tsx` — if the delivered receipt reuses it.
- `src/components/track/RecentOrdersList.tsx` — only if it shares the tracking layout.
- `src/lib/trackerTextStyles.ts` — only if the new cards need shared text styles.
- `docs/design/references/` — reference only; do not edit the images.

## Tests to write

- **Component:** Ready state renders the map, rider card, three-stage line, placeholder, Cancel, and Call Restaurant.
- **Component:** Out-for-delivery state renders the ETA, rider, 4-digit code card, and cancel entry.
- **Component:** Delivered state renders no map and shows the receipt, View Bill, Rate, and Help.
- **Component:** the cancel sheet renders the itemised lines from the ticket 07 preview and shows Keep / Cancel.
- **Component:** at `created`, the progress bar width/value is never negative.
- **Action/page:** the tracking page passes the preview and rider data the new layout needs.
- **Regression:** the existing tracking tests (reconnect, rate limit, ETA, serverNow) stay green.

## Notes

- Design references live in `docs/design/references/` and are layout references only.
- `cancel-confirmation.png` shows "GST retained" and `tracking-out-for-delivery.png` says cancelling retains food GST. Ticket 07 overrides both: food GST is refunded.
- The images show `#G4B2048`; the agreed order-number format is `G4B-0042`.
- Keep the map static; an animated map is explicitly out of scope.
