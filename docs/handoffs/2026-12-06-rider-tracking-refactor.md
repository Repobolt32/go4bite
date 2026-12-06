# Handoff: rider-tracking simplification + OTP decision

**Date:** 2026-12-06
**Status:** research complete, decisions agreed, **no product code changed**
**Research:** `docs/research/2026-12-06-rider-tracking-ux.md`
**Related tickets:** #19 (`docs/tickets/ui-money-fixes/08-tracking-contrast.md`) overlaps the contrast work
**Next session starts at:** §5

---

## 1. Decisions agreed

| # | Decision |
|---|---|
| D1 | The five-row lifecycle stepper stays **only pre-assignment** (`created` → `ready`, no rider). |
| D2 | Show a **rider-assigned presentation** when `status === 'ready' && rider_id != null`: rider name, call button, "Rider assigned — picking up your order". Derive it in the UI; **no new DB status, no migration**. Keep a compact 3-stage line here. |
| D3 | Once `status === 'out_for_delivery'`: map-first, **hide the five-row stepper**, show one status + ETA + handover code + contact + Help. |
| D4 | Cancel becomes an **itemised refund sheet**, not prose. Entry moves under Help after the free-cancel window. |
| D5 | **Keep the random 6-digit handover OTP.** Do not change to 4 digits. Do not print it on the bill/KOT. The printed code is the separate pickup code. |
| D6 | Fix two verified bugs: negative progress bar at `created`, and the gateway-charges copy that the refund math does not apply. |

D5 rationale: `generateDeliveryCode()` is already the "random OTP the customer gives the rider" design. Four digits is not an industry standard — Zomato derives its OTP from the last four digits of the customer's phone, which is weaker. The code is read off a screen, so there is no memorability gain. 4-digit would cut the space from 1,000,000 to 10,000.

---

## 2. Verified current behaviour

All checked on 2026-12-06 against the working tree.

- **Rider data exists but is not shown before pickup.**
  - `orders.rider_id`, `rider_accepted_at`, `rider_phone` exist (`supabase/migrations/20260508000000_add_rider_system.sql`, `20260419071122_add_tracking_to_orders.sql`).
  - `riders.name` exists (`20260508000000_add_rider_system.sql:6`).
  - Rider contact renders only at `status === 'out_for_delivery'` — `src/components/OrderTracker.tsx:764-790`.
- **No rider-assigned status.** `OrderStatus` has no such value — `src/types/payment.ts:76-84`.
- **`out_for_delivery` is set at pickup, not assignment.**
  - Rider path requires current status `ready` and a valid pickup code — `src/app/actions/riderActions.server.ts:583-587`.
  - Admin force-dispatch stamps `pickup_otp_verified_at` — `src/app/actions/adminActions.ts:126-133`.
- **Therefore the customer sees `ready` → "Food is ready, waiting for rider pickup"** for the whole assigned-but-not-picked-up window — `src/components/OrderTracker.tsx:30-34`.
- **Tracking reader does not fetch rider name.** It selects only `current_location, location_updated_at` — `src/app/actions/trackActions.ts:468-470`.
- **The page passes only the phone** — `src/app/track/order/[id]/page.tsx:349`.
- **Cancel is allowed through `out_for_delivery`** — `CANCELLABLE_STATUSES`, `src/components/OrderTracker.tsx:49-55`.
- **Cancel sheet is one figure + prose** — `src/components/OrderTracker.tsx:793-958`. Copy at `:191` promises "plus payment gateway charges", but `src/lib/cancellation.ts` never deducts them.
- **Negative bar at `created`:** `findIndex` returns `-1` (`OrderTracker.tsx:468`), height becomes `currentStepIndex / (steps.length - 1) * 100` = `-25%` (`:700`).
- **Two 6-digit secrets, do not conflate:**
  - Handover: `src/lib/deliveryCode.ts:5,24-28`.
  - Pickup (printed): `src/lib/pickupCode.ts:6`; `electron/printer/kot.js:21`, `electron/printer/bill.js:92`.

---

## 3. Target UI

