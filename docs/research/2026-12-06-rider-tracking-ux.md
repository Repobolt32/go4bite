# Rider tracking UX: platform patterns and go4bite gap analysis

**Date:** 2026-12-06
**Scope:** read-only research. No product code was changed.
**Method:** official consumer help and partner docs (DoorDash, Uber Eats, Zomato, Swiggy), W3C WCAG 2.2 Understanding documents, and direct codebase reading. Fetched 2026-12-06. Unsupported claims are tagged `[unverified]`.

---

## 1. Executive answer

**The full lifecycle stepper is mainly a pre-rider-assignment element.** DoorDash documents three stages — confirming, at the restaurant, Dasher on the way — and shows a map only once a Dasher accepts. Uber Eats says "look for the description to know the status" and draws the route only once the partner leaves the restaurant. Neither documents a six-row stepper persisting after pickup. Zomato's order *model* has `rider-assigned` and `pickedup`, but its consumer UI is undocumented `[unverified]`.

**go4bite is the opposite.** A five-step stepper runs for the whole order, there is no `rider_assigned` status, and the customer stays on `ready` ("Food is ready, waiting for rider pickup") until the pickup OTP — so the stepper dominates when the map and rider card should.

**Cancellation.** DoorDash puts Cancel under **Orders → Help → Cancel Order** and publishes a stage-based refund table. Swiggy generally forbids cancellation once placed and reserves a 100% charge. go4bite offers a floating Cancel through `out_for_delivery` and shows one refund figure plus prose, not a line-item breakdown.

**OTP.** Four digits is common in India but **not** an industry-wide standard across these four. Zomato's rider OTP is the **last four digits of the customer's phone number** (derived, not random). Swiggy uses a delivery OTP of undocumented length `[unverified]`. go4bite uses a random 6-digit handover code. Printing that handover code on a bill or KOT would make every printout a bearer token; go4bite currently prints only the separate **pickup** code.

**Accessibility is currently broken in the stepper.** Pending title `text-slate-300` is 1.48:1 on white, pending description `text-slate-200` is 1.23:1, and completed description `text-slate-400` is 2.56:1 — all below both the 4.5:1 text floor and the 3:1 non-text floor.

---

## 2. Findings by question

### Q1 — Do platforms keep the full lifecycle stepper once a rider is assigned?

