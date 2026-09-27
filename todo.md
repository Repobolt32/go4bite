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

# TODO — Order Quota + Plans (pricing FINAL)

**Status 2026-09-28: implemented** (Tasks 1–6 of `docs/plans/2026-09-27-order-quota-plans.md`, commits `efc619d`→`f8a44f6` + guard). Items below are checked as completed; manual-op and verify items are annotated inline.

Date: 2026-09-27. **Pricing finalized same day — supersedes earlier Founding/Scale/₹1.50 draft.** This repo (single-resto template) currently has **no order limit and no plan tiers**. Plan/quota work happens HERE, not in goodrest-claude (that repo stays single-resto). Full pricing + landing-page copy + quiz logic: `E:\desktop\landing-page-restoloop\todo.md`.

## Final pricing (owner-signed, 2026-09-27)

Sales script = **3 numbers only**: 7 days free (with live menu setup) → ₹999/month → cancel anytime. Never quote ₹6,999 on a cold call — hear their order count first; upgrades happen organically via credits.

| Plan | Price/mo | Included orders | Overage | Who |
|---|---|---|---|---|
| Starter | ₹999 | 250 | ₹2.50/order | new & small restaurants |
| Growth ⭐ Most Popular | ₹2,999 | 1,000 | ₹2.50/order | busy, growing restaurants |
| Pro | ₹6,999 | Unlimited (fair use 10,000/mo) | — | high-volume restaurants |
| Enterprise | Let's Talk | Custom | Custom | multi-outlet chains |

Internal upgrade thresholds (never on landing page): Starter→Growth ~1,000 orders/mo, Growth→Pro ~2,600 orders/mo — past these the next plan is cheaper than credits (₹1.50 overage failed this test; ₹2.50 fixes it).

Economics backing it (verified): maps cost ₹0.50/order (DRIVE, list rate, no free tier), fixed platform ≈ ₹3,925/mo static (Vercel Pro + Supabase Pro + domain). Every tier ≥2× cost at plan volume; credit margin = ₹2.50 in vs ₹0.50 out = +₹2.00/order.

## Credit system — ₹2.50/order (full spec: landing-page-restoloop/credit-system.md)
- Never block/throttle orders at quota — credit is a billing event only
- Billed in arrears: next month's manual UPI statement = extra orders × ₹2.50; no prepaid packs, no slabs, no caps on Starter/Growth
- Mid-month upgrade → credits stop accruing from that point
- Pro >10,000 orders/mo → Let's Talk handoff (fair-use line; never auto-block)
- Customer copy: "Extra orders at just ₹2.50 each — you are never blocked, ever." Never: "overage", "credit purchase", "you must upgrade"

## Hard constraints (from owner + prior decisions)
- [ ] **Never block orders at quota** — overage is a billing event, never a checkout failure (orders must always go through)
- [ ] **Manual UPI collection only** — no Razorpay subscription/webhooks for SaaS fee (decided: customer money → resto's own Razorpay; SaaS fee is separate manual UPI)
- [ ] License gate (`src/lib/license.ts`) currently checks expiry only — plan enforcement layers in WITHOUT breaking existing licenses (no `LicenseLock.tsx` regressions)
- [ ] Do NOT build yet (do-not-build-yet list): self-serve checkout, auto-proration, plan downgrade flows, prepaid credit packs — add when demand shows

## Issues / tasks

### 1. Usage metering — "how many orders this month"
- [x] Decide counter source: derive from `orders` table count by month (`restaurant_id` + `created_at`) vs a `monthly_usage` counter row (derive = no drift, needs index; counter = cheap, needs RPC update hooks) — **decided: derive from `orders`**
- [x] Server action `getMonthlyUsage()` — returns `orders_used`, `plan_included`, `overage_orders` for current billing month (IST) — **`src/app/actions/usageActions.ts`**
- [x] Fallback: if usage query fails, UI shows nothing (NEVER gates order placement) — **banner renders null; panel shows friendly notice; neither affects ordering**

### 2. Plan field — where quota lives
- [x] Add plan to license payload (`license.ts`): `plan_id`, `included_orders`, `overage_rate`, `price_locked` (founding grandfather flag) — **`select=*` + `getLicensePlanInfo()`; central DB migration: `docs/central-license-plan-fields.sql`**
- [x] Keep backward compat: existing licenses without plan = treat as unlimited/legacy (do not lock out current client) — **legacy = unlimited tests in `license.test.ts` / `plans.test.ts`**
- [x] Plan catalog as static config (no DB table needed for 4 entries: Starter/Growth/Pro/Enterprise; single-resto template) — **`src/lib/plans.ts`**

### 3. Owner UI — visible meter (transparency = the whole point)
- [x] Dashboard banner: "X / 250 orders this month" — plain, no upsell nag (per plan: 250 / 1,000 / unlimited) — **`src/components/owner/PlanUsageBanner.tsx`**
- [x] Overage state: "312 orders — 62 over plan (₹155)" — informational only — **banner + `/admin/plan` panel**
- [x] Settings/plan page: current plan, included orders, price, grandfather note if `price_locked` — **`/admin/plan` (`PlanUsagePanel`)**
- [x] Owner can see billing month progress (day + orders) — builds trust for manual UPI renewal — **"Day N of M · Month YYYY" in banner + panel**

### 4. Renewal / expiry (billing-aware license)
- [x] License expiry stays the single block condition (existing behavior — only "Expired" blocks) — **pre-existing semantics verified unchanged by `license.test.ts` (14 pass)**
- [x] Grace notice at expiry −3 days on dashboard (renewal UPI reminder with month's statement) — **renewal banner ≤3 days + "View statement" link; grace-state copy in banner + panel**
- [ ] Plan change = swap license payload on central Supabase row (manual, owner-side — no self-serve flow) — **manual op — see DEPLOY-CHECKLIST "Plan / Quota (central license DB)" section**

### 5. Billing statement (for manual UPI)
- [x] Generate month summary: base plan price + extra orders × ₹2.50 = total due — **statement card on `/admin/plan` (manual UPI only)**
- [x] Admin/owner copy — keep it a simple read view, no PDF/invoicing engine (do-not-build-yet) — **read-only JSX, no invoicing code**

### 6. Tests + verify
- [x] Unit: usage count correct across month boundary (IST), overage math, legacy license = no block — **`plans.test.ts`, `usageActions.test.ts`, `license.test.ts`**
- [x] Unit: order placement NEVER calls quota check (assert no gate path exists) — **`quota-no-gate.test.ts` (verified it fails when a quota reference is injected)**
- [x] `npm run build` / `npm run test` / `npm run lint` all pass — **Task 7 verified 2026-09-28: lint 0 errors/23 warnings (baseline), test 1282 passed/12 skipped/0 failed, build passes**

## Explicit non-goals (this round)
- Multi-tenant `tenant_id` work (separate decision, stays future)
- Razorpay for SaaS fee, auto-invoicing, proration, per-day billing
