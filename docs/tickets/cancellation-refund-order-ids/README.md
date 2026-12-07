# Cancellation, refunds, order IDs — remaining tickets

This folder is the local working set for the work that is still unbuilt. It is
plain markdown only: **do not create or edit GitHub issues from here, and do not
use GitHub automation.** Tracker numbers in the tickets are references, not
instructions to touch GitHub.

The product and policy decisions live in `00-spec.md` (updated 2026-12-07) and
the short decision record in `todo.md` (2026-12-07). Where an older ticket or a
design reference disagrees with those two, the spec and the decision record win.

Ticket numbers 05, 07, 08, 09, and 10 are kept from the earlier set so existing
links and history stay valid. Tickets 01–04 and 06 were already built and were
removed; the numbers are not a build order. The build order is in this README
and in each ticket's "Blocked by" line.

## Already built — waiting to merge

| PR | Work |
|----|------|
| #49 | Gateway fee deducted at refund stages 1–3 |
| #50 | Stage-3 refund closes on the net entitlement; cancelled-orders page refreshes live |
| #51 | Friendly daily order number (`G4B-0042`) |
| #52 | 4-digit handover and pickup codes |
| #53 | Paid orders released to the owner only after the free-cancel window |

Merge order and conflicts are listed in `todo.md`. The tickets below assume
those PRs are merged; each ticket names the PR it depends on.

## Remaining work

| Local | Tracker ref | Title | Blocked by | Type |
|---|---|---|---|---|
| ENV-01 | — | Apply the penalty carry-forward migration | None | Environment |
| 05 | #43 | GST invoice number per financial year, allocated once at print | PR #51 merged | Product |
| 07 | #45 | Refund food GST, retain the ride fee when a rider is assigned, hide GST when tax is off | PRs #49 and #50 merged | Product |
| 08 | #46 | Owner dashboard fetches rendered columns and only changed rows | PR #53 merged | Product |
| 09 | #47 | Refund at cancel; handback records the return; failed refunds retry | 07 | Product |
| 10 | #48 | Tracking: Ready / out for delivery / delivered layouts and cancel sheet | 07, PR #52 merged | Product |
| 11 | — | Rider profile lock: block new orders while debt or an overdue return is open | 09, ENV-01 | Product |

## Recommended build order

The blocking edges give the dependency waves:

- **Wave 0 — environment:** ENV-01.
- **Wave 1 — independent, once their merge preconditions land:** 07, 08, 05.
- **Wave 2 — after 07:** 09, 10.
- **Wave 3 — after 09 and ENV-01:** 11.

For one agent working serially, the shortest path is:

1. **ENV-01** — apply the penalty migration. Settlement and ticket 11 need it.
2. **07** — fix the refund formula. This unblocks 09 and 10.
3. **09** — start the refund at cancel and record the handback.
4. **11** — lock the rider profile while debt or an overdue return is open.
5. **10** — tracking layouts and the itemised cancel sheet.
6. **05** — GST invoice serial.
7. **08** — owner dashboard egress.

05 and 08 do not block anything, so they can be swapped or run in parallel once
their PR preconditions are merged. 07 is the critical path because it unblocks
two tickets.

## Decisions these tickets carry

- Customer self-cancel until delivered; no owner approval and no owner contact.
- Paid orders are released to the owner only after the free-cancel window; the
  anchor is `paid_at` for online orders and `created_at` for COD (PR #53).
- Refund stages:
  - Stage 0 (inside the window): full total.
  - Stage 1 (after the window, no rider): total minus the restaurant fee minus
    the provider's gateway fee.
  - Stage 2 (rider assigned, not picked up): also keep the delivery/ride fee.
  - Stage 3 (picked up / out for delivery): same as stage 2.
- Food GST is always refunded. GST and GSTIN disappear when the owner has tax off.
- COD has no gateway fee.
- The stored cancellation refund is gross; the gateway fee is deducted exactly
  once at execution (PR #49). The preview may show it but never deducts it twice.
- The refund starts at cancel, including stage 3. A verified handback marks the
  return returned, pays the return leg and lets the penalty apply; it never
  starts or repeats the refund.
- A rider with outstanding penalty debt or an overdue return cannot accept new
  orders (ticket 11), but can still log in and see the debt.
- All order codes are 4 digits; the handover code is never printed and never
  shown in rider UI.
- `friendly_id` is a daily IST counter (`G4B-0042`); the GST invoice serial is
  per financial year and only for a TAX INVOICE.
- The tracking page follows `docs/design/references/` for layout only; the map
  stays static.

## Working these tickets

- One ticket per fresh context. Build it, run the tiered verification in the
  project rules, then start the next in a clean context.
- Database-touching tickets (05, 07, 09) run integration tests against the
  hosted test Supabase, not a local container.
- UI tickets (10, and the preview parts of 07) load the frontend design skills
  before editing.
- Each ticket owns its own additive migration. Do not bake restaurant-specific
  values into a migration; per-clone values go in the clone config.
- "Done" means the tier above the change passed. Do not claim a ticket is done
  without the verification output.

## Out of scope

- Multi-tenant keying, animated map, owner approval, 6-digit login OTPs, and
  renaming the printed `PICKUP CODE` label are explicitly out of scope in
  `00-spec.md`.

## Notes

- **Design references:** `docs/design/references/` is tracked on the
  `docs/design-references` branch. Two images are stale:
  `cancel-confirmation.png` shows "GST retained" and
  `tracking-out-for-delivery.png` says cancelling retains food GST. Ticket 07
  overrides both: food GST is refunded. The images also show `#G4B2048`; the
  agreed format is `G4B-0042`.
- **Auto-reject copy:** the "Auto-reject in 5 min" bell text is a pre-existing
  mismatch with the configured duration. It belongs to the already-built
  release-window work (PR #53); confirm the real value before changing it, or
  leave it and note it.
- **Tracker:** this folder is the working copy. Do not edit the GitHub issues
  from here.
