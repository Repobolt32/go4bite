# 05: Bill — per-financial-year GST invoice serial, allocated once at print

**GitHub:** #43
**Blocked by:** 01 (#39)
**Status:** ready-for-agent

**What to build:** When the owner has GST invoices enabled, printing an invoice allocates a consecutive per-financial-year serial (for example `INV/26-27/0001`) exactly once. When tax is off, the bill remains a plain receipt with no invoice number.

## Acceptance criteria

- [ ] Printing a TAX INVOICE allocates a per-FY invoice number atomically; a concurrent print reuses the already-allocated number for that order.
- [ ] The number is at most 16 characters, consecutive within the financial year, and unique per financial year.
- [ ] With tax off, no invoice number is allocated or printed; the bill says `RECEIPT` and `Bill No`.
- [ ] The bill prints `Invoice No` when present, otherwise `Bill No`; the KOT keeps the order number.
- [ ] The print payload carries the invoice number.
- [ ] Tests cover allocate-once, tax-off, and concurrent allocation at the database seam.
