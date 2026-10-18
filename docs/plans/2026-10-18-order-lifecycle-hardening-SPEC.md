# SPEC: Order Lifecycle Hardening (Pickup OTP + Cancellation/Refund Matrix + Rider Return Flow)

Date: 2026-10-18
Status: APPROVED (requirements locked) — implementation plans written just-in-time per part during execution
Scope: Features 2 + 3 + 4 of the 2026-10-18 feature batch. These three are ONE code area: order state machine, rider trip lifecycle, owner dashboard. Build order: Part A → Part B → Part C (Part C is the stage-3 consequence of Part B).

## Part A — Rider Pickup OTP (Feature 2)

### Problem

After owner acceptance, the order is broadcast to all active riders and a rider
can collect the parcel with no verification. A fraudulent/rogue rider (fake
login, ex-rider still using the app) can walk in and take food. Zomato solved
exactly this with a pickup-side OTP.

### What we want (locked design — matches Zomato)

1. When a rider reaches the restaurant and taps **"Arrived at restaurant"**,
   the order enters an `awaiting_pickup_otp` state.
2. The **owner dashboard displays a per-order OTP** (6-digit, short-lived,
   generated per order — never static, never rider-visible).
3. The rider must **enter that OTP** in their app to confirm pickup. Correct
   OTP → order moves to `picked_up`, rider journey starts.
4. Owner sees a handover timer (Zomato uses ~3 min from rider arrival) — visual
   pressure only, no auto-cancel in v1.
5. Wrong OTP: limited attempts (config), then cooldown; owner sees failed
   attempts.
6. Everything in-app: OTP display on owner side, entry on rider side.

### Acceptance criteria

- Rider cannot transition to `picked_up` without the correct owner-side OTP
  (server-enforced, not just UI-hidden).
- OTP is per-order, short-lived, never exposed to the rider via any API.
- Failed attempts logged and owner-visible.
- Existing broadcast/assignment flow unchanged apart from the new gate.

## Part B — Tiered Cancellation & Refund Matrix (Feature 3)

### Problem

Cancellation refund handling is not stage-aware (exact current behavior to be
confirmed during exploration). If a rider is already dispatched, the business
loses the delivery fee, GST handling is unclear, and riders have no guarantee
of payment for a burned trip.

### Refund matrix (locked)

| Stage | Trigger / state | Customer receives | Restaurant | Rider |
|---|---|---|---|---|
| 0 — Instant cancel | Within 30s of placing (any state) | 100% auto refund, no fee | Order voided | n/a |
| 1 — Accepted / preparing | After 30s, before handover | Refund minus configurable cancellation fee (default 0; env-driven) | Order voided | n/a |
| 2 — Ready / rider en route to pickup | Rider assigned or heading to restaurant | Food price + food GST, minus delivery fee + delivery GST | Compensated for prepared food (owner policy) | Full trip pay |
| 3 — Picked up / mid-delivery | Rider has food, en route to customer | Food price only. Delivery fee + its GST + platform fees kept | Food returned to owner (Part C) | Full trip pay, both legs |

### Hard rules (non-negotiable)

1. **Rider is always paid in full** on customer-initiated late cancel —
   cancel-after-pickup is paid as a successful order (Zomato precedent).
2. Stage 0 is fully self-serve and automatic (Razorpay refund fires
   immediately, no owner/rider action).
3. Stage 3 requires physical return of food (Part C); "Mark Delivered" is
   blocked server-side once cancelled.
4. Delivery fee + its GST are never refunded once the rider is dispatched.
5. All amounts, fees, and the 30s window are env/config-driven —
   restaurant-neutral.

### Payment handling

- Online (Razorpay): automatic refund API call for the computed residual.
- COD: same stage rules, no money movement; log reason.

## Part C — Cancelled-After-Pickup Return Flow (Feature 4)

### What we want (locked design — Swiggy/Zomato RTO precedent)

1. On a stage-3 cancellation, the rider's app switches to **"Return to
   restaurant"** state with restaurant location.
2. **"Mark Delivered" blocked server-side** for the cancelled order — customer
   delivery leg is dead.
3. **No second OTP** (deliberate): owner dashboard shows "Rider returning —
   awaiting food handback"; owner taps **"Confirm food returned"**.
4. That confirmation closes the rider's trip: rider returns to
   active/available, return-leg compensation logged for payout.
5. Optional v1.1 (not v1): photo capture at handback (Swiggy-style proof).
6. Rider never shows / goes offline: owner can force-close the return after a
   config-driven timeout, flagged for review — trip never hangs forever.

### Acceptance criteria

- Cancelled-after-pickup order can never reach `delivered` (server-enforced).
- Rider availability restored only after owner confirmation or force-close.
- Return-leg compensation recorded.
- Full audit trail per return: who confirmed, when, normal or force-close.

## Edge cases to resolve during exploration (all parts)

- Race: customer cancels at the same moment rider enters pickup OTP / marks
  picked up. Define the winner (first server action to commit wins; later
  cancel follows the later stage's rules).
- Refund API failure/partial failure: retry, dead-letter, owner alert.
- Rider offline mid-return; rider batching multiple orders (verify whether the
  current rider flow even allows it).
- Stage 2–3 cancel: customer self-serve or owner/support only? Zomato closes
  self-serve late — decide and enforce server-side.
- Cancellation fee collection for COD/failed payments — debt model vs fee=0
  at launch.
- OTP expiry mid-handover (regenerate silently); customer walk-in orders must
  not be gated by pickup OTP (verify what exists).
- Timezone for timers and audit timestamps.

## Constraints

- Server Actions return `{ success, data?, error? }`; try/catch all async.
- Keep `restaurant_id`-style keys intact (multi-tenant door stays open).
- No restaurant-specific values — env-driven (OTP TTL, attempt limits, 30s
  window, cancellation fee, force-close timeout).
- `TEMPLATE-DRIFT` tests stay green.

## Open questions for deep exploration

1. Full current order state machine: states, transitions, server actions — the
   insertion points for all three parts.
2. Current rider trip/session/availability model — where return state and trip
   closure hook in.
3. Current cancel flow + refund code paths (Razorpay helper reuse — no
   duplicate API calls).
4. Rider earnings tables — where trip + return-leg compensation gets logged.
