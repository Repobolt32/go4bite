# Batch Delivery — Findings, Decisions & Implementation Plan

**Status:** v2 REVISED — cross-verified + corrected (see §18 changelog)
**Date:** 2026-09-09 (v1 by Cline) / 2026-09-10 (v2 revision)
**Author:** Cline (v1 exploration) + second-agent revision (v2)
**Scope:** Read-only exploration + design. No code changes in this doc. All file:line references below are from the current `main` (HEAD `76e2721`).
**Canonical refs:** views/RLS = `supabase/migrations/20260909000000_consolidated_rls_lockdown.sql` (it supersedes `20260906000000_fix_anon_rls_policies.sql`).

---

## 1. The Business Idea (as given)

**Batch delivery — 2 orders, 1 rider, 1 trip.** When two orders go in the same direction from the restaurant, one rider picks up both together and drops both in a single trip instead of two separate trips.

**When to batch:**
- Only if the two delivery addresses are on roughly the same route (same direction from the resto).
- Only if the rider is already at or near the restaurant.
- If the second order's food will take too long, don't wait — send the first one solo. Don't let food sit more than ~15 minutes.

**When NOT to batch:**
- Opposite directions — never. You get two late deliveries instead of one.

**Why:** Same-direction batch saves the rider the return-to-restaurant round-trip. Two orders delivered in less than half the time of two solo trips. Fleet handles more orders with the same riders.

**Follow-up requirements from the user (all adopted):**
1. Keep BOTH modes: single-order delivery AND batch delivery coexist. Batch never replaces solo.
2. Batching is **owner-decided** (manual), not automatic FCFS pairing.
3. The second order is **directly assigned to the specific rider whose current route matches** — it does NOT go through the normal FCFS broadcast.
4. The recommendation is shown **on the order card itself** ("⚡ RECOMMEND: Batch B onto Rider X's trip"), with the recommended rider auto-picked (best route match).
5. Owner one-tap-confirms. No automatic batching without owner approval.

---

## 2. Executive Summary of Findings

**The codebase already has a partial, accidental batching implementation** — but it does the wrong thing: when a rider with 1 active order accepts a 2nd via FCFS broadcast, the code co-assigns both under a fresh `batch_id` and re-prices the first order **without any route/direction/proximity validation** (`src/app/actions/riderActions.ts:176-200`). It never actually saves a trip. The 2-order feature requires **removing this auto path + an owner-targeted combine action** + a **route-similarity check** — all missing today. No dedicated trip state machine is needed for MVP: the single trip *emerges* from both orders sharing a rider + `batch_id` and being dispatched together (§6, v2 simplification).

**Max batch size: keep 2 for MVP, design data model for 3 (see §17).** 3-order batches are a Phase-2 unlock behind config + stricter detour guard.

Estimated implementation: **~2.5–3 focused days** across 5 phases. Single-order flow stays 100% untouched (it is the default). Batch is additive.

---

## 3. What Already Exists (Verifiable Inventory)

> Each claim below includes a file reference so the verifying agent can check it independently.

### 3.1 DB columns & tables

| Item | Detail | Evidence |
|------|--------|----------|
| `orders.batch_id` (nullable uuid) | Exists in generated types | `src/types/database.types.ts:445` |
| `orders.rider_id`, `rider_accepted_at`, `delivery_coordinates` | Rider assignment columns | `supabase/migrations/20260508000000_add_rider_system.sql:22-24` |
| `orders.distance_km`, `rider_earning`, `rider_started_at` | Set on batch accept | `supabase/migrations/20260509_rider_refactor.sql:3-5` |
| `batches` table (DORMANT) | `id, rider_phone, status (default 'pending'), tracking_url, created_at`; RLS already locked to service_role; **no application code writes/reads it** | `src/types/database.types.ts:166-188`; `supabase/migrations/20260417205730_rider_phone_routing.sql:5-15`; `supabase/migrations/20260909000000_consolidated_rls_lockdown.sql:197-199` |
| `delivery_assignments` table (DORMANT) | `order_id, rider_id, assigned_at, picked_at, delivered_at, status`; RLS locked; unused by app code | `src/types/database.types.ts:244-273`; `20260909000000...:43` |
| `riders.current_location` (JSONB) | Rider GPS position, updated by `updateLocation` | `20260508000000_add_rider_system.sql:9`; `src/app/actions/riderActions.ts:333-367` |

### 3.2 Server actions — the accidental batch path

| Function | File:line | What it does |
|----------|-----------|--------------|
| `acceptOrder` (rider accepts via FCFS broadcast) | `src/app/actions/riderActions.ts:105-228` | FCFS double-gate `.is('rider_id', null)` + `.in('order_status', ['preparing','ready'])`. |
| — active-count cap | `riderActions.ts:170-174` | `activeCount >= 2 → "Rider already has 2 active orders. Complete one first."` |
| — **batch creation** | `riderActions.ts:176-200` | If rider has exactly 1 active order → `batchId = randomUUID()`, rewrites the FIRST order with `batch_id` + recalculated lower earning. **No direction check, no proximity check, no wait-time check.** |
| — active-order query for batching | `riderActions.ts:163-168` | `not('order_status','in','("delivered","cancelled")')` → **includes `out_for_delivery` orders**. Live bug: a rider mid-route can be "batched" and the first order's pay is cut even though the second pickup requires riding back anyway. |
| `startRiding` (rider) | `riderActions.ts:230-290` | Moves ONE order `preparing|ready → out_for_delivery`. Single-order only. |
| `dispatchOrder` (owner) | `src/app/actions/ownerActions.ts:175-218` | Sets ONE order `ready → out_for_delivery`, `manual_dispatch=true`. Single-order only. |
| `markOrderAsDeliveredRider` (rider) | `riderActions.ts:292-331` | Calls `deliver_order` RPC per order (per-order atomic guard). |
| `deliver_order` RPC | `supabase/migrations/20260509_rider_refactor.sql:13-43` | Atomic: order `out_for_delivery` + `rider_id` match → delivered + rider stats increment. Batch-agnostic (works per order). |

