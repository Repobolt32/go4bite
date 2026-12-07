# Spec: cancellation, refunds, order IDs, and tracking

**GitHub:** #38
**Created:** 2026-12-06
**Source:** `todo.md` decisions (2026-12-06, updated 2026-12-07)

## Problem Statement

Customers can cancel an order today, but the refund rules, the moment an order reaches the restaurant, the order identifier, and the tracking page are all inconsistent or incomplete:

- A paid online order can land in front of the owner immediately, because the release delay is anchored on order creation while payment may complete later. The owner's main order list has no delay at all, and the accept action has no server-side gate, so staff can start cooking food that is still inside the customer's free-cancel window.
- Refund arithmetic is inconsistent. Food GST is retained on cancellation even though a GST credit note reduces the taxable value and the tax; the gateway fee is deducted only at one late stage; and the provider's real fee is not used at earlier stages. The cancelled-orders page compares a net refund against a gross entitlement, so a dispatched-order refund can stay Pending forever and depend on a once-a-day sweep.
- Order codes are 6 digits, which is hard to read aloud, and `friendly_id` exists but nothing generates it, so bills can print a raw UUID fragment and the tracking header can be blank. There is no invoice serial for GST invoices.
- The tracking page keeps a five-row stepper after a rider is assigned and shows a cancel panel in prose; the progress bar can render negative before confirmation.
- The owner dashboard selects every column (including route polylines) for 50 rows every 15 seconds, which pushes Supabase egress past the free tier.

## Solution

Make cancellation a single, consistent policy with one time-window source of truth:

- A customer may self-cancel until delivery, with no owner approval. The restaurant retains its configured cancellation fee; the free-cancel window stays 30 seconds (60 later).
- A paid order is released to the owner only after the free-cancel window, measured from payment (`paid_at`) for online orders and from creation for COD. The order list, the confirmation bell/POS ring, the Accept button, and the client countdown all use the same window, and the server refuses acceptance inside it.
- Refunds follow four stages and start immediately when the customer cancels. At every paid stage the provider's real fee is deducted exactly once at execution; food GST is refunded when the owner has tax enabled; GST and GSTIN are absent when tax is off. A rider-assigned order retains the delivery/ride cost, whether or not the rider has picked up. The handback only records the return and the rider's accountability; it does not gate the refund. Failed refunds are retried by the existing recover-refunds cron.
- Every order gets a short, daily, human-readable number (for example `G4B-0042`) reset at IST midnight, printed on bill, KOT, tracking, order cards, and WhatsApp. GST invoices additionally get a per-financial-year serial (for example `INV/26-27/0001`) allocated once at print, only when the owner has GST invoices on.
- All order codes become 4 digits: the customer handover code and the rider pickup code. The handover code is never printed and never shown in rider UI. Admin 2FA and track-recovery OTP stay 6 digits because they are login codes, not order codes.
- The tracking page adopts the reference layouts for Ready, Out for delivery, and Delivered, keeps the current static Google map, adds an itemised cancel sheet, and fixes the negative progress bar.
- The owner dashboard fetches only the columns the cards render and changes since the last update, keeping Supabase egress inside the free tier.

## User Stories

