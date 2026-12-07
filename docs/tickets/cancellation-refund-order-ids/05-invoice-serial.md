# 05: Bill — one GST invoice number per financial year, allocated once at print

**Tracker reference:** #43 (reference only; do not create or edit the GitHub issue from this work)
**Blocked by:** no local ticket. Precondition: PR #51 (friendly daily order number) is merged, because it touches the same print payload and migration numbering.
**Blocks:** none

## What to build

When the owner has GST invoices enabled, the first TAX INVOICE print for an
order allocates a consecutive number for that financial year (for example
`INV/26-27/0001`) and reuses that same number on every reprint. When tax is off,
no invoice number is allocated or printed: the bill stays a plain receipt with
`Bill No` and no GSTIN.

The order number itself (the short daily number) is already handled by PR #51;
this ticket adds the separate GST invoice serial.

## Acceptance criteria

- [ ] The first TAX INVOICE print of an order is the moment its invoice number and financial year are created; nothing is allocated before that.
- [ ] Allocation is atomic per financial year: two simultaneous prints can never receive the same number.
- [ ] A reprint of the same order reuses the number already allocated to that order; it does not consume a new serial.
- [ ] The format is `INV/<financial year>/<zero-padded serial>` (for example `INV/26-27/0001`), at most 16 characters, consecutive within the financial year, and unique within that financial year.
- [ ] Nothing is allocated when `tax_enabled` is false; the bill says `RECEIPT`, shows `Bill No`, and has no GSTIN line.
- [ ] The printed bill shows `Invoice No:` when the order has one and `Bill No:` when it does not.
- [ ] The KOT keeps the order number and never shows the invoice number.

## Files likely to change

- `supabase/migrations/<new timestamp>_gst_invoice_serial.sql` — new additive migration (columns, per-financial-year counter, atomic allocate function). Renumber to the next free timestamp at build time; do not reuse a timestamp already in the folder.
- `src/app/actions/printActions.ts` — allocate/reuse the invoice number when building the print payload; only for a TAX INVOICE.
- `src/lib/printing/client.ts` — render `Invoice No:` / `Bill No:` and suppress GST lines and GSTIN when tax is off.
- `src/types/print.ts` — add the invoice number to the print payload.
- `src/types/database.types.ts` — regenerate for the new columns.
- `src/types/orders.ts` — expose the new columns on the order record if the print path reads them through it.
- `src/app/actions/restaurantProfileActions.ts` — only if the invoice setting needs to be surfaced; `tax_enabled` already exists.

## Tests to write

- **Unit — print action:** tax on allocates once; a second print reuses the number; tax off allocates nothing and prints `RECEIPT` / `Bill No`; the KOT keeps the order number.
- **Unit — print rendering:** bill shows `Invoice No:` when the payload has one and `Bill No:` otherwise; no GSTIN line when tax is off.
- **Integration (hosted test database):** serials are consecutive within a financial year; concurrent allocations receive distinct numbers; a reprint reuses the stored number; two financial years keep independent counters.

## Notes

- The spec allows one combined migration for paid-at, friendly ID, and invoice columns, but the paid-at and friendly-ID work already has its own migrations. Keep this ticket additive and self-contained so it can ship alone.