### 3.3 Pricing — batch flag already exists

`src/lib/pricing.ts:26-33`:
```ts
export function calculateRiderEarning(distanceKm: number, isBatchedNonFinal?: boolean): number {
  const deliveryFee = calculateDeliveryFee(distanceKm);
  if (isBatchedNonFinal) return deliveryFee;          // no dead miles (₹2/km pickup pay)
  const deadMiles = Math.ceil(distanceKm) * DEAD_MILES_PER_KM;
  return deliveryFee + deadMiles;
}
```
- Used at `riderActions.ts:190-192` when rewriting the first order on batch accept.
- Test exists: `src/tests/unit/lib/pricing.test.ts:59-61`.

### 3.4 Settlement & reporting — batch dedupe ALREADY SHIPPED

| Where | Behavior |
|-------|----------|
| `src/app/actions/settlementActions.ts:57-80` | `totalDeliveries += 1` per row, but nightly-bonus daily counts skip the 2nd order of a batch (`seenBatches` Set). |
| `src/app/actions/ownerActions.ts:475-505` (`getWeeklyRiderPayouts`) | Same dedupe: 2nd order of batch → `pickupPay=0`, bonus step skipped. Comment at line 475: "Batch deduplication: if batch already seen, avoid double-counting dead miles". |
| Test covering it | `src/tests/unit/actions/ownerActions.test.ts:164-181` ("should deduplicate batch orders to avoid double-counting dead miles"). |

**So the money layer is ~80% ready for `batch_id`-marked trips.** The inconsistency to fix: `getRiderStats` (`riderActions.ts:438-470`) counts each delivered order (batch = 2 steps) while settlement counts a batch as 1 step toward the nightly bonus.

### 3.5 Frontend

| Component | File | Batch relevance |
|-----------|------|-----------------|
| Rider `TerminalView` | `src/components/rider/TerminalView.tsx` | Renders an ARRAY of active order cards (`resolvedActiveOrders`, line 67-71) with per-order Start Riding / Navigate / Delivered. Multi-order UI already works. |
| Rider `OrderBroadcast` | `src/components/rider/OrderBroadcast.tsx` | FCFS accept card fed by `getUnassignedOrders` (`.is('rider_id', null)`, `riderActions.ts:529-548`). Broadcast halts only when rider has 2 active orders (`hasActiveOrder` passed as `length >= 2` at `TerminalView.tsx:247`). So a rider with 1 active order CAN still receive broadcasts — this is how today's accidental batch happens. NOTE: this auto-sources-2nd-order path is what v2 **removes** from `acceptOrder` (§9.5). |
| Rider dashboard | `src/app/rider/dashboard/page.tsx` | `refreshData()` fetches `getRiderActiveOrders` (plural) → `setActiveOrders`. Handler `handleStartRiding(orderId)` / `handleDelivered(orderId)` per order. |
| Owner dashboard | `src/components/owner/OwnerDashboardClient.tsx` + `src/components/owner/OrderCard.tsx` | Order cards with Accept / Food Ready / Dispatch buttons. |
| Customer tracking | `src/components/OrderTracker.tsx` | Per-order status steps + live rider location (polled via server actions, `trackActions.ts:77-103`). Batch-agnostic; works as-is for MVP (Phase 3 adds "Delivery 2 of 2" polish). |
| Broadcast realtime views | `supabase/migrations/20260909000000_consolidated_rls_lockdown.sql:218-252` (canonical — supersedes `20260906000000_fix_anon_rls_policies.sql`) | `orders_broadcast` anon view (no PII) — has `rider_id` so targeted assignment automatically un-broadcasts an order (rider_id no longer null). |
| **WAL limitation** | `20260909000000_consolidated_rls_lockdown.sql:32-37` | Realtime does NOT fire on views; all consumers have polling fallbacks (track 5s, rider poll, OrderBroadcast 30s). No new infra needed; a combined order disappears from broadcasts via the 30s poll. |

### 3.6 Distance / routing util (limited to 2-point)

`src/lib/distance.ts` — `calculateETA(durationSeconds, prepTimeMinutes=20)` single-leg only.
`src/app/actions/distanceActions.ts:13-72` — `getGoogleMapsRouteData(originLat, originLng, destLat, destLng)` **no intermediate waypoint support** (needed for real 2-stop trip distance).

---

## 4. Gap Analysis — Idea vs. Current Code

| Rule | Current behavior | Verdict |
|------|------------------|---------|
| Max 2 orders / 1 rider (MVP cap; see §17 for 3) | ✅ `activeCount >= 2` rejects (`riderActions.ts:172-174`); `getRiderActiveOrders` also `.limit(2)` (`:489-503`) | Matches |
| **Same direction only** | ❌ No direction/route check anywhere | **Missing — core** |
| **Rider at/near restaurant** | ❌ Worse — `out_for_delivery` orders count as batch-eligible (`riderActions.ts:163-168`) | **Missing + currently incorrect** |
| **Don't wait >15 min for 2nd order** | ❌ No wait-time check | **Missing** |
| **Single trip (saves return-to-resto round trip)** | ❌ Today it's only co-assignment; each order is still started/delivered separately | **Missing — core** |
| **Second order targeted to matched rider (not FCFS)** | ❌ Today second order is FCFS via broadcast; `acceptOrder` labels whatever arrives as a "batch" | **Missing** |
| **Owner decides** | ❌ No owner-side batching UI at all | **Missing** |
| Earn less on saved return leg | ⚠️ Partial: first order loses dead miles — but applied blindly, opposite-direction or not | **Needs redefinition** |

**Key insight:** the current "batch" changes rider *pay* without changing rider *trips*. The feature is about changing trips.