1. As a customer, I want to cancel my order at any time before it is delivered, so that I am not stuck with an order I no longer want.
2. As a customer, I want cancellation to be self-service with no owner approval or phone call, so that it is predictable and fast.
3. As a customer, I want my first 30 seconds to be free, so that I can correct a mistake without paying a cancellation fee.
4. As a customer, I want the cancellation sheet to show the retained lines and the exact refund before I confirm, so that there are no surprises.
5. As a customer, I want food GST refunded when I cancel, so that I am not taxed on food I never received.
6. As a customer, I want a cancellation before a rider is assigned to retain only the restaurant fee and the gateway fee, so that I am not charged for a ride that never happened.
7. As a customer, I want a cancellation while a rider is assigned, even before pickup, to retain the ride cost, so that the rider is paid for accepting the order.
8. As a customer, I want the refund to start automatically, so that I do not have to chase the restaurant.
9. As a customer, I want to see the refund status on the tracking page, so that I know when the money is on its way.
10. As a customer with a COD order, I want the same cancellation behaviour, with no gateway fee, so that cash orders are not penalised.
11. As an owner, I do not want a paid online order to appear or ring before the customer's free-cancel window ends, so that I do not start cooking an order that is about to cancel.
12. As an owner, I want the bell, the POS ring, and the Accept button to become available at the same moment, so that staff are not confused by contradictory signals.
13. As an owner, I want the server to refuse an acceptance inside the window even if the UI is bypassed, so that the rule cannot be defeated.
14. As an owner, I want COD orders released from creation, so that counter and cash orders are not delayed by an online-payment rule.
15. As an owner, I want one configurable window value to drive every surface, so that changing 30 seconds to 60 later is a single change.
16. As an owner, I want the provider's real gateway fee deducted from stage 1 onward, exactly once, so that my refund accounting matches my Razorpay statement.
17. As an owner, I want the gateway fee never deducted twice, so that the customer is not under-refunded.
18. As an owner, I want the delivery/ride cost retained when a rider is assigned, so that the rider is paid for accepting the order.
19. As an owner, I want the cancelled-orders page to move a fully refunded order from Pending to Refunded on its own, so that I do not reconcile by hand.
20. As an owner, I want the cancelled-orders page to refresh while I am looking at it, so that status does not go stale.
21. As an owner, I want refunds that fail to be retried automatically, so that money is not stuck.
22. As an owner, I want the rider's handback OTP to close the return without my click, so that the return leg and penalty settle without an owner action.
23. As an owner, I want to view cancelled orders and their refund status, so that I retain visibility without being part of the approval loop.
24. As an owner, I want GST lines and GSTIN hidden when I have tax off, so that my receipts are accurate.
25. As an owner, I want a printed invoice to carry a sequential per-financial-year invoice number when tax is on, so that I can issue compliant GST invoices.
26. As an owner, I want the bill to fall back to a plain bill number when tax is off, so that non-GST receipts are not mislabelled.
27. As an owner, I want the order-number prefix to be configurable per restaurant clone, so that each clone can carry its own brand.
28. As an owner, I want bills, KOTs, the tracking page, order cards, and WhatsApp to show the same short order number, so that staff and customers never compare mismatched identifiers.
29. As an owner, I want a printed-then-cancelled invoice to be recognised as needing a credit note later, so that the known limit is explicit.
30. As a rider, I want a 4-digit pickup code, so that it is easy to read at the counter.
31. As a rider, I want to enter the customer's 4-digit handover code without ever seeing it on my screen, so that it proves the handover happened in person.
32. As a rider, I want confirming the handback to record the return, so that the return leg and penalty settle without waiting for the owner.
33. As a customer, I want a 4-digit handover code, so that it is easy to read to the rider.
34. As a customer, I never want my handover code printed on a bill or KOT, so that it cannot be used by someone else.
35. As a customer, I want a Ready screen with the map, rider card and call button, a three-stage line, and a cancel entry, so that I know what is happening.
36. As a customer, I want an Out-for-delivery screen with the ETA, rider details, a 4-digit code card, and a cancel entry, so that I can act if plans change.
37. As a customer, I want a Delivered screen with a receipt, View Bill, Rate, and Help, and no map, so that the page is about the completed order.
38. As a customer, I want an itemised cancel sheet showing Sub Total, GST, Delivery fee, Order total, retained lines, and Refund to you, so that the refund is transparent.
39. As a customer, I want the progress bar never to render negative before confirmation, so that the page does not look broken.
40. As the operator, I want the owner dashboard to fetch only rendered columns and changes since the last update, so that Supabase egress stays inside the free tier.
41. As the operator, I want failed refunds retried automatically, so that money is not stuck indefinitely.
42. As the operator, I want the commercial-use hosting limit documented, so that the deployment plan is not based on an ineligible free tier.
43. As a developer, I want one module to own the cancel/release window, so that the rule is not duplicated across four callers.
44. As a developer, I want the order-number counters enforced in the database, so that concurrent orders cannot collide.
45. As a developer, I want the invoice serial allocated atomically, so that two simultaneous prints cannot share a number.
46. As an owner, I want a rider with outstanding cancelled-order debt or an overdue return blocked from accepting new orders, so that the debt is recovered before more work is assigned.
47. As a rider, I want the cancelled-order money and any debt visible on my dashboard, so that I know what settlement will pay or deduct.

## Implementation Decisions

### Cancellation policy

- Customer self-cancel is allowed from `created`, `confirmed`, `preparing`, `ready`, and `out_for_delivery`; `delivered_at` blocks it after delivery. Existing status guard is retained.
- No owner approval and no owner contact. The owner dashboard only displays cancelled orders and their refund status.
- The restaurant cancellation fee remains, configured in settings. The free-cancel window is one config value: 30 seconds now, 60 later.

### Release to owner after the free-cancel window

- Add `orders.paid_at timestamptz`, stamped on every `payment_status -> paid` transition: signature verification (normal and revived orders), the `payment.captured` webhook, and the payment-reconciliation cron.
- The release anchor is `coalesce(paid_at, created_at)`: payment time for online orders, creation time for COD.
- One pure time-policy function owns stage resolution, the free-cancel window, and the released predicate. The owner list query, the confirmed-orders query, the accept action, and the client countdown all consume it; no caller re-derives the window.
- The main owner list hides confirmed orders still inside the window. The accept action refuses server-side inside the window with a stable error message. The client countdown is anchored on `paid_at`, so the order record returned to the client must carry it.
- The bell/POS copy that mentions an auto-reject duration is a pre-existing mismatch with the real auto-reject setting; confirm the real value before changing the copy.