**DoorDash — no.** Three customer stages: "In the process of being confirmed", "At the restaurant", "The Dasher is on the way to you". A map appears only "If a Dasher has already agreed to deliver your order"; if none has accepted, status text only. [DoorDash, Where is my order?](https://help.doordash.com/en-us/consumers/article/customer-where-is-my-order)

**Uber Eats — no full stepper documented.** Orders → current order → FOLLOW → "Look for the description to know the status." The map appears only once the partner has reached the restaurant and is heading to the delivery address. [Uber Eats, Check the status](https://help.uber.com/ubereats/restaurants/article/check-the-status-of-my-order-?nodeId=4148ea8b-c9d8-409d-b7bf-b2fcb019a498)

**Zomato — rich back-office lifecycle, consumer UI undocumented.** Its POS docs define placement → acceptance → preparation → ready → **rider-assigned** → **pickedup** → delivered, noting assignment "can happen after order acceptance and before order picked up". [Zomato logistics docs](https://www.zomato.com/developer/integration/docs/getting-started/development-for-integration/live-order-flow/restaurant-confirms-order/zomato-logistics) The states exist in the order model; what the customer app renders is `[unverified]`.

**Swiggy — no official tracking-UI documentation found.** Third-party descriptions of a live tracking bar are `[unverified]`.

**Synthesis.** The full lifecycle is primarily pre-assignment and operations. Post-assignment, the documented pattern is map + one status + ETA + contact + (in India) handover OTP. A stepper may remain as a thin indicator, not the dominant list.

### Q2 — Cancellation UX after dispatch

**DoorDash.** Cancel is under **Orders → Help → Cancel Order**. "You may cancel your order before it gets delivered." Eligibility is stage-based: [DoorDash cancellation help](https://help.doordash.com/en-us/consumers/article/how-do-i-cancel-my-order)

| Order status | Refund |
|---|---|
| Restaurant not confirmed, no Dasher assigned | Full refund |
| Restaurant not confirmed, Dasher assigned | Partial refund |
| Restaurant confirmed, no Dasher assigned | Partial refund |
| Restaurant confirmed, Dasher assigned | No refund |

**Swiggy.** "As a general rule Buyer shall not be entitled to cancel Order once placed"; if the buyer does, Swiggy reserves the right to charge 100% of the order amount. Genie is the exception: ₹40–75 after the partner reaches the location but before pickup, and the entire service fee after pickup. [Swiggy refund policy](https://www.swiggy.com/refund-policy)

**Zomato.** No consumer cancellation policy was retrievable; sheet behaviour and post-dispatch eligibility are `[unverified]`.

**Sheet contents.** DoorDash documents status→refund, not per-line detail. No public source from the four shows an itemised table `[unverified]`; it is a differentiator, not a copied pattern.

### Q3 — Delivery OTP

**Is 4-digit the standard?** In India, four digits is the common handover credential, but it is not universal:

- **Zomato:** "The last 4 digits of the customer phone ... will be the Rider OTP" — derived, not random. [UrbanPiper, Zomato constraints](https://api-docs.urbanpiper.com/downstream/aggregator-constraints/zomato)
- **Swiggy:** a delivery OTP exists (riders ask for it by phone); digit count is undocumented `[unverified]`. [Economic Times](https://m.economictimes.com/news/new-updates/swiggy-otp-scam-alert-how-alert-one-user-outsmarted-a-delivery-con/articleshow/123203098.cms)
- **DoorDash / Uber Eats:** help describes in-app completion, with no customer-held numeric code documented. `[unverified]` absence. [DoorDash](https://help.doordash.com/en-us/consumers/article/customer-where-is-my-order) [Uber Eats](https://help.uber.com/ubereats/restaurants/article/check-the-status-of-my-order-?nodeId=4148ea8b-c9d8-409d-b7bf-b2fcb019a498)

**Where displayed/entered.** India platforms surface it in the customer app at handover; Zomato's needs no display. No source documents printing the **handover** code on a bill or KOT `[unverified]`. Printing it makes the printout the proof. A **pickup** code on a KOT is a different secret, defensible if staff-facing; on the customer bill it is weaker because the bill travels with the food.

**Owner visibility.** Owners need status, not the secret: required, verified, attempts, lockout expiry, override reason. Never the plaintext code.

### Q4 — Accessibility floors for status and step indicators

- **SC 1.4.3 Contrast (Minimum), AA:** text and images of text need **4.5:1**; large text (≥18pt, or ≥14pt bold) needs **3:1**. Ratios must not be rounded — 4.499:1 fails. [W3C, Understanding SC 1.4.3](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)
- **SC 1.4.11 Non-text Contrast, AA:** UI component states and meaningful graphics need **3:1** against adjacent colours. [W3C, Understanding SC 1.4.11](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)
- **SC 1.4.1 Use of Color, A:** colour cannot be the sole means of conveying information, indicating an action, or distinguishing an element. [W3C, Understanding SC 1.4.1](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)

Computed ratios (WCAG formula, Tailwind hex, `node`):

| Colour | On white |
|---|---|
| slate-200 `#e2e8f0` | 1.23:1 |
| slate-300 `#cbd5e1` | 1.48:1 |
| slate-400 `#94a3b8` | 2.56:1 |
| slate-500 `#64748b` | 4.76:1 |
| slate-600 `#475569` | 7.58:1 |
| white on rose-600 `#e11d48` | 4.70:1 |

The pending title is `text-sm` (14px) bold — below the 18.66px large-text threshold, so it needs 4.5:1 and gets 1.48:1. The pending description (`text-xs`, slate-200) gets 1.23:1; the completed description (slate-400) gets 2.56:1, failing both floors.

**Convey state without faint text:** filled icon plus check for completed; filled ring plus a visible "Now" label for current; hollow ring at ≥3:1 plus "Next" for pending; vary fill, stroke weight, size and text weight together; add visually hidden state words and `aria-current="step"`. Opacity is not an exemption — it lowers contrast.

### Q5 — What belongs on a live tracking screen

DoorDash: three stages, ETA, Dasher contact, map after assignment. Uber Eats: one status description, FOLLOW, map once en route, CALL/MESSAGE. Both answer four questions: where is it, when will it arrive, who has it, what can I do.

- **Belongs:** map once a rider exists, one status headline, ETA and freshness, handover code when `out_for_delivery`, rider contact, Help/Cancel, order id.
- **Noise:** the stepper after assignment, the full order summary above the fold, duplicated status labels, decorative animation, cards competing with the map.

No formal design-system spec was found `[unverified]`; this rests on the help pages and WCAG.

---

## 3. Current go4bite behaviour

- **Five-step stepper, every non-cancelled state:** `confirmed`, `preparing` ("Cooking"), `ready`, `out_for_delivery` ("On the Way"), `delivered` — `src/components/OrderTracker.tsx:15-47`. No rider-assigned or picked-up step. Cancelled orders branch away at `:475`.
- **No rider-assigned status.** `OrderStatus` is `created | confirmed | preparing | ready | out_for_delivery | delivered | cancelled` (`src/types/payment.ts:76-84`). `out_for_delivery` is written only on pickup OTP verification (`supabase/migrations/20261106000000_rider_entered_pickup_otp.sql:143-144`), so between assignment and pickup the customer still sees `ready` — "Food is ready, waiting for rider pickup" (`src/components/OrderTracker.tsx:32`).
- **Stepper logic and contrast:** `getStepStatus` at `src/components/OrderTracker.tsx:261-267`, current index at `:468`, failing classes at `:739-756`, negative bar math at `:700` (`findIndex` returns `-1` for `created`, rendering `-25%`).
- **Map background + peek sheet:** fixed map layer at `src/app/track/order/[id]/page.tsx:294-299`; `PEEK_RATIO = 0.34`, `EXPAND_RATIO = 0.88` at `src/components/TrackerSheet.tsx:10-11`.
- **Floating Cancel** at `src/components/OrderTracker.tsx:382-396`, shown while status is in `CANCELLABLE_STATUSES`, which includes `out_for_delivery` (`:49-55`).
- **Cancel confirmation** at `src/components/OrderTracker.tsx:793-958`: one refund figure plus prose (`:173-198`), not an itemised table. Copy at `:191` mentions "payment gateway charges", but `src/lib/cancellation.ts` never deducts them — a real mismatch.
- **Cancellation math:** `src/lib/cancellation.ts:3-4,17-23,62-87`. Stage 0 = full; stages 1–2 = total − fee; stage 3 = total − fee − delivery − food GST. `CANCELLATION_FEE` defaults to `0`.
- **Handover code (6-digit):** regex and generator at `src/lib/deliveryCode.ts:5,18-28`; reveal gate at `src/app/actions/trackActions.ts:442-448` (only `out_for_delivery`, unverified); customer card at `src/components/OrderTracker.tsx:661-682` with "6-digit" copy at `:679`; rider modal requires exactly six digits at `src/components/rider/DeliveryConfirmationModal.tsx:106-113,205-223`; server validation at `src/app/actions/riderActions.server.ts:799-803`.
- **Pickup code (separate, 6-digit):** `src/lib/pickupCode.ts:6`; rider entry at `src/components/rider/PickupCodeDisplay.tsx`; printed on KOT/bill at `electron/printer/kot.js:21`, `electron/printer/bill.js:92`; attached only for `preparing`/`ready` in `src/app/actions/printActions.ts:74-108`. **Not** the customer handover code.
- **Owner visibility:** pickup code panel only (`src/components/owner/PickupCodePanel.tsx`); no handover-code decrypt path found. Override is reason-gated at `src/components/owner/OwnerDashboardClient.tsx:284-313`.

---

## 4. Proposed simplified tracking layout

Three customer states, not five rows. Plain text:

```
PRE-ASSIGNMENT (`created` -> `ready`, no rider)
+--------------------------------------+
| Order #G4B-1042            [Help]    |
| Cooking - ETA 7:05 PM                |
|                                      |
| [x] Confirmed                        |
| [o] Cooking              [Cancel]    |
| [ ] Ready                            |
| [ ] On the way                       |
| [ ] Delivered                        |
|                                      |
| [ Order details ]                    |
+--------------------------------------+

RIDER ASSIGNED (still `ready`)
+--------------------------------------+
| Order #G4B-1042            [Help]    |
| Rider assigned                       |
| Imran 4.8*     [Call]  [Message]     |
| Picking up your order                |
| ETA 7:05 PM - 12 min                 |
|                                      |
| (o) Preparing -- (o) On the way --   |
|     ( ) Delivered                    |
|                                      |
| [ Order details ]                    |
+--------------------------------------+

ON THE WAY (`out_for_delivery`)
+--------------------------------------+
| [          full-screen map         ] |
|                                      |
|  +--------------------------------+  |
|  | On the way        ETA 7:05 PM  |  |
|  | Arriving in 12 min - 1.8 km    |  |
|  |                                |  |
|  | Delivery code                  |  |
|  |        4 8 2 6                 |  |
|  | Share only at handover         |  |
|  |                                |  |
|  | [Call rider]   [Message]       |  |
|  | [Help / Cancel]                |  |
|  +--------------------------------+  |
+--------------------------------------+
```

After `delivered`: receipt and rating only. No map, no stepper.

Rules:
- Pre-assignment keeps the stepper; only there are all five rows meaningful.
- Rider assignment (derived: `rider_id != null && order_status = 'ready'`) collapses to a rider card and three-stage line.
- Pickup switches to map-first; the stepper becomes a one-line summary. Keep the glow, but not at the cost of contrast.

---

## 5. Cancel-sheet spec

**Entry point.** Stage 0 (30 s free window): keep the floating Cancel. Stages 1–3: move it to **Help → Cancel order**, matching DoorDash and reducing accidental taps.

**Sheet content, in order:** current stage; line-item breakdown; refund now vs retained and why; one plain-language sentence; Keep order (primary), Cancel order (destructive); optional reason.

**Refund breakdown table** (online payment; COD shows "Nothing was charged"):

| Line | Stage 0 | Stage 1 | Stage 2 | Stage 3 |
|---|---|---|---|---|
| Item subtotal | Refunded | Refunded | Refunded | Refunded |
| Discount | Reversed | Reversed | Reversed | Reversed |
| Food GST | Refunded | Refunded | Refunded | **Retained** |
| Delivery fee | Refunded | Refunded | Refunded | **Retained** |
| Cancellation fee | ₹0 | Fee | Fee | Fee |
| Gateway charges | Not deducted | Not deducted | Not deducted | Not deducted (remove the current copy claim) |
| **Refund to you** | **Total paid** | **Total − fee** | **Total − fee** | **Total − fee − delivery − food GST** |

**Fee logic** (mirrors `src/lib/cancellation.ts`):

```
stage = status == out_for_delivery            ? 3
      : now - created_at <= 30s               ? 0
      : rider_id != null                      ? 2
      :                                         1

refund(0) = total
refund(1) = total - min(fee, total)
refund(2) = total - min(fee, total)
refund(3) = total - min(fee, total) - delivery_fee - food_gst
            (delivery capped at what remains after the fee)
```

Stage copy names the stage and what is retained: full refund at 0; "a cancellation fee may be retained" at 1–2; "the delivery fee, food GST and cancellation fee are retained" at 3.

Never promise a figure the math does not produce. If gateway charges are non-refundable, deduct them in `computeCancellationRefund` first.

---

## 6. 4-digit handover OTP propagation checklist

Current implementation is six digits. Changing to four touches:

1. `src/lib/deliveryCode.ts:5` — regex `^\d{6}$` → `^\d{4}$`.
2. `src/lib/deliveryCode.ts:23-28` — `nextInt(0, 1_000_000)` / `padStart(6, '0')` → `nextInt(0, 10_000)` / `padStart(4, '0')`.
3. `src/components/OrderTracker.tsx:679` — "6-digit" copy → "4-digit"; adjust card letter-spacing for a shorter code at `:661-682`.
4. `src/components/rider/DeliveryConfirmationModal.tsx:110-112,205-223` — length check, `maxLength`, placeholder `000000`, copy.
5. `src/app/actions/riderActions.server.ts:799-803` — error string and `isDeliveryCodeFormat` (format check lives in `deliveryCode.ts`).
6. `docs/DELIVERY-CODE.md:7,14` — all "6-digit" references.
7. Tests: `src/tests/unit/lib/deliveryCode.test.ts`, `src/tests/unit/actions/orderActions.deliveryCode.test.ts`, `src/tests/unit/actions/riderActions.deliveryCode.test.ts`, `src/tests/unit/actions/trackActions.deliveryCode.test.ts`, `src/tests/unit/security/delivery-code-leak.test.ts`, `src/tests/integration/delivery/delivery-handover.test.ts`, `src/tests/e2e/delivery-code.spec.ts`, `src/components/rider/DeliveryConfirmationModal.test.tsx`, `src/components/OrderTracker.test.tsx`.
8. **No DB migration needed** for length: the hash is HMAC hex and the code is sealed text; `verify_delivery_code` compares digests. The migration `supabase/migrations/20261127000001_delivery_handover_proof.sql:35-131` is length-agnostic.
9. **Do not change the pickup code in the same change.** `src/lib/pickupCode.ts:6` is a separate 6-digit secret with its own print and owner-display flow.

**Security trade-off:** four digits cuts the space from 1,000,000 to 10,000. The existing 5-attempt / 15-minute lockout keeps online guessing bounded, but it makes the code easier to shoulder-surf and easier to guess across many orders. If 4 digits is a hard product requirement, keep the lockout, rate-limit per order and per rider (already present for pickup at `riderActions.server.ts:583-584`), and consider binding attempts to the assigned rider.

---

## 7. Open questions and risks

- Zomato's consumer stepper/cancel sheet and Swiggy's OTP length/tracking layout are `[unverified]`; only Swiggy's delivery-OTP existence and refund policy are sourced.
- No source shows an itemised refund breakdown on any of the four `[unverified]`; treat it as a differentiator, not a norm.
- Four-digit handover codes are materially weaker than six. The lockout mitigates online brute force but not observation or cross-order guessing.
- Zomato's derived last-four-of-phone OTP is a weak pattern; copying it would be worse than a random 4-digit code.
- Printing the pickup code on the **bill** (not just the KOT) may leak a bearer token to the customer; no platform source addresses this `[unverified]`.
- The cancel sheet's "plus payment gateway charges" copy is not reflected in `computeCancellationRefund`; either deduct the charge or remove the sentence.
- Allowing cancellation at `out_for_delivery` is a product/legal choice. Swiggy generally disallows it; DoorDash allows the action but offers no refund once the Dasher is assigned. Confirm the intended policy before changing the stepper.
- The negative progress bar at `created` (`OrderTracker.tsx:700`) is a visible bug independent of this redesign.

---

## 8. Sources

1. DoorDash — Where is my order? https://help.doordash.com/en-us/consumers/article/customer-where-is-my-order
2. DoorDash — How do I cancel my order? https://help.doordash.com/en-us/consumers/article/how-do-i-cancel-my-order
3. Uber Eats — Check status https://help.uber.com/ubereats/restaurants/article/check-the-status-of-my-order-?nodeId=4148ea8b-c9d8-409d-b7bf-b2fcb019a498
4. Zomato — Logistics order flow https://www.zomato.com/developer/integration/docs/getting-started/development-for-integration/live-order-flow/restaurant-confirms-order/zomato-logistics
5. UrbanPiper — Zomato constraints https://api-docs.urbanpiper.com/downstream/aggregator-constraints/zomato
6. Swiggy — Refund & Cancellation https://www.swiggy.com/refund-policy
7. Economic Times — Swiggy OTP https://m.economictimes.com/news/new-updates/swiggy-otp-scam-alert-how-alert-one-user-outsmarted-a-delivery-con/articleshow/123203098.cms
8. W3C — SC 1.4.3 https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
9. W3C — SC 1.4.11 https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
10. W3C — SC 1.4.1 https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