---

## 5. Decision Log (from discussion, all confirmed by user)

| # | Decision | Outcome |
|---|----------|---------|
| D1 | Keep single-order AND batch modes both | **YES.** Batch is additive; single-order is the untouched default. |
| D2 | Who decides batching? | **Owner, manually** (not auto at accept time). Rider accept flow (FCFS) is NOT how batches form. |
| D3 | How much system help? | **Manual + suggestions** — dashboard shows safe pairs, owner one-tap confirms. |
| D4 | Where is the suggestion shown? | **On the order card itself** ("⚡ RECOMMEND: Batch B onto Rider X's trip") — no separate panel/banner. |
| D5 | Who gets the 2nd order? | **Targeted direct assignment to the matched rider** (best route match, auto-picked). The 2nd order does NOT go to FCFS broadcast. |
| D6 | Multiple matching riders? | **Auto-pick best match** (smallest angular diff, then earlier `ready` time). Owner always sees the recommended rider on the card and can override in Phase 2 (optional). |
| D7 | Direction rule (MVP) | Bearing-difference heuristic: batch only if angular diff ≤ 90° (configurable constant). Google detour-cost routing is a listed Phase 3 upgrade. v2 ADD: skip the bearing check when either stop is within ~300 m of the resto (bearings are noise at that radius); fall back to distance/detour check. |
| D8 | 15-min food rule (MVP) | Satisfied **by construction** for B: only `ready` + unassigned orders accept a combine. CLARIFIED (v2, was "both ready" in v1 §8): A may be `preparing` or `ready` (already rider-held, not yet `out_for_delivery`) — the common real case. A future relaxation ("ready within 15 min" for B) is deferred, not MVP. |
| D9 | Earning model | **RESOLVED (v2): single formula, no variants.** Dead miles paid **once per trip** on the real 2-stop route: `earning(trip) = fee(A) + fee(B) + ceil(tripKm) × ₹2`, `tripKm` = resto → stop1 → stop2 via waypoint route call. If the route API fails, combine is **blocked** (same "route unavailable" contract as `createOrder`, `orderActions.ts:176-180`). Stored per-order at join time. Card shows the OWNER saving vs 2 solos (see §11). |
| D10 | Nightly bonus counting | A batch counts as **1 trip** (matches already-shipped settlement dedupe). `getRiderStats` (`riderActions.ts:438-470`) **and** `getRiderEarningHistory` (`riderActions.ts:550+`, same no-dedupe pattern — v2 addition) must be fixed to match. |
| D11 | **Max batch size (v2, NEW)** | **MVP = 2. Schema designed for 3 (§17).** 3rd stop is a Phase-2 unlock behind `BATCH_MAX_SIZE` config + detour-ratio guard + 3-stop UI. Rationale: 2–4 part-time riders, 25–30 orders/day (`docs/rider_earning.md:126-130`) → same-direction triples are rare; failure mode (3 late deliveries) worse than the saving. |

---

## 6. Final Architecture

```
OWNER DASHBOARD                          RIDER APP
┌─────────────────────────────┐          ┌──────────────────────────────┐
│ Order B card (READY)        │          │ Trip card: "Stop 1 of 2"     │
│ ⚡ RECOMMEND: Batch B onto  │  tap ✔   │ [Start Trip]                 │
│   Rider X's trip (A #1142)  │ ───────▶ │ Navigate ▶ A   [Delivered]   │
│   1 rider · 1 trip · 2 stp  │          │ Navigate ▶ B   [Delivered]   │
│ [✔ Combine] [☰ Assign solo] │          └──────────────────────────────┘
└─────────────┬───────────────┘
              │ combineAndDispatch(orderAId, orderBId)   [targeted assign — NO broadcast]
              ▼
        batches table (woken up) ← status pending|enroute|completed, stop_order, current_stop
        orders.batch_id + batch_index
```

**Core invariant:** `batch_id IS NULL` = today's solo flow (untouched). `batch_id IS NOT NULL` = an owner-created shared trip. `batch_index` (1|2, 3-ready per §17) records stop position.
Settlement/report dedupe for `batch_id` **already ships** (`settlementActions.ts:57-80`, `ownerActions.ts:475-505`).