### Refund formula (final)

| Stage | When | Refund | Retained |
|---|---|---|---|
| 0 | inside the free-cancel window | full total | nothing |
| 1 | after the window, no rider assigned | total minus restaurant fee minus gateway fee | restaurant fee, gateway fee |
| 2 | rider assigned, not picked up | total minus restaurant fee minus delivery/ride cost minus gateway fee | restaurant fee, ride cost, gateway fee |
| 3 | rider picked up / out for delivery | total minus restaurant fee minus delivery/ride cost minus gateway fee | restaurant fee, ride cost, gateway fee |

- Food GST is refunded. The food-GST retention is removed from the cancellation calculation. Legal basis: a section 34 CGST credit note reduces the taxable value and the tax on cancellation; the circular about an expired credit-note window does not apply here.
- GST appears only when the owner has tax enabled. When tax is off, the bill is a plain receipt with no CGST/SGST lines and no GSTIN line, and the cancel sheet shows no GST line.
- The gateway fee is the provider's real `payment.fee` (MDR plus GST, in paise), not an estimate. It is deducted from stage 1 onward.
- The gateway fee is deducted in exactly one place: refund execution. The stored cancellation refund amount remains gross; the pre-cancel preview reads the provider fee for display only. Deducting in both execution and preview would double-charge.
- COD orders have no gateway fee because no payment was captured.
- The rider's return-leg earning stays a restaurant cost and is not charged to the customer again.

### Refund lifecycle

- The `refund.processed` handler compares the provider's lifetime refunded amount against the net entitlement: it must read the cancellation stage and the provider fee, and use the stage-aware refund resolver. Today it compares against the gross entitlement, which is why a dispatched-order refund never closes.
- Transitions revalidate the cancelled-orders path, and the visible page polls while the tab is active (about 20 seconds).
- The refund starts when the customer cancels, at every stage. A verified handback OTP marks the return as returned; it does not start the refund, which already ran. It records the return so the return leg is paid and the penalty applies. The owner only views.
- The cancelled leg is paid at settlement even if the rider never picked up. Nothing is withheld from the rider at cancel time. If the rider had the food and did not return it, the return stays open, the penalty applies at settlement, and the rider is blocked from accepting new orders while `outstanding_penalty_debt > 0` or the return is past SLA. The rider can still log in and see the debt.
- Failed refund executions are retried by the existing `recover-refunds` daily cron. A ~10-minute sweep is optional, only if a day-long retry delay is unacceptable.

### Order identifiers and codes

- All order codes are 4 digits. Both the delivery/handover code and the pickup code use 4-digit generation, validation, UI copy, and tests. No 6-digit order code remains.
- Admin 2FA and track-recovery OTP stay 6 digits because they are login codes.
- Four-digit collision handling already exists for pickup codes: bounded retries against restaurant-scoped active codes. No extra collision machinery is required.
- The printed `PICKUP CODE` label remains; it is not renamed.
- The customer handover code is never printed on bill or KOT and never reaches rider UI. A regression test asserts the print DTO never carries it.
- `friendly_id` generation: a daily counter table keyed by IST order day; a before-insert trigger atomically increments the day's serial and sets the friendly ID as prefix plus a zero-padded 4-digit serial (widening to 5 digits beyond 9999/day). The prefix comes from restaurant profile configuration, default `ORD`; each clone sets its own (this clone uses `G4B` via its clone config). Existing rows are backfilled by day in creation order. A unique index on order day plus friendly ID enforces no duplicates.
- GST invoice serial: an invoice number and financial year on the order, a per-financial-year counter, and an atomic allocate function returning `INV/{FY}/{0001}` (at most 16 characters, consecutive, unique per financial year, per CGST Rule 46(b)). The number is allocated only when a TAX INVOICE is printed, exactly once; on a race, re-read the order and reuse the allocated number. The print payload carries the invoice number; the bill prints `Invoice No:` when present, otherwise `Bill No:`. The KOT keeps the order number.
- Raw friendly-ID displays are replaced with the shared formatter on the tracking page, order cards, and WhatsApp.
- Known limit: an invoice printed and then cancelled needs a section 34 credit note, which is not built.

### Tracking page

- Follow the reference designs except for the map: keep the current static Google map image and do not build the animated map.
- Ready: map visible, rider card and call, a three-stage line (Confirmed / On the way / Delivered), code placeholder, Cancel and Call Restaurant.
- Out for delivery: map, ETA pill, rider name and call, three-stage line, 4-digit code card, "Need to cancel?" entry.
- Delivered: no map; receipt, View Bill, Rate, Help.
- Cancel sheet: green refund headline, itemised bill (Sub Total / GST / Delivery fee / Order total / retained lines / Refund to you), reason, Keep / Cancel.
- This replaces the five-row post-assignment stepper and the prose cancel panel.
- Fix the negative progress bar at `created`.

