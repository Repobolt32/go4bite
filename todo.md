# TODO — 2-Way Settlement Handshake (Owner → Rider Confirm)

## Goal
Owner taps Settle only after handing cash. Rider sees persistent banner + confirms receipt. Owner dashboard shows Settled only after rider confirm. Async — no need for both online at same time.

## Status Model
- `UNSETTLED` (no row) → `PENDING` (owner initiated, amount frozen) → `SETTLED` (rider confirmed)
- V1: only Confirm on rider side, no Dispute button. Owner can Cancel pending.

## Tasks

### 1. DB migration — `rider_settlements` status
- [ ] Add `status TEXT NOT NULL DEFAULT 'pending'` with check `status IN ('pending','settled')`
- [ ] Add `initiated_at TIMESTAMPTZ DEFAULT now()`, `acknowledged_at TIMESTAMPTZ NULL`
- [ ] Backfill existing rows: `status='settled'`, `acknowledged_at=settled_at` where already settled
- [ ] Keep unique `(rider_id, week_start)` — prevents double initiate
- [ ] Verify RLS still service-role only (server actions bypass via supabaseAdmin)

### 2. Server actions — `src/app/actions/settlementActions.ts`
- [ ] Rename/split current `settleWeeklyPayout` → `initiateSettlement(payload)`:
  - [ ] `verifyAdminSession()` first, validate `riderId/weekStart/weekEnd` + UUID
  - [ ] Recompute totals from `orders` (delivered, not deleted, week range) + freeze `total_amount`
  - [ ] Block if rider has active in-flight orders
  - [ ] Upsert with `status='pending'`, `initiated_at=now()`, keep `total_settled` RPC increment ONLY on settled (not on pending) — decide: increment on ack, not initiate
  - [ ] Return `{ success, data?, error? }`, try/catch every async op
- [ ] Add `acknowledgeSettlement(riderId, weekStart)`:
  - [ ] `verifyRiderSession()`, enforce `session.id === riderId`
  - [ ] Update `status='settled'`, `acknowledged_at=now()` where `status='pending'`
  - [ ] Idempotent: if already `settled`, return success (double-tap safe)
  - [ ] Move `increment_rider_settlement` RPC call here (difference-based, as today)
- [ ] Add `cancelPendingSettlement(riderId, weekStart)` (admin only) for misclicks
- [ ] Update `getRiderWeekSettlementStatus` to return `status + total_amount + settled_at/acknowledged_at`
- [ ] Update `getWeeklyRiderPayouts` / `getAdminSettlementStatus` (`ownerActions.ts`) to distinguish pending vs settled

### 3. Owner UI — `RiderPayoutsPanel.tsx`
- [ ] Button copy: `Settle` → `Mark as Paid` with confirm dialog showing frozen amount
- [ ] After initiate: row shows `Waiting for rider` (yellow), not green `Settled`
- [ ] Poll or realtime refresh so it flips to `Settled` after rider ack without manual reload
- [ ] Allow Cancel pending (small undo link)
- [ ] Keep note input, pass through on initiate

### 4. Rider UI — `EarningsView.tsx` + dashboard
- [ ] Persistent banner (not one-time popup): if `status='pending'`, show top banner every app open until confirmed
- [ ] Banner shows frozen amount + week range + note, with `Confirm Receipt` button
- [ ] Confirm calls `acknowledgeSettlement`, handles double-tap disabled state
- [ ] Keep existing `Settled` / `Partial` badges, drive off `status='settled'`
- [ ] Survives login on new phone (fetch status on mount via `riderId + weekStart`)

### 5. Realtime / refresh
- [ ] Owner panel subscribes to `rider_settlements` changes for current `week_start` OR polls on interval + on focus
- [ ] Rider banner fetches on mount + subscribes (fallback to fetch — works offline-then-online)

### 6. Edge cases (agreed: server-persisted, no both-online requirement)
- [ ] Rider offline at initiate → sees banner on next login. OK.
- [ ] New delivery between initiate and ack → ignored (amount frozen at initiate). Document this.
- [ ] Week rollover before ack → ack still applies to original `week_start`. New week starts fresh.
- [ ] Double initiate / double ack → safe via unique constraint + idempotent update.

### 7. Tests
- [ ] Unit: `settlementActions.test.ts` — initiate creates pending, ack flips to settled, double ack safe, rider cannot ack other rider, admin cannot ack, cancel works
- [ ] E2E: `settlement-flow.spec.ts` — owner initiate → rider sees pending → rider confirm → owner sees settled
- [ ] Manual: kill app before confirm, login on second device, confirm there

