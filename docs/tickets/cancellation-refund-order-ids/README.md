# Cancellation, refunds, order IDs — tickets

Local working copy for building this feature locally.
The GitHub tracker in `Repobolt32/go4bite` is the mirror: spec **#38**, tickets **#39–#48**.
Created 2026-12-06 from `todo.md` (§1–§11).

| Local | GitHub | Title | Blocked by | Status |
|-------|--------|-------|------------|--------|
| 01 | #39 | Order: professional daily order number (friendly ID) | — | ready-for-agent |
| 02 | #40 | Owner release: hide and gate paid orders until the free-cancel window ends | — | ready-for-agent |
| 03 | #41 | Refunds: deduct the provider gateway fee at stages 1–3, exactly once | — | ready-for-agent |
| 04 | #42 | Order codes: 4 digits everywhere (handover and pickup) | — | ready-for-agent |
| 05 | #43 | Bill: per-financial-year GST invoice serial, allocated once at print | 01 | ready-for-agent |
| 06 | #44 | Cancelled orders: stage-3 refund closes itself and the page live-refreshes | 03 | ready-for-agent |
| 07 | #45 | Refunds: include food GST and hide GST/GSTIN when tax is off | 03 | ready-for-agent |
| 08 | #46 | Owner dashboard: fetch rendered columns and changes since last update | 02 | ready-for-agent |
| 09 | #47 | Returns: handback OTP auto-triggers the refund, with a 10-minute sweep | 03, 06 | ready-for-agent |
| 10 | #48 | Tracking: Ready / out-for-delivery / delivered layouts and cancel sheet | 07, 04 | ready-for-agent |

## Frontier (no open blockers)

- **01** (#39) — friendly ID foundation; also unblocks 05
- **02** (#40) — release window; also unblocks 08
- **03** (#41) — gateway fee; unblocks 06, 07, 09
- **04** (#42) — 4-digit codes; unblocks 10

Recommended start order: **01 → 02 → 03 → 04**, then 05, 06, 07, 08, 09, 10 as they unblock.

## Working these tickets

- One ticket per fresh context. Build it, run the tiered verification, then start the next in a clean context.
- Database-touching tickets (01, 02, 05, 06, 07, 09) need integration tests against the hosted test Supabase, not just mocked unit tests.
- UI tickets (10, and the sheet/preview parts of 07) name the frontend skills to load before editing.

## Decisions carried by these tickets

See `00-spec.md` for the full rationale. The short version:

- Customer self-cancel until delivered; no owner approval or contact.
- Paid orders are released to the owner only after the free-cancel window; anchor is payment time for online, creation for COD; one config drives list, bell, accept, and client countdown.
- Refund stages 0–3; food GST is refunded; the provider's real fee is deducted once at stages 1–3; stage 3 retains the ride cost; COD has no gateway fee.
- `friendly_id` is a daily IST counter (`G4B-0042`); the GST invoice serial is per financial year and only for a TAX INVOICE.
- All order codes are 4 digits; the handover code is never printed and never shown in rider UI.
- The tracking page follows `docs/design/references/` for layout only; the map stays static.

## Local build notes

- **Migrations:** each ticket owns its own additive migration. If you prefer one combined migration for paid-at, friendly-ID, and invoice columns, serialize ticket 02 behind 01.
- **Design references:** `docs/design/references/` is now tracked (branch `docs/design-references`, commit `9e86e63`). Two images are stale: `cancel-confirmation.png` shows "GST retained" and `tracking-out-for-delivery.png` says "retains … food GST". Ticket 07 overrides both: food GST is refunded. The images also show `#G4B2048`; the agreed format is `G4B-0042`.
- **Tracker:** GitHub and this folder hold the same tickets. If they diverge, treat the GitHub issue as canonical and update the local file with it.
