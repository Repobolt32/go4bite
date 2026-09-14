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