### 8. Verify before done
- [ ] `npm run build` must pass
- [ ] `npm run test` must pass
- [ ] `npm run lint` must pass

---

# TODO — Order Quota + Plans (issue log; NOTHING implemented yet)

Date: 2026-09-27. Added per owner instruction — this repo (single-resto template) currently has **no order limit and no plan tiers**. Pricing/plan work happens HERE, not in goodrest-claude (that repo stays single-resto).

## Decided pricing (owner-signed, 2026-09-27)

Sales script = **3 numbers only**: 7 days free (with live menu setup) → ₹999/month → cancel anytime. Never quote ₹5k/₹6k on a cold call; upgrades happen organically via overage.

| Plan | Price/mo | Included orders | Overage | Who |
|---|---|---|---|---|
| Founding (first 10, grandfathered forever) | ₹999 (+ ₹999 setup, waived if menu ≤24h) | 300 | ₹1.50/order | cold-call close, 10/day Rapido guy |
| Starter (after founding) | ₹1,499 | 500 | ₹1.50/order | standard |
| Scale (add when first whale hesitates) | ₹5,999 | 5,000 | ₹1.50/order | 5,000-order resto |

Economics backing it (verified): maps cost ₹0.50/order (DRIVE, list rate, no free tier), fixed platform ≈ ₹3,925/mo static (Vercel Pro + Supabase Pro + domain). Every tier ≥2× cost at every volume; marginal order ₹1.50 in vs ₹0.50 out.

## Hard constraints (from owner + prior decisions)
- [ ] **Never block orders at quota** — overage is a billing event, never a checkout failure (orders must always go through)
- [ ] **Manual UPI collection only** — no Razorpay subscription/webhooks for SaaS fee (decided: customer money → resto's own Razorpay; SaaS fee is separate manual UPI)
- [ ] License gate (`src/lib/license.ts`) currently checks expiry only — plan enforcement layers in WITHOUT breaking existing licenses (no `LicenseLock.tsx` regressions)
- [ ] Do NOT build yet (do-not-build-yet list): self-serve checkout, auto-proration, plan downgrade flows — add when demand shows

## Issues / tasks

### 1. Usage metering — "how many orders this month"
- [ ] Decide counter source: derive from `orders` table count by month (`restaurant_id` + `created_at`) vs a `monthly_usage` counter row (derive = no drift, needs index; counter = cheap, needs RPC update hooks)
- [ ] Server action `getMonthlyUsage()` — returns `orders_used`, `plan_included`, `overage_orders` for current billing month (IST)
- [ ] Fallback: if usage query fails, UI shows nothing (NEVER gates order placement)

### 2. Plan field — where quota lives
- [ ] Add plan to license payload (`license.ts`): `plan_id`, `included_orders`, `overage_rate`, `price_locked` (founding grandfather flag)
- [ ] Keep backward compat: existing licenses without plan = treat as unlimited/legacy (do not lock out current client)
- [ ] Plan catalog as static config (no DB table needed for 3 plans; single-resto template)

### 3. Owner UI — visible meter (transparency = the whole point)
- [ ] Dashboard banner: "X / 300 orders this month" — plain, no upsell nag
- [ ] Overage state: "312 orders — 12 over plan (₹18)" — informational only
- [ ] Settings/plan page: current plan, included orders, price, grandfather note if `price_locked`
- [ ] Owner can see billing month progress (day + orders) — builds trust for manual UPI renewal

### 4. Renewal / expiry (billing-aware license)
- [ ] License expiry stays the single block condition (existing behavior — only "Expired" blocks)
- [ ] Grace notice at expiry −3 days on dashboard (renewal UPI reminder with month's statement)
- [ ] Plan change = swap license payload on central Supabase row (manual, owner-side — no self-serve flow)

### 5. Billing statement (for manual UPI)
- [ ] Generate month summary: base plan price + overage orders × ₹1.50 = total due
- [ ] Admin/owner copy — keep it a simple read view, no PDF/invoicing engine (do-not-build-yet)

### 6. Tests + verify
- [ ] Unit: usage count correct across month boundary (IST), overage math, legacy license = no block
- [ ] Unit: order placement NEVER calls quota check (assert no gate path exists)
- [ ] `npm run build` / `npm run test` / `npm run lint` all pass

## Explicit non-goals (this round)
- Multi-tenant `tenant_id` work (separate decision, stays future)
- Razorpay for SaaS fee, auto-invoicing, proration, per-day billing
