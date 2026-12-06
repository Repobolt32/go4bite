# TODO — cancellation, refund, order ID (2026-12-06)

Status: decisions final (2026-12-06). **No product code changed yet.** Tickets are drafted in §11 and not published.
The old tracking/delivery R1–U4 notes were removed from this file.
`docs/handoffs/2026-12-06-rider-tracking-refactor.md` is stale (still says keep 6-digit, don't print) — rewrite when implementation starts.

## 1. Cancellation policy — final

- Customer can self-cancel until **delivered**. Allowed statuses already: `created, confirmed, preparing, ready, out_for_delivery` (`orderActions.ts:66-72`); post-delivery blocked by `delivered_at`.
- **No owner approval, no owner contact.** Owner dashboard only *logs* the cancelled order and its refund status.
- Restaurant cancellation fee stays; owner sets it in Settings (`restaurant_settings.cancellation_fee`).
- Free-cancel window 30 s stays.

### Release to owner — new decision (2026-12-06)

A paid order must become acceptable to the owner only **after the free-cancel window** — 30 s now, 60 s later. One value drives the POS ring, the bell, and the Accept button. COD: counted from creation.

Current state:
- The bell/new-order alert already waits 30 s, but anchored to `created_at`: `getConfirmedOrders` filter (`ownerActions.ts:1525-1540`) and the client timer `NEXT_PUBLIC_GRACE_PERIOD_MS` (`admin/layout.tsx:98-120`, `.env.example:71` = 30000).
- Gaps: (a) online orders can pay *after* 30 s, so `created_at + 30 s` has already passed and the order pops up immediately; (b) `getOrdersForOwner` (main dashboard list) has **no** grace filter (`ownerActions.ts:1496-1518`), so the order is visible and Accept-able at once; (c) `acceptOrder` has no time gate (`ownerActions.ts:81-99`); (d) the 30 000 constant is duplicated.

Fix:
1. Add `orders.paid_at timestamptz`; set it at every `payment_status → paid` transition: `verifyPaymentSignature` (normal + revive), `payment.captured` webhook, `reconcile-payments` cron.
2. Anchor = `paid_at` for online, `created_at` for COD (`coalesce(paid_at, created_at)`).
3. One grace config (30 s now, 60 later) used by the list query, the confirmed query, the client timer, and `acceptOrder`.
4. `getOrdersForOwner` hides confirmed orders still inside the window; `acceptOrder` refuses server-side inside the window (return `{ success:false, error:'Order is still in the cancellation window' }`).
5. Client anchor must come from `paid_at`, so `toOrderRecord` / `OrderRecord` needs the field.
6. Bell copy "Auto-reject in 5 min" is a separate pre-existing mismatch with `auto_reject_minutes` — confirm the real value before touching.

Tests: online paid at t=40 s hidden until paid_at+30 s; COD shown at created+30 s; accept denied at 29.9 s, allowed at 30.0 s.


## 2. Refund formulas — final

| Stage | When | Refund | Retained |
|---|---|---|---|
| 0 | ≤30 s | full total | nothing |
| 1 | after 30 s, no rider | total − fee − gateway | fee, gateway |
| 2 | rider assigned, not dispatched | total − fee − gateway | fee, gateway (no ride cost) |
| 3 | rider picked up / on the way | total − fee − delivery fee (ride cost) − gateway | fee, ride cost, gateway |

- **Food GST is refunded.** Remove the `foodGst` retention in `computeCancellationRefund` (`cancellation.ts:72-90`). Legal basis: s.34 CGST credit note reduces taxable value and tax on cancellation (Circular 188/20/2022 is about the case where the credit-note window already expired — not ours). `[verified: indiafilings.com, gstcouncil.gov.in cir-188-20-2022]`
  - Platforms do not give a usable precedent: Swiggy's policy keeps 100% after the restaurant accepts (prepaid → no refund), Zomato requires the restaurant's permission. So follow the law, not them. `[verified: swiggy.com/refund-policy, zomato.com/policies/terms-of-service]`
- **GST only when the owner turned it on.** `restaurant_profile.tax_enabled` already switches the bill between `TAX INVOICE` + CGST/SGST lines and `RECEIPT` with no tax lines (`bill.js:22-25,52,69-75`; `printActions.ts:120`). Remaining: also suppress the `GSTIN:` line when tax is off (`bill.js:50`), and never show a GST line in the new cancel sheet when it is off.
- **Gateway fee = Razorpay's real `payment.fee`** (MDR + GST, paise), not an estimate. Today deducted only at stage 3 (`refundAmount.ts:64-70`); extend to stage ≥ 1.
- **Deduct gateway in exactly one place:** execution (`resolveStageRefundAmountPaise`). Keep `cancellation_refund_amount` gross; `buildCancelPreview` reads `payment.fee` for display only. `orderActions.ts:1380` passes the computed amount as an override — deducting in both places would double-charge.
- Rider `return_leg_earning` stays a restaurant cost — customer not charged twice.
- COD: no gateway fee (no captured payment).

## 3. Owner cancelled-orders sections — final

Existing Pending / Completed tabs are correct (`CancelledOrdersClient.tsx:47-53`). Keep the UI; fix the movement.

- **Bug:** `handleRefundEvent` compares `amount_refunded` to the *gross* entitlement (`webhookHandlers.ts:453-459`); the stage-3 refund is net of the provider fee, so it never closes. Fix: select `cancellation_stage`, fetch `payment.fee`, use `resolveStageRefundAmountPaise`.
- **No live refresh:** server-rendered page, no realtime/poll. Add `revalidatePath('/admin/cancelled-orders')` on transitions + visible-tab poll (~20 s).
- **Stage-3 refund is owner-gated** by `confirmFoodReturn` (`ownerActions.ts:1866`). Fix: rider handback OTP verification auto-sets the return to `returned` and calls `executeRefund` (`returnOtpActions.ts:119-125`). Owner only views.
- Crons are daily (`vercel.json`: recover-refunds 00:00, returns-sla 02:00); Hobby caps at 1/day, so auto-cancelled paid orders can wait ~24 h. Fix: GitHub Actions every ~10 min hitting `/api/cron/recover-refunds` + `/returns-sla` (free), or Vercel Pro.

## 4. Codes — final

- **All order codes 4-digit. No 6-digit order code anywhere.**
  - `src/lib/deliveryCode.ts:5,27` — `^\d{4}$`, `nextInt(0, 10_000)`, `padStart(4)`.
  - `src/lib/pickupCode.ts:6` — `PICKUP_CODE_LENGTH = 4`.
  - Copy/tests: `OrderTracker.tsx:680`, `DeliveryConfirmationModal.tsx:111,210,222`, `PickupCodeDisplay.tsx:81`, `riderActions.server.ts:802` + tests.
- Leave admin 2FA and track-recovery OTP at 6 — login codes, not order codes.
- 4-digit collision handling already exists: `mintPickupCode` retries 5× against restaurant-scoped active codes (`pickupCode.ts:14-42`) and `generateOtpCode` accepts 4. No extra work.
- Printed `PICKUP CODE` on bill/KOT already exists (`kot.js:17-24`, `bill.js:87-95`). **Leave the label; do not rename.**
- **Customer handover code must NEVER be printed on bill/KOT and must never reach rider UI.** Today it is not printed and the rider only inputs it. Add a test asserting the print DTO never carries it.

## 5. Professional order ID — final design

Today: `friendly_id` exists, `formatFriendlyId` prints it, **nothing generates it** → bills print `#<uuid8>`, tracking header can be blank (`track/order/[id]/page.tsx:337`). Evidence: `docs/plans/2026-11-07-rider-penalty-visibility-PLAN.md:983`.

Two identifiers:

| Identifier | Example | Purpose |
|---|---|---|
| `friendly_id` | `G4B-0042` | customer/rider/admin order number |
| `invoice_number` | `INV/26-27/0001` | GST invoice serial — **only when `tax_enabled`** |

What the platforms actually do (researched 2026-12-06):
- Zomato receipts show a **10-digit** `Order ID` (samples: 5930750336, 5430845846). `[observed on uploaded receipts; no official spec published]`
- Swiggy shows a **15-digit** `#175534188576105`. `[unverified — single support tweet]`
- Neither is "readable". The short number staff/customers say out loud is the restaurant's own bill/token number. So use a short daily token, not a long ID.

Design:
1. `order_daily_counters(order_day date PRIMARY KEY, last_serial int)`.
2. `BEFORE INSERT` trigger: `order_day = (created_at AT TIME ZONE 'Asia/Kolkata')::date`, atomically bump the counter, set `friendly_id = prefix || '-' || lpad(serial::text, 4, '0')`. Over 9999/day widens to 5 digits (never at 30/day).
3. `restaurant_profile.order_prefix TEXT DEFAULT 'ORD'`; this clone sets `G4B` in `docs/clone-config.sql`. Changeable later with the restaurant name.
4. Backfill existing rows by day, then `created_at` order.
5. Unique index `(order_day, friendly_id)`.
6. `orders.invoice_number`, `orders.invoice_fy`; `restaurant_invoice_counters(fy, last_serial)`; RPC `allocate_invoice_number(fy)` → `INV/{FY}/{0001}` (≤16 chars, consecutive, unique per FY, CGST Rule 46(b)). Allocated only for a TAX INVOICE.

App:
- Bill print allocates the invoice number once **only when `taxEnabled`** (atomic claim, re-read on race); `PrintDTO` gets `invoiceNumber`; `bill.js` prints `Invoice No:` when present, else `Bill No:`. KOT keeps the order number.
- Replace raw `friendly_id` displays with `formatFriendlyId` (tracking page, `OrderCard`, WhatsApp).
- Known limit: an invoice printed then cancelled needs a s.34 credit note — not built.

## 6. Tracking page — final

Follow `docs/design/references/` **except the map**: keep the current Google map image; do not build the animated map.

- **Ready:** map visible, rider card + call, 3-stage line (Confirmed / On the way / Delivered), code placeholder, Cancel + Call Restaurant.
- **Out for delivery:** map, ETA pill, rider name + call, 3-stage line, 4-digit code card, "Need to cancel?".
- **Delivered:** no map; receipt + View Bill + Rate + Help.
- **Cancel sheet:** green refund headline, itemised bill (Sub Total / GST / Delivery fee / Order total / retained lines / Refund to you), reason, Keep / Cancel.
- Replaces the five-row stepper post-assignment and the prose cancel panel (`OrderTracker.tsx:793-958`).
- Fix the negative progress bar at `created` (`:468`, `:700`).

## 7. Dropped

- Multi-tenant / `restaurant_settings` keying — single restaurant per clone. No change.

## 8. Execution order

1. Migration: `orders.paid_at` + `friendly_id` + `invoice_number` + counters (one migration).
2. Release to owner: grace anchored on `paid_at`, 30 s/60 s config, hide from list, gate `acceptOrder`.
3. Gateway fee stages 1–3 + preview line.
4. Stage-3 webhook fix + `revalidatePath` + visible-tab poll.
5. Auto-release refund on handback OTP; 10-minute sweep scheduler.
6. Drop food-GST retention; itemise cancel sheet; hide GSTIN when tax is off.
7. 4-digit conversion (delivery + pickup).
8. Tracking layout per references, static Google map.
9. Dashboard query: column list + `updated_at` cursor (Supabase egress).

## 9. Answers (2026-12-06)

1. GST on cancelled food — **refund it** (§2).
2. Invoice number — **yes**, per FY, only when the owner has GST invoices on.
3. Prefix — **configurable** with the restaurant name; this clone uses `G4B`.
4. Scheduler — the refund sweep must run every ~10 min. Vercel Hobby cannot (cron once/day); Vercel Pro can (per minute). GitHub Actions is just a free timer that calls the URL — only needed while on Hobby.

## 10. Hosting — 1,000 orders/month (~33/day)

Verified limits:
- **Vercel Hobby**: 1M function invocations, 100 GB transfer — traffic is a non-issue. Cron **once per day only**. Terms §4: Hobby is for "personal or non-commercial use"; a restaurant taking money is commercial. `[verified: vercel.com/docs/cron-jobs/usage-and-pricing, vercel.com/legal/terms]`
- **Vercel Pro**: $20/mo, cron per minute.
- **Supabase Free**: 500 MB DB, 5 GB egress, 1 GB storage, 2 projects, paused after 1 week of low activity. `[verified: supabase.com/pricing]`
- **Netlify Free**: commercial use allowed, but 300 credits/month shared by deploys, bandwidth, requests — can run out on an SSR app.
- **VPS** (~₹400–700/mo): Node + system cron + Caddy; you own uptime, SSL, backups. No function or cron limits.

**Egress is the real free-tier limit.** `getOrdersForOwner` selects `*` (includes `route_polyline`) on 50 rows every 15 s (`ownerActions.ts:1496-1501`). At ~2–5 KB/row that is 24–60 MB/hour, roughly **6–14 GB/month** with the dashboard open 8 h — over Supabase Free's 5 GB. Fix before any live test: select only the columns the cards render, and fetch changes by `updated_at` cursor. This also cuts Vercel function time.

Recommendation: test month on **Vercel Pro $20 + Supabase Free $0**. Use Hobby only if the month is closed-door testing with no real money; otherwise it breaks the terms. Do not use AWS EC2 at this volume — a small VPS is the same work for less. After the test: keep Pro, or move to a VPS if the monthly fee matters more than convenience.

**Can the real deployment stay on Vercel Free? No.** Terms §4 (last updated 2026-10-19): "You shall only use the Services under a Hobby plan for your personal or non-commercial use." Vercel's paused-account article (Oct 2026) names commercial use on Hobby as a frequent trigger; the site returns `503 DEPLOYMENT_PAUSED` and there is no grace period. `[verified: vercel.com/legal/terms, vercel.com/kb commercial-use article]` The only free windows are the 14-day Pro trial and preview/dev use of a personal project. A restaurant taking orders is commercial from day one.

## 11. Ticket breakdown — drafted, not published

Ordered by dependency. Frontier (can start now): 1, 3, 4, 8.

1. **Professional order number** — blocked by: none. Every order gets `G4B-0042` (daily 4-digit counter, IST midnight reset), old orders backfilled; tracking header, order card, bill, KOT, WhatsApp all show it; never blank.
2. **GST invoice serial** — blocked by 1. TAX INVOICE gets `INV/26-27/0001` allocated once at print; with GST off the bill stays a plain `RECEIPT` with no invoice number.
3. **Release to owner after the free-cancel window** — blocked by: none. Paid order hidden from the owner list and un-acceptable until 30 s after payment (60 s later, one config); COD from creation; POS ring and bell fire at the same moment; `acceptOrder` refuses inside the window.
4. **Gateway fee at stages 1–3** — blocked by: none. Refund deducts Razorpay's real `payment.fee` from stage 1, once, in one place; cancel preview shows the line.
5. **Stage-3 refund closes by itself** — blocked by 4. `refund.processed` compares to the net entitlement; Pending → Refunded without the daily sweep; owner page live-refreshes.
6. **Auto-refund on rider handback** — blocked by 4, 5. Handback OTP marks the return returned and triggers the refund with no owner click; 10-minute sweep covers failures.
7. **Refund food GST + itemised cancel sheet** — blocked by 4. GST included in the refund (s.34 credit note); line-item cancel sheet, no "GST retained"; GST/GSTIN hidden when the owner has tax off.
8. **4-digit codes everywhere** — blocked by: none. Handover and pickup codes 4 digits across generation, UI copy, rider screens, tests; handover code still never printed, never in rider UI; regression test proves it.
9. **Tracking page layout** — blocked by 7, 8. Ready / out-for-delivery / delivered layouts per references, static Google map, 3-stage line, 4-digit code card, cancel entry, negative progress bar fixed.
10. **Dashboard egress fix** — blocked by 3. Owner dashboard fetches only rendered columns and changes since last `updated_at`; cuts Supabase egress to fit the free tier.
