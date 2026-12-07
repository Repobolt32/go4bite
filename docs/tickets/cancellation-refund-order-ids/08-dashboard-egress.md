# 08: Owner dashboard — fetch only rendered columns and only rows changed since the last refresh

**Tracker reference:** #46 (reference only; do not create or edit the GitHub issue from this work)
**Blocked by:** no local ticket. Precondition: PR #53 (paid orders released after the free-cancel window) is merged, because it changes the same owner-list queries and adds `paid_at`.
**Blocks:** none

## What to build

The owner dashboard currently asks the database for every column (including
route polylines) for 50 orders every 15 seconds. Replace that with:

- an explicit list of the columns the order cards actually render, and
- a cursor-based refresh that fetches only rows changed since the last known
  `updated_at`, instead of re-reading the full 50-row window.

The initial page load must stay correct, and the browser must merge changed
rows by order id without losing or duplicating orders. Keep the release-window
filter from PR #53, anchored on `paid_at` for online orders and `created_at`
for COD.

## Acceptance criteria

- [ ] First load shows the same correct cards as before; every field the cards render is present, with no missing-field errors.
- [ ] A poll transfers only the fields the cards render; large unrendered fields such as route polylines are never sent to the browser.
- [ ] Rows that did not change are not re-fetched by the poll; only rows changed since the last refresh are.
- [ ] When an order changes between two polls, it appears exactly once with its new state; no order is duplicated and none disappears.
- [ ] Confirmed orders still respect the free-cancel release window: a paid online order stays hidden until its window ends.
- [ ] A dashboard left open through a full polling day stays inside the free database tier's egress allowance; a short written estimate of the transfer is kept with the change.

## Files likely to change

- `src/app/actions/ownerActions.ts` — `getOrdersForOwner`, `getConfirmedOrders`, and a shared rendered-column constant; cursor parameter.
- `src/app/admin/orders/page.tsx` — initial load uses the same column list.
- `src/components/owner/OwnerDashboardClient.tsx` — keep the last cursor and merge changed rows by id.
- `src/components/owner/OrderCard.tsx` — only if a field the card renders is missing from the column list.
- `src/types/orders.ts` and `src/types/database.types.ts` — only if a typed column list is added.

## Tests to write

- **Unit — action:** the query selects the explicit columns and no `*`; the cursor filter is applied; the confirmed-order release filter still uses the correct anchor.
- **Unit — client merge:** changed rows are merged by id, no duplicates, no lost updates across two polls; initial load is unchanged.
- **Integration/perf:** extend `src/tests/integration/perf-query-clamping.test.ts` if it covers query shape; assert the payload does not include route polylines.
- **Regression:** the owner card still renders the fields it needs from the reduced payload.

## Notes

- This ticket is independent of the refund work; it only shares the owner-list query with PR #53.
- Do not change the release-window rule itself; that is PR #53's job. Only preserve it while narrowing the query.
- The "Auto-reject in 5 min" bell copy is a pre-existing mismatch with the configured duration. Do not change it here; confirm the real value separately or leave it and note it.