### Owner dashboard egress

- Select only the columns the order cards render, and fetch changes since the last `updated_at` cursor instead of re-reading 50 full rows every 15 seconds.
- This cuts Supabase egress below the free-tier allowance and also reduces function time.

### Schema delivery

- Schema changes are additive and order-independent. Each ticket should own its own migration so tickets stay independently shippable and blocking edges stay accurate; if implementation prefers one combined migration for paid-at, friendly-ID, and invoice columns, then the release-window work must be serialized behind the identifier work.

## Testing Decisions

A good test exercises external behaviour at a stable seam and never asserts on source text. It uses fake timers rather than arbitrary sleeps, and it asserts outputs and persisted payloads rather than only that a mock was called - especially for money, refund, and order state.

There are four existing seams; no new test-only module is introduced.

1. **Cancellation/refund policy module (pure).** This is the highest seam and the one that moves most with this work. Extend the existing cancellation module to own stage resolution anchored on the release anchor, the free-cancel-window boundary, the released predicate, and the refund breakdown. Existing prior art: the cancellation unit tests, the compute-order-cancellation tests, and the refund-amount tests. Cover: stage 0 inside the window, stage 1 with no rider, stage 2 with a rider assigned (delivery fee retained), stage 3 when out for delivery; GST refunded on and off; gateway fee deducted once at stages 1–3 and never at stage 0; COD with no gateway fee; boundary cases at 29.9 seconds and 30.0 seconds.
2. **Server-action boundary with a mocked persistence client.** Prior art lives in the existing action unit tests (order actions, owner accept-order, refund initiation, refund-fee cap, print actions, owner return actions, webhook ledger). Cover: `paid_at` stamped on all three payment paths including the revive path; the owner list query excludes inside-window rows; acceptance refused inside the window and allowed at the boundary; `refund.processed` closes on the net entitlement for stage 3; the refund starts at cancel for stage 3; handback OTP marks returned without a second refund; a rider with debt or an overdue return is refused acceptance; invoice allocation occurs only when tax is enabled and only once; the print payload never includes the handover code.
3. **Database seam against the hosted test Supabase.** Daily friendly-ID trigger, IST midnight reset, backfill ordering, uniqueness; invoice counter allocation under concurrent calls; `paid_at` migration. These cannot be proved by mocked unit tests. Prior art: the integration tests for order total guards and auto-cancel refund. Per the project setup, integration runs against the hosted test project, not a local container.
4. **Component/client seam.** Prior art: the order tracker, live-order banner, and cancelled-orders client tests. Cover the countdown anchored on `paid_at`, the Ready/Out-for-delivery/Delivered render states, the itemised cancel sheet, 4-digit copy, and the non-negative progress bar.

Verification follows the project's tiered rules: targeted lint plus touched tests for every change, build for logic changes, the full static and unit suite at session milestones, and integration tests for every database-touching ticket. No ticket is "done" without the tier above it passing.

## Out of Scope

- Multi-tenant keying or per-restaurant settings rows; one restaurant per clone remains.
- Animated or live-updating map; the static map stays.
- Matching Swiggy or Zomato cancellation policies; the law and the four-stage model govern.
- Section 34 credit notes for invoices printed and then cancelled.
- Owner approval, owner contact, or an owner-mediated rejection flow for cancellations.
- Changing the 6-digit admin 2FA or track-recovery login OTPs.
- Renaming the printed `PICKUP CODE` label.
- Executing a hosting migration; the hosting decision is documented, but infrastructure changes are outside this spec.
- New provider integrations, payment-method changes, or pricing changes.

## Further Notes

- The stale handoff document about rider tracking still says to keep 6-digit codes and not print the pickup code; it is contradicted by this spec and should be rewritten when implementation starts.
- The "Auto-reject in 5 min" bell copy is a pre-existing mismatch with the configured auto-reject duration. Confirm the real value before touching it, or leave it unchanged and note it.
- The GST decision is based on a section 34 CGST credit note reducing taxable value and tax on cancellation; the circular covering an expired credit-note window does not apply to cancellations inside the window.
- Platform precedents were researched: Swiggy's policy retains payment after restaurant acceptance and Zomato requires restaurant permission, so neither is used as a model.
- Hosting context for the operator: a hobby plan is limited to personal or non-commercial use, and a restaurant taking money is commercial. A paid plan plus the free database tier is the recommended test month; the real deployment cannot remain on the hobby plan. The egress fix is sized for that plan; failed refunds retry on the existing daily cron.
- This spec synthesises the decisions recorded in `todo.md` (2026-12-06, updated 2026-12-07), which remains the working reference until the tickets are published.