```
PRE-ASSIGNMENT (created -> ready, no rider)
+--------------------------------------+
| Order #1042                [Help]    |
| Cooking - ETA 7:05 PM                |
| [x] Confirmed                        |
| [o] Cooking              [Cancel]    |
| [ ] Ready                            |
| [ ] On the way                       |
| [ ] Delivered                        |
| [ Order details ]                    |
+--------------------------------------+

RIDER ASSIGNED (ready + rider_id)
+--------------------------------------+
| Order #1042                [Help]    |
| Rider assigned - picking up          |
| Imran 4.8*      [Call]  [Message]    |
| (o) Cooked -- (o) Assigned -- ( ) OTW|
| [ Order details ]                    |
+--------------------------------------+

ON THE WAY (out_for_delivery)
+--------------------------------------+
|            full map                  |
| +----------------------------------+ |
| | On the way      ETA 7:05 - 12 min| |
| | Delivery code       4 8 2 6      | |
| | [Call rider]   [Help / Cancel]   | |
| +----------------------------------+ |
+--------------------------------------+

DELIVERED: receipt + rating only. No map, no stepper.
```

Rules:
- Do not remove the stepper at rider-assigned; collapse it to three stages. Until pickup there is no rider→restaurant route, so the compact line is the only progress signal.
- Do not invent an ETA for the rider→restaurant leg.
- Keep the current map route (restaurant → customer, `src/lib/orderRoute.ts:16-33`). A rider→restaurant route is optional and out of scope.

---

## 4. Cancel sheet

Entry:
- Free window (stage 0): keep the floating Cancel.
- Stages 1–3: move under Help → Cancel order.

Sheet, in order: current stage → line-item table → refund now vs retained and why → one plain sentence → "Keep order" (primary) / "Cancel order" (destructive) → optional reason.

| Line | Stage 0 | Stage 1 | Stage 2 | Stage 3 |
|---|---|---|---|---|
| Item subtotal | Refunded | Refunded | Refunded | Refunded |
| Discount | Reversed | Reversed | Reversed | Reversed |
| Food GST | Refunded | Refunded | Refunded | **Retained** |
| Delivery fee | Refunded | Refunded | Refunded | **Retained** |
| Cancellation fee | 0 | Fee | Fee | Fee |
| **Refund to you** | Total paid | Total − fee | Total − fee | Total − fee − delivery − food GST |

Must mirror `src/lib/cancellation.ts:17-23,62-87`. Do not show a number the math does not produce. Either deduct gateway charges in `computeCancellationRefund` or delete the sentence at `OrderTracker.tsx:191`.

**Open policy question (decide before building):** go4bite currently allows cancel at `out_for_delivery`. Swiggy generally forbids post-placement; DoorDash allows the action but refunds nothing once a Dasher is assigned. The sheet is presentation — the policy must be chosen first.

---

## 5. Next session — ticket split (blockers-first)

1. **T1 — Rider-assigned state** (unblocked)
   - Extend `getOrderTrackingData` to return `riderName` (`trackActions.ts:468-470`).
   - Pass `initialRiderName` from `page.tsx:349`.
   - `OrderTracker`: add the prop, render name + Call at `ready` + `rider_id`, change the `ready` description at `:30-34`.
   - Fix the negative bar (`:468`, `:700`) while touching the stepper.
   - Tests: `src/components/OrderTracker.test.tsx`, `src/tests/unit/actions/trackActions*.test.ts`.
2. **T2 — Hide the stepper at `out_for_delivery`** (blocked by T1)
   - Map-first layout; one status + ETA + code + contact.
   - Keep cancel reachable.
3. **T3 — Cancel sheet** (blocked by T2)
   - Itemised table driven by `cancellation.ts`; Help entry after free window; copy/math fix.
4. **T4 — Contrast floor** (independent; same files as T1/T2, so run after them or fold in)
   - This is #19. Folding it into T2 removes most of the grey text anyway; whatever remains must still meet 4.5:1 / 3:1.

Out of scope, deliberately: 4-digit OTP, printing the handover code, changing the pickup code, rider→restaurant route.

---

## 6. Verification

- Tier 1 per ticket: `npm run lint` + `npx vitest run src/components/OrderTracker.test.tsx` (+ touched action tests).
- Tier 2 for the layout change: Tier 1 + `npm run build`.
- Tracking E2E: run the tracking specs; full E2E is nightly/pre-deploy.
- No migration is expected. If one appears, stop and confirm — `supabase/migrations/` is guarded.

## 7. Sources

`docs/research/2026-12-06-rider-tracking-ux.md` §1–§8, including DoorDash/Uber Eats help pages, Zomato logistics docs, Swiggy refund policy, and W3C SC 1.4.3 / 1.4.11 / 1.4.1.