**v2 design simplification (why no trip state machine):** the single trip *emerges* — B gets `rider_id` + same `batch_id`, and the owner `dispatchOrder` path moves **both** stops to `out_for_delivery` together (small batch-aware branch; otherwise two Dispatch taps desync the rider's cards). The rider lifecycle stays exactly today's per-order actions (`startRiding`, per-order `deliver_order` RPC). The `batches` row is an audit record written by `join_batch`; no `status`/`current_stop` transitions are needed for MVP. Rule: **trip coordination lives in `batch_id` + shared dispatch, not in a state machine.**

### 6.1 Owner card states

| State | Card shows |
|-------|-----------|
| Ready · no batch match | Today's card, unchanged → broadcast → FCFS solo |
| Ready · match exists (B unassigned, A held by rider near store) | ⚡ RECOMMEND block (auto-picked rider), Combine + Assign-Solo both available |
| Just combined, not dispatched | "🚀 Combined with Rider X · Stop 2 of 2 — tap Dispatch to start the trip" (Dispatch moves BOTH stops together) |
| En route together | Rider terminal shows grouped trip card "Stop 1/2 → A → B" (§10.2) |
| Assigned or combined | No ⚡ block — engine only evaluates `ready` + unassigned candidates |

---

## 7. Data Model Changes (1 migration)

**File (new):** `supabase/migrations/20260910000000_batch_trips.sql`

The `batches` table already exists in the live DB (dormant; RLS already service_role-only per `20260909000000_consolidated_rls_lockdown.sql:197-199`). Wake it up. **v2: `batches` is an audit record for MVP — no `status` transitions, no `current_stop`; trip progress is read from the orders themselves** (`order_status`, `delivered_at`). Keep `status` column with default `'pending'` for forward-compat but do not write transitions in MVP.

```sql
-- Canonical: wake `batches` as an audit log (MVP). Idempotent.
ALTER TABLE public.batches
  ADD COLUMN IF NOT EXISTS rider_id UUID REFERENCES public.riders(id),
  ADD COLUMN IF NOT EXISTS order_ids UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS stop_order JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS trip_distance_km NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS trip_dead_miles NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS created_by TEXT,              -- admin id/phone that confirmed
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
-- NOTE: `status` (default 'pending') already exists; MVP leaves it untouched.

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS batch_index INTEGER;           -- 1|2 within trip (NULL = solo)

CREATE INDEX IF NOT EXISTS idx_batches_rider_created
  ON public.batches (rider_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_batch_id
  ON public.orders (batch_id) WHERE batch_id IS NOT NULL;
-- RLS: keep service_role-only (already in place; lockdown migration).
-- New RPC (in §9.2) must additionally:
--   REVOKE ALL ON FUNCTION public.join_batch(...) FROM anon, authenticated;
```

Then **regenerate** `src/types/database.types.ts` (`npx supabase gen types`). The generated file is checked in and tests depend on it.
**Do NOT touch** `delivery_assignments` (stays dormant).

---

## 8. New Module — Batch Eligibility + Recommendation Engine

**Files (new):** `src/lib/batch.ts` + `src/lib/batch.test.ts` (pure functions, no DB — fully unit-testable)

> v2 CORRECTION to v1: A (the rider-held anchor) may be `preparing` **or** `ready` — v1's "both ready" rule would kill the most common real case (rider accepted A via broadcast while it was `preparing`; B turns `ready` later). The hard rules: A is already assigned to the target rider, **never** `out_for_delivery`; B is `ready` + unassigned. Only B's food-wait is bounded by construction (D8).

| Function | Purpose |
|----------|---------|
| `haversineKm(a, b)` | Distance for the at-store proximity check |
| `bearingDeg(origin, dest)` | Direction angle from restaurant to delivery point |
| `angularDiffDeg(a, b)` | `min(|a−b|, 360−|a−b|)` |
| `isBatchable(input)` | Guards: **A ∈ {preparing, ready}, assigned to target rider, not `out_for_delivery`; B = `ready` + `rider_id IS NULL`**; neither has `batch_id`; rider `current_location` within ~1 km of restaurant; angular diff ≤ 90° (configurable) **unless either stop is within `BATCH_NEAR_STORE_KM = 0.3` of the resto** (bearings meaningless at that radius → skip bearing, rely on detour check). Returns `{ eligible, reason? }` |
| `suggestStops(orderA, orderB, resto)` | Suggest stop order = nearer-to-resto first (MVP; waypoint route can reorder — store final order in `stop_order`) |
| `getBatchRecommendation(orders, riders, resto)` | For a given ready order B, find the best rider (A active `preparing|ready`, best angular fit, earliest `ready`/accepted) → `{ orderBId, riderId, orderAId, ownerSaving }` (**v2 rename**: was `extraEarning`; the delta is the owner's saving, not a rider gain — see §11) |

Constants: `BATCH_MAX_SIZE = 2` (MVP cap; §17 raises to 3), `BATCH_MAX_ANGULAR_DIFF_DEG = 90`, `BATCH_RIDER_PROXIMITY_KM = 1.0`, `BATCH_NEAR_STORE_KM = 0.3`, `BATCH_MAX_DETOUR_RATIO = 1.4` (Phase-2 for size 3; record tripKm now so the guard is free later).
Only `ready`+unassigned orders are B-candidates → the "don't wait >15 min" rule is satisfied by construction (D8).

---

## 9. Backend Changes

### 9.1 `src/app/actions/ownerActions.ts` — 2 new exported actions + 1 batch-aware branch

**`getBatchRecommendations()`** (or fold into the dashboard order fetch)
- Query `orders` where `order_status = 'ready'` AND `rider_id IS NULL` (B-candidates) + active rider-held orders (`preparing|ready`, `rider_id NOT NULL`, `batch_id IS NULL`) + riders' `current_location` + `is_online`/`is_active`.
- Return per-ready-order: `{ orderBId, riderId, orderAId, angularDiffDeg, tripKm, ownerSaving }` or `null`. **Server Actions return `{ success, data?, error? }`** (repo convention, AGENTS.md).

**`combineAndDispatch(orderAId, orderBId)`** — the one-tap owner action
1. `verifyAdminSession()` + `isValidUUID` on both.
2. Fetch A, B, rider; server-side re-validate: **A ∈ {preparing, ready} + `rider_id` = target + `batch_id IS NULL`; B = `ready` + `rider_id IS NULL` + `batch_id IS NULL`**; rider active+online, rider within 1 km of store, `angularDiffDeg ≤ 90` (or near-store skip). **Never trust the UI chip.**
3. Fetch the 2-stop route via waypoint-enabled `getGoogleMapsRouteData` (resto → stop1 → stop2). **API failure → block combine** (route-unavailable contract, D9-resolved). Compute `earning(trip)` (§11) and split per order; store values for the RPC.
4. Call new RPC `join_batch` (race-safe, below). If it fails → return error; chip disappears on next refresh.
5. `revalidatePath('/admin/orders')` (+ `revalidatePath('/admin/reports')` to match `updateOrderStatus` convention, `adminActions.ts:89-90`).

**`dispatchOrder` — batch-aware branch (v2 addition, REQUIRED for the trip to emerge)**
- After the existing single-order dispatch, if the dispatched order has a non-null `batch_id`, dispatch the sibling stop in the same action (same `out_for_delivery` + `manual_dispatch=true` update). Without this, the owner must tap Dispatch twice and the rider's two cards desync (one waiting-for-handover, one riding).

### 9.2 New RPC `join_batch` (migration)

Atomic single-transaction assignment (same pattern as existing `deliver_order` RPC, `20260509_rider_refactor.sql:13-43`).
**v2 corrections:** RPC takes per-order earnings **computed by the action** (route already fetched); writes a `batches` audit row; hardens grants; A-guard allows `preparing|ready`:
- Inputs: `p_batch_id, p_order_a_id, p_order_b_id, p_rider_id, p_rider_phone, p_stop_order JSONB, p_earning_a, p_earning_b, p_trip_km, p_trip_dead_miles, p_created_by`.
- Guards: A: `rider_id = p_rider_id AND order_status IN ('preparing','ready') AND batch_id IS NULL`; B: `rider_id IS NULL AND order_status = 'ready' AND batch_id IS NULL`; rider active-count after join ≤ `BATCH_MAX_SIZE` (2 MVP).
- Updates: A→`batch_id, batch_index=1, rider_earning=p_earning_a`; B→`rider_id, rider_phone, batch_id, batch_index=2, rider_earning=p_earning_b`; insert `batches` row `(id=p_batch_id, rider_id, order_ids=[A,B], stop_order, trip_distance_km, trip_dead_miles, created_by)`.
- Second owner tapping on an already-combined order fails cleanly (no rows updated → `RAISE EXCEPTION`, action surfaces error).
- Grants: `REVOKE ALL ON FUNCTION public.join_batch(...) FROM anon, authenticated;` (functions are PUBLIC-executable by default; same latent gap exists on `deliver_order`).

### 9.3 `src/app/actions/riderActions.ts` — remove auto-batch; rider lifecycle unchanged

> v2 CONTRADICTION FIX (was §9.3 "acceptOrder: Unchanged" vs §15 "FCFS cannot create a batch"): the resolution is **remove** the batch-creation block. FCFS stays solo-only.

| Action | Change |
|--------|--------|
| `acceptOrder` | **REMOVE the batch-creation block (`riderActions.ts:176-200`) and the `batch_id: batchId` write on the 2nd order (`:212`).** Rider accepts are solo-only from now on. Keep the `activeCount >= 2` cap. Delete the now-unused `randomUUID` import (`:11`) and the `isBatchedNonFinal` call at `:192` (see §11). This also kills the phantom-batch race (rewrite-before-claim, §18 E-2). |
| `startRiding` | Unchanged (per-order solo path; batched stops each start the same way). |
| `markOrderAsDeliveredRider` | Unchanged — keep per-order `deliver_order` RPC. **v2: NO `batches.status`/`current_stop` writes.** Trip progress is derived from the orders (e.g. 1 of 2 `delivered`); the audit row needs no transitions in MVP. |
| `getRiderActiveOrders` | Add `batch_id` (+ `batch_index`) to the selected columns (needed by the trip card). Keep `.limit(2)` — matches `BATCH_MAX_SIZE = 2` MVP. |
| `getRiderStats` | **Fix:** batch = 1 step toward nightly bonus; no phantom pickup pay on the 2nd stop (align with settlement dedupe). |
| `getRiderEarningHistory` | **Same dedupe fix** (v2 addition — same no-dedupe pattern as `getRiderStats`). |

### 9.4 No changes needed
`markFoodReady`, owner `acceptOrder`, `settlementActions`, `reportActions` (dedupe already batch-aware), `trackActions`, `menuActions`, `offerActions`, `authActions`, Razorpay, RLS lockdown migration. (`dispatchOrder` DOES change — see batch-aware branch in §9.1.)

### 9.5 Phase 0 hardening (separate small fix, do first — live money bugs)

1. **Remove auto-batch from `acceptOrder`** (above) — the only correct fix for both the blind re-price and the phantom-batch race. (v1's narrower "exclude `out_for_delivery` from the partner query" is subsumed: there is no partner query anymore.)
2. **Batch-aware cancel/delete cleanup (v2 re-scope — v1 blamed the wrong path):** customer `cancelOrder` can never hit a batched order (`preparing`/`ready` are forbidden statuses, `orderActions.ts:515-516`). The real hooks are **admin cancel** (`adminActions.updateOrderStatus → 'cancelled'`) and **soft delete** (`deleteOrder`, `adminActions.ts:136+`), plus the auto-cancel-SQL path for unpaid online orders (`20260908000000_auto_cancel_unpaid_online_orders.sql`, pre-rider so low-risk). On any of these hitting a batched order pre-dispatch: clear `batch_id`/`batch_index` on the survivor, restore its full solo earning (`calculateRiderEarning(distanceKm)`), delete/void the `batches` audit row. Otherwise the survivor keeps trip pricing for a trip that no longer exists.

---

## 10. UI Changes

### 10.1 Owner — order card ⚡ block
Files: `src/components/owner/OrderCard.tsx` (card) + `src/components/owner/OwnerDashboardClient.tsx` (fetch recommendations via `getBatchRecommendations`, pass to cards). `OrderCard` currently takes `{ order, updating, onAccept, onFoodReady, onDispatch }` (`OrderCard.tsx:9-15`) — add optional `recommendation` + `onCombine` props; `RiderPanel` (`:75-80`) already surfaces `rider_id`/`rider_phone` so combined state has a place to render.

On a `ready` + unassigned order card with a match, render:
```
⚡ RECOMMEND: Batch onto Rider Pravin's trip (Order A #ORD-1142)
   1 rider · 1 trip · 2 stops · saves ₹14 vs 2 solo trips
   [ ✔ Combine with Pravin ]        [ ☰ Assign solo ]
```
- **Copy rule (v2 fix):** the delta is the **owner's** saving (`soloA + soloB − tripEarning ≥ 0`), never "rider earns +₹X". v1's "+₹14 vs 2 solo trips" was wrong-signed — trip dead miles are paid once, so the rider total always drops vs 2 solos.
- Combine → `combineAndDispatch(A, B)`; success → card flips to "🚀 Combined with Rider X · Stop 2 of 2 — tap Dispatch".
- Assign solo → unchanged today's path (broadcast/FCFS).
- No match → no ⚡ block; card renders exactly as today.

### 10.2 Rider — trip card (UI grouping only, NO new actions)
Files: `src/components/rider/TerminalView.tsx` + `src/app/rider/dashboard/page.tsx` (passes plural `activeOrders`, `page.tsx:407`; `ActiveOrder` interface at `page.tsx:45-56` needs `batch_id`/`batch_index` added).

When `activeOrders.length == 2` AND both share non-null `batch_id` → render ONE grouped trip card instead of 2 independent cards:
- Header: "🚀 Trip · 2 stops · A → B" (stop order from `batch_index`) + combined earning breakdown.
- Stop 1 row: Navigate (existing Google Maps link, `TerminalView.tsx:222`) + Delivered (existing confirm modal, `:253-260`).
- Stop 2 row: same.
- **No `startBatchTrip` action** (v1 §9.3 deleted): each stop keeps its existing Start Riding / Delivered buttons, because both stops were dispatched together (§9.1) and the rider lifecycle is unchanged. Grouping is presentational.

When `batch_id` is null → rendering identical to today (2 independent cards = 2 back-to-back solos). This explicitly preserves "single + batch both" in the UI.

### 10.3 Customer tracking — out of MVP scope (Phase 3)
`OrderTracker` keeps working (per-order status + live rider location via existing polling). Phase 3 adds "Delivery 2 of 2" copy + real two-leg ETA. `orders_tracking` view already exposes `rider_id`; a batch rider's location already flows to both orders.

---

## 11. Earning Model (decision D9 — RESOLVED, single formula)

Phase 0 **deletes** the old accidental-model call (`calculateRiderEarning(d, true)` at `riderActions.ts:190-192`, which blindly cut the first order to fee-only). The manual model replaces it:

```
solo(X)      = fee(X) + ceil(distX) × ₹2            // = calculateRiderEarning(distX)
tripKm       = route(resto → stop1 → stop2)          // waypoint call, §9.1 step 3
tripDead     = ceil(tripKm) × ₹2                     // paid ONCE per trip
earning(trip)= fee(A) + fee(B) + tripDead
ownerSaving  = solo(A) + solo(B) − earning(trip) ≥ 0 // what the ⚡ card shows
```

- `tripKm` comes from the **same** waypoint route call that validates the combine — one API call serves validation + pricing. No fallback formula (v1's "farther-order dead miles" variant deleted): API failure blocks combine.
- Per-order split stored at join time (RPC inputs `p_earning_a/b`): recommended split = `fee(stop) + (stop==final ? tripDead : 0)` — dead miles ride on the final stop, matching the existing settlement-dedupe convention (2nd order of batch carries no separate pickup pay, `ownerActions.ts:487-490`). Exact split is an implementation detail as long as the pair sums to `earning(trip)`.
- **Phase 0 cleanup:** after removing the `isBatchedNonFinal` call site, keep the `calculateRiderEarning` signature (test at `pricing.test.ts:59-64` still passes) or remove the flag + update the test — implementer's choice, but do one deliberately. Do NOT leave a dead flag.

Bonus (₹100/₹200 nightly, `pricing.ts:35-39`): batch counts as **1** step (already how settlement + `getWeeklyRiderPayouts` count it). Fix `getRiderStats` (`riderActions.ts:438-470`) to match so the rider's own earnings view agrees with settlement.

---

## 12. Edge Cases (manual model)

| # | Case | Handling |
|---|-------|----------|
| E1 | A or B cancelled/deleted before dispatch | v2 re-scope: customer `cancelOrder` can't fire here (`orderActions.ts:515-516`); handle **admin cancel + soft delete** (§9.5.2): clear `batch_id`/`batch_index` on survivor + restore full solo earning + void `batches` row. |
| E2 | Rider accepted A via broadcast, then owner batches B onto A | No conflict: `join_batch` only touches B when B is `ready` + unassigned; A must already belong to the target rider (and be `preparing|ready`, never OFD). |
| E3 | Two owners/tabs combine the same order | `join_batch` RPC guards (`rider_id`/`batch_id` checks) → second attempt `RAISE EXCEPTION`, action surfaces error; chip gone on next refresh. |
| E4 | Rider goes offline between combine and dispatch | `dispatchOrder` batch branch re-checks `is_online`/`is_active` → clear error; owner un-batches (Phase-2 `unbatch`, §16.3) or re-assigns solo. |
| E5 | B scooped by FCFS broadcast in the seconds before owner taps Combine | `join_batch` fails (B.rider_id no longer null) → chip gone on next refresh. No partial state (single transaction). |
| E6 | A delivered or cancelled before dispatch | ⚡ block disappears (engine only matches active `preparing|ready` anchors + `ready`+unassigned B); `batches` row voided. |
| E7 | Rider has 2 active orders already | No match offered; existing cap (`riderActions.ts:172-174`) + `getRiderActiveOrders.limit(2)` block new accept. |
| E8 | Google Maps fails during batch route estimate | Block combine with the same "route unavailable" contract as `createOrder` (`orderActions.ts:176-180`) — never batch on a guess. |
| E9 | Opposite directions | Rejected by `angularDiffDeg ≤ 90` check server-side (or near-store skip, §8/D7); card never shows ⚡. |
| E10 | One stop delivered, other still out | Existing `deliver_order` RPC guards per order; nothing batch-specific to do (no `current_stop` in v2). |

---

## 13. Test Plan

| File | Additions |
|------|-----------|
| `src/lib/batch.test.ts` (new) | angular-diff threshold (same / perpendicular / opposite), near-store bearing skip (≤0.3 km), proximity boundary (0.9 vs 1.2 km), A∈{preparing,ready} + never-OFD rule, stop-order suggestion, recommendation grouping incl. renamed `ownerSaving`, no-match case, MAX_SIZE constant |
| `src/tests/unit/actions/ownerActions.test.ts` | `combineAndDispatch` happy path (2-stop route mocked); blocks: A not held by rider, A already OFD, B not ready, B already assigned, already-batched, opposite direction, rider offline, duplicate combine (RPC raises), route-API failure blocks; `getBatchRecommendations` shape; batch-aware `dispatchOrder` moves both stops |
| `src/tests/unit/actions/riderActions.test.ts` | `acceptOrder` **never sets `batch_id`** (solo-only; 2nd accept keeps full solo earning); cap still rejects 3rd; solo lifecycle unchanged; `getRiderActiveOrders` returns `batch_id`/`batch_index`; `getRiderStats` + `getRiderEarningHistory` batch-dedupe |
| `src/tests/unit/lib/pricing.test.ts` | trip formula `fee(A)+fee(B)+ceil(tripKm)×2`; `ownerSaving ≥ 0`; Phase-0 `isBatchedNonFinal` decision (kept or removed + test updated) |
| `src/components/rider/TerminalView.test.tsx` | grouped trip card renders when `batch_id` shared (stop order from `batch_index`); 2 independent cards when null |
| `src/tests/unit/actions/settlementActions.test.ts` | batch counted once (extend existing dedupe at `ownerActions.test.ts:164-181`) |
| Integration `src/tests/integration/cod/*` | owner combines → both dispatch → deliver stop 1 → deliver stop 2 → settlement counts batch once + earnings = `fee(A)+fee(B)+tripDead` (blueprint already lists batching as planned P1: `docs/cod-testing-blueprint.md:172-174`) |

Mocking note (follows existing patterns in `riderActions.test.ts`/`ownerActions.test.ts`): mock `@/lib/supabaseAdmin`, `@/app/actions/distanceActions.getGoogleMapsRouteData` (return `{ distanceKm: tripKm, durationSeconds }`), `next/cache.revalidatePath`; assert `{ success, data?, error? }` shapes.

---

## 14. Build Order & Effort

| Phase | Scope | Est. |
|-------|-------|------|
| **0. Hardening (do FIRST, shippable alone)** | Remove auto-batch from `acceptOrder` (blind re-price + phantom-batch race); admin-cancel/soft-delete batch cleanup | ~0.5 day |
| **1. Data + engine** | Migration `20260910000000_batch_trips.sql` (§7 canonical SQL) + types regen + `src/lib/batch.ts` + `batch.test.ts` | ~0.5 day |
| **2. Owner combine** | Waypoint support in `distanceActions` (`intermediates`) + `join_batch` RPC (+REVOKE) + `getBatchRecommendations` + `combineAndDispatch` + batch-aware `dispatchOrder` + OrderCard ⚡ block (owner-saving copy) | ~1 day |
| **3. Stats alignment** | `getRiderStats` + `getRiderEarningHistory` batch-dedupe fix | ~0.25 day |
| **4. Rider trip card (UI-only)** | TerminalView grouped card (no new actions) + `batch_id`/`batch_index` in `ActiveOrder` types | ~0.5 day |
| **5. Verify** | `npm run build && npm run test && npm run lint` + integration suite (§13) | ~0.25 day |

**Total ≈ 2.5–3 focused days.** Phase 0 is independently shippable (kills two live money bugs with zero batch UI).

---

## 15. Definition of Done (verify before claiming done)

- [ ] `npm run build` passes
- [ ] `npm run test` passes (all unit + integration)
- [ ] `npm run lint` passes
- [ ] Solo order flow byte-identical to today when no batching is used (regression suite) — incl. `acceptOrder` 2nd-accept now keeps full solo earning (no `batch_id`)
- [ ] Batch only possible via owner `combineAndDispatch`; FCFS cannot create a batch (assert: no `batch_id` write in `acceptOrder`)
- [ ] A∈{preparing,ready}+rider-held + B=`ready`+unassigned + `angularDiffDeg ≤ 90` (or near-store skip) + rider-proximity enforced server-side (never trust the chip)
- [ ] Second order never broadcast once combined (targeted assignment: `rider_id NOT NULL` ⇒ out of `getUnassignedOrders`/broadcast view)
- [ ] Settlement / stats / bonus all count a batch as 1 trip consistently
- [ ] Cancel of a batched order restores full earning on the survivor
- [ ] New unit tests for engine + actions + UI pass (see §13)

---

## 16. Open Items / Sign-offs Needed

1. ~~**D9 final earning formula**~~ — **RESOLVED in v2 (§11):** `fee(A)+fee(B)+ceil(tripKm)×₹2`, route failure blocks combine. No fallback variant.
2. **Owner override toggle**: allow owner to force a batch outside the 90° rule (currently blocked). Recommended Phase 2 addition.
3. **Un-batch admin action**: owner "undo combine" before dispatch (small `unbatch` action: clear `batch_id`/`batch_index` on both, restore solo earnings, void `batches` row). Recommended Phase 2 — also the E4 recovery path.
4. **Rider consent**: whether rider gets a "Batch?" prompt on the trip card or the trip is simply assigned (currently: assigned, trip card shows it). Decide at Phase 4 (cosmetic).
5. **Phase 3 backlog**: batch ETA on customer tracking, batch history/reporting rows, Google detour-cost routing replacing the bearing heuristic, `orders_broadcast` batch-aware view, Android/Electron smoke test.
6. **3-order batches**: see §17 — needs sign-off on detour-ratio threshold + 3-stop UI before unlocking `BATCH_MAX_SIZE = 3`.

---

## 17. Max Batch Size — Should We Do 3 Orders? (v2 analysis, NEW)

**Short answer: ship MVP at max 2; make 3 a cheap Phase-2 unlock. Do NOT ship 3 on day one.**

### 17.1 Why 2 is the right MVP

| Factor | 2-stop | 3-stop (why it waits) |
|--------|--------|------------------------|
| Demand reality | Pairs of same-direction `ready` orders happen regularly at 25–30 orders/day, 2–4 part-time riders (`docs/rider_earning.md:126-130`) | Same-direction *triples* in the same ~15-min window are rare — unused feature carrying risk surface |
| Failure blast radius | 2 late deliveries | 3 late + 3 cold meals + 3 refunds; violates the "never opposite" principle harder |
| Food wait | B is `ready` by construction (D8) | C must also be `ready` in-window; every extra stop adds dwell time for the other bags |
| Rider capacity | Bike-friendly | 3 parcels on a student part-timer's two-wheeler is a physical-fit question, not just code |
| Settlement today | `seenBatches` Set already dedupes N orders per `batch_id` — no change needed for 3 | "Batch = 1 trip" bonus gets *more* contentious at 3 (3 drops, 1 step) — needs a policy call first |
| UI | Grouped 2-stop card | 3-stop card + reordering + per-stop ETAs — real design work |

### 17.2 What "3-ready" costs (deliberately cheap — do it in MVP)

Schema and engine are written so unlocking 3 later is config + guard + UI, not a migration:

1. **Schema:** `batch_index` is plain INTEGER (holds 3); `stop_order JSONB` array (holds 3); `order_ids UUID[]` (holds 3). Nothing to migrate later.
2. **Engine:** `BATCH_MAX_SIZE = 2` gates everything (`join_batch` count guard, `getRiderActiveOrders.limit`, picker). Unlock = set `3` + detour guard.
3. **Detour guard (the real safety for 3):** bearing-diff does NOT scale to 3 stops. Unlock condition is a **detour-ratio check on the real route**: `tripKm(3 stops) ≤ BATCH_MAX_DETOUR_RATIO × longest-solo-leg` (default 1.4). `tripKm` is already on the `batches` row (§7), so tuning later needs no backfill.
4. **Cap plumbing at unlock:** `activeCount >= BATCH_MAX_SIZE`, `getRiderActiveOrders.limit(BATCH_MAX_SIZE)`, `join_batch` guard, TerminalView grouping, stats/settlement already N-safe.

### 17.3 Unlock checklist (Phase 2, needs sign-off)

- [ ] Detour-ratio threshold agreed (default 1.4) + `BATCH_MAX_SIZE = 3`
- [ ] 3-stop waypoint route (2 `intermediates`, same Routes API) + `ownerSaving` still ≥ 0 else block
- [ ] 3-stop rider card UI (stop list, per-stop Navigate/Delivered, nearer-first order)
- [ ] Rider bonus policy for triples (1 step vs 1.5?) — money + morale decision, not code
- [ ] Load test: 3 concurrent `ready` same-direction orders → single `join_batch` transaction

---

## 18. v2 Changelog — What the Cross-Verification Changed and Why

| # | v1 claim | Verdict | v2 fix |
|---|----------|---------|--------|
| E-1 | §9.3 "`acceptOrder`: Unchanged" **vs** §15 "FCFS cannot create a batch" | CONTRADICTION — both can't be true | **Remove** auto-batch block (`riderActions.ts:176-200` + `:212`); FCFS is solo-only (§9.3/§9.5) |
| E-2 | (missed) First-order rewrite runs *before* the FCFS claim — a snipe between them leaves A re-priced + stamped for a batch that never happened | LIVE RACE, unmentioned in v1 | Fixed by E-1's removal; on record here |
| E-3 | §8 "`isBatchable`: both orders `ready`" | SPEC BUG — kills the common case (A accepted earlier while `preparing`) | A∈{preparing,ready}+rider-held, never OFD; B=`ready`+unassigned (§8/D8/§9.1) |
| E-4 | §10.1 card copy "+₹14 vs 2 solo trips" | WRONG-SIGNED — rider total always *drops* (dead miles paid once) | "saves ₹14" = **owner** saving (§10.1/§11) |
| E-5 | §9.5/E1 "customer grace-window cancel breaks batches" | WRONG PATH — `cancelOrder` forbids `preparing`/`ready` (`orderActions.ts:515-516`) | Hooks are admin-cancel + soft-delete + auto-cancel-SQL (§9.5.2/E1) |
| E-6 | §3.5 cites superseded migration `20260906...`; §7 SQL garbled/unrunnable | CITATION ROT + BROKEN SQL | Canonical = lockdown migration; §7 rewritten clean + idempotent |
| E-7 | (missed) New `join_batch` RPC callable by anon by default | SECURITY GAP | `REVOKE ... FROM anon, authenticated` (§7/§9.2) |
| E-8 | (missed) `getRiderEarningHistory` same no-dedupe pattern as `getRiderStats` | MISSED INCONSISTENCY | Same fix, same phase (§9.3/D10) |
| S-1 | Trip state machine (`startBatchTrip`, `status`, `current_stop`) | OVER-ENGINEERING — duplicates per-order lifecycle | DELETED; trip emerges from `batch_id` + joint dispatch (§6/§9.1); rider UI grouping-only (§10.2) |
| S-2 | D9 left open with two variants | DEFERRED decision blocking pricing code | RESOLVED: single formula, route-failure blocks (§11) |
| S-3 | `dispatchOrder` listed as "no changes" | GAP — two Dispatch taps desync the trip | Batch-aware branch dispatches both stops (§9.1/E4) |
| S-4 | Near-store bearings treated as signal | NOISE — bearings within ~300 m are meaningless | Near-store skip + `BATCH_NEAR_STORE_KM` (§8/D7) |
| N-1 | — | NEW | §17: max-size analysis (MVP=2, 3-ready schema, unlock checklist) |

*End of document (v2). v1 inventory (§3) verified ~90% accurate; §4 gap analysis stands. All v2 corrections cite file:line.*