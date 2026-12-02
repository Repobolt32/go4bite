# Batch failure-path defects — detailed TDD spec

Status: **open defects, nothing fixed.** Evidence collected 2026-11-30 by driving the real owner
dashboard with Playwright against the configured Supabase project, then independently reviewed by
a fresh adversarial agent (static verification, no rerun).

- Probe source plan: `docs/plans/2026-11-30-batch-failure-paths-PLAN.md` (hypothesis matrix).
  **Its M1 row at line 76 is stale** — M1 was disproved; see §7. This document supersedes it.
- Probe harnesses (uncommitted, not regression specs):
  - `src/tests/e2e/batch-failure-paths.spec.ts` (11 probes)
  - `src/tests/e2e/batch-failure-paths-keyless.spec.ts` (2 probes)
- Line numbers below are against commit `85e9e30` plus the uncommitted probe files.

Severity order for next session:

| Rank | ID | Defect | Severity | Fail-safe? |
|------|----|--------|----------|------------|
| 1 | **BF-01** (probe D9 / H4) | Customer cancels one stop of a batch → survivor is permanently undispatchable | **Critical** | No — live order bricked |
| 2 | **BF-02** (probe M2 / H3) | Merge banner offered for an offline rider → raw DB trigger error on click | **Medium** | Yes — no batch written |
| 3 | **BF-03** (probe C5 / H1) | Combine chip offered when rider already has 2 active orders → RPC cap error on click | **Low** | Yes — no batch written |

BF-01 has a latent sibling bug (**BF-01b**, §2.7) that must be fixed before any reused cleanup
helper can work: the admin-only dissolution helper deletes a `batches` row while one member order
still references it, which the FK `ON DELETE RESTRICT` will reject.

---

## 0. Start here next session

1. Decide the three product questions in §9 (offline merges, survivor earning/ETA, post-dispatch
   cancels). BF-02 cannot be implemented correctly without the first decision.
2. Write the red tests in this order:
   - BF-01 integration: `src/tests/integration/batch-cancel-dissolution.test.ts`
   - BF-01 unit (contract only): `src/tests/unit/actions/orderCancelBatchCleanup.test.ts`
   - BF-02 unit: extend `src/tests/unit/actions/ownerHeldPairActions.test.ts` and add
     `src/tests/unit/actions/ownerLostBatchAlerts.test.ts`
   - BF-03 unit: extend the existing `getBatchRecommendations` test file
3. Implement, then convert/keep the E2E regressions (§6).
4. Gates per change: `npm run lint` + targeted `npx vitest run <files>` → `npm run build` →
   targeted Playwright → session end `npm run lint && npm run verify:static && npm run test && npm run build`.

Do not run any of this against a live restaurant database. Use a throwaway/test project only.

---

## 1. Evidence provenance and environment

- Probes ran on the normal dev server (port 3000, real Maps key) and the keyless server
  (port 3001, `GOOGLE_MAPS_API_KEY=''`), configured in `playwright.config.ts`.
- Seeds use the service key (`SUPABASE_SECRET_KEY || SUPABASE_SERVICE_ROLE_KEY`) and restaurant
  coordinates from `NEXT_PUBLIC_RESTO_LAT/LNG`; no hardcoded restaurant values.
- Probe prefixes `E2EBF` / `E2EBK`; `beforeAll`/`afterAll` sweep stale rows and assert zero
  leftovers. All probe rows were deleted after the run.
- Results:
  - Normal server: 7 passed, 4 failed. The 4 failures were D9 + M2 (confirmed defects) and
    C5 + M1 (initially seed-constraint failures). After fixing the C5 seed and rewriting M1:
    **C5 fails as the H1 defect; M1 passes as a DB-guard probe.**
  - Keyless server: **2 passed** (`K1`, `K2`).
  - `npm run lint`: 0 errors, 22 pre-existing warnings.
- The runtime strings in this document were observed in the probe run. The independent reviewer
  verified mechanics statically and upheld every verdict; it did not rerun the probes.
- Probe caveat: C5 and M2 end in a hardcoded `expect(true).toBe(false)`. The red test status is
  only the defect signal; the meaningful evidence is the toast/DB assertions immediately before
  that line. These files are disposable probes, not regression specs (see §6).

---

## 2. BF-01 — cancelled stop strands the survivor in a dead batch

### 2.1 Summary

A batch is two orders (`BATCH_MAX_SIZE = 2`). If the customer cancels one order after the owner
combined the pair but before dispatch, the other order keeps `batch_id` / `batch_index`, the
`batches` row survives, and the owner cannot dispatch the survivor. There is no in-app recovery
path. The rider cannot pick it up either: the pickup-code RPC requires the number of deliverable
batch stops to equal the batch member count, which is 1 vs 2 after the cancel.

### 2.2 Impact

- A paid/confirmed order becomes permanently stuck in `ready` — no dispatch, no rider pickup,
  no unbatch action.
- Owner sees `Dispatch failed: Batch sibling is not ready — trip not dispatched` with no next step.
- Customer waits; the owner has to cancel the survivor too (losing the sale) or manipulate the DB.

### 2.3 Exact observed behavior

Probe `D9` (`src/tests/e2e/batch-failure-paths.spec.ts:559`):

1. Seed rider `r1` with ready order A assigned; ready unassigned order B nearby.
2. Owner dashboard → chip on B → **Combine with** → both orders are in one batch.
3. Customer session on `/track/order/<B>` → **Cancel Order** → **Yes, Cancel Order**.
4. B becomes `cancelled`.
5. Owner opens A and clicks **Manual dispatch**.
6. Observed inline error: `Dispatch failed: Batch sibling is not ready — trip not dispatched`.
7. DB state: A still has the batch's UUID in `batch_id`; the `batches` row still exists.
   Probe failure message: `H4 DEFECT: customer cancelled stop 2 (<B-uuid>) but stop 1 stayed
   batched; dispatch said: ...`.

### 2.4 Reproduction recipe

State needed: two `ready` orders in one `batches` row, one customer-cancellable. The probe's
seed shows the minimal shape:

- rider: `is_active=true`, `is_online=true`
- A: `rider_id=r1`, `order_status='ready'`, `payment_method='cod'`, coordinates set
- B: `rider_id=null`, `order_status='ready'`, same shape
- Combine via the UI or `join_batch(...)`.

Then cancel B through the customer track page and try to dispatch A.

### 2.5 Root cause (verified)

1. **Cancellation never touches batch membership.**
   - `src/app/actions/orderActions.ts:1134` selects `batch_id` in the order snapshot.
   - The guarded update payload at `:1234-1244` sets `order_status`, `cancelled_by`,
     `cancel_reason`, `delivered_at`, `cancellation_stage`, `cancellation_refund_amount` —
     **no batch fields**. `batch_id` is only read again at `:1320-1326` to stamp
     `order_returns.batch_id`.
   - `closePickupCode(orderId, 'cancelled', 'customer')` runs at `:1287-1289`, which closes only
     the cancelled order's code.
2. **Dispatch hard-blocks on the sibling.**
   - `src/app/actions/ownerActions.ts:246-255` selects the sibling by `batch_id` and rejects
     unless `sibling.order_status === 'ready'` with `Batch sibling is not ready — trip not
     dispatched`. There is no branch for `cancelled` that dissolves the batch.
3. **Rider pickup is also blocked.**
   - `supabase/migrations/20261106000000_rider_entered_pickup_otp.sql:84-100` gathers deliverable
     stops (`ready|out_for_delivery`) and compares `array_length(stop_ids,1)` with the full batch
     member count; after a cancel that is 1 ≠ 2, so the RPC returns false.
4. **Nothing else dissolves it.**
   - No unbatch/dissolve export exists in `ownerActions.ts` (full export list reviewed).
   - The stuck-order cron explicitly excludes rider-assigned orders:
     `src/app/api/cron/complete-stuck-orders/route.ts:9-15`.
   - The only dissolution code is `cleanupBatchSurvivors` in
     `src/app/actions/adminActions.ts:61-102`, called from `updateOrderStatus` (`:259-265`) and
     `deleteOrder` (`:433-439`) — and it is broken (see §2.7) and its admin actions have no UI
     importers in this repo.

Reachability: the customer-facing cancel path is `cancelOrder` from the track page
(`src/app/track/order/[id]/page.tsx:199-215`) and `CheckoutForm.tsx:725` (price-changed
auto-cancel). The probe proved a batched `ready` order is cancellable. Admin
`updateOrderStatus` is the other writer but is unwired.

### 2.6 What a correct dissolution must restore

Batch membership writes more than `batch_id`:

| Field / row | Written by | Must be reset for survivor |
|---|---|---|
| `orders.batch_id` | `join_batch`, `join_batch_held_pair` | `NULL` |
| `orders.batch_index` | same | `NULL` |
| `orders.rider_earning` | same (`p_earning_a`, `p_earning_b`; second stop carries dead miles) | Solo payout for survivor (`calculateRiderPayout(distance_km, payoutConfig)`, the convention the admin helper already uses) |
| `orders.duration_seconds`, `orders.eta_minutes` (stop 2 only) | F9 rewrite in `combineAndDispatch` (`ownerActions.ts:887-905`) and `combineHeldPair` (`:1260-1278`) | Solo values if the survivor was stop 2. **Original solo values are overwritten and not stored** — recompute or decide a policy |
| `batches` row | `join_batch` insert | delete after all member `batch_id`s are cleared (FK RESTRICT) |
| pickup-code stop count | derived from batch membership | dissolves when `batch_id` is NULL (single-stop branch) |

The cancelled order must also have `batch_id`/`batch_index` cleared. Leaving them set is what
makes the `batches` delete fail under FK RESTRICT.

### 2.7 BF-01b — the existing admin cleanup helper cannot delete the batch

`cleanupBatchSurvivors` (`src/app/actions/adminActions.ts:61-102`):

- selects members with `.neq('id', excludedOrderId)` (`:64-68`) and never clears the cancelled
  order's `batch_id`;
- `updateData` in `updateOrderStatus` (`:150-162`) does not even include `batch_id`;
- then deletes `batches` (`:90-93`), which the FK rejects:
  `orders_batch_id_fkey ... ON DELETE RESTRICT`
  (`supabase/migrations/20260917010000_wave_g_db_integrity.sql:14-18`).

Net effect on the admin path: order is cancelled, cleanup fails, survivor stays batched, batch row
remains — the same dead end, plus an error return. This is latent only because the admin action is
unwired. **Do not reuse this helper without fixing the excluded-order clearing and the delete
ordering.** A red integration test should fail on the current code.

### 2.8 Open product decisions (BF-01)

1. **Survivor earnings:** recompute solo payout (admin-helper convention) — confirm.
2. **Survivor ETA when it was stop 2:** original `duration_seconds`/`eta_minutes` were overwritten
   at join time. Options: recompute a solo route estimate at dissolution; capture and store the
   pre-join values at join time (schema/write change); or leave the batched ETA (wrong). Decide.
3. **Post-dispatch cancels:** the probe covers pre-dispatch (`ready`). If the batch is already
   `out_for_delivery`, the semantics differ (rider is en route; stage-3 return flow exists).
   Explicitly out of scope for the first fix unless product says otherwise.
4. **Failure semantics:** if dissolution fails, should the customer cancel still succeed (with a
   retry/alert) or fail atomically? The refund path already runs after the status update, so an
   atomic DB RPC is the clean answer.

### 2.9 Fix options

- **Option A (recommended, robust): one transactional RPC.**
  New additive RPC (e.g. `dissolve_batch(p_order_id, p_earning_survivor, p_solo_duration_seconds,
  p_solo_eta_minutes)`) that locks the batch and member rows, clears `batch_id`/`batch_index` on
  **all** members, rewrites the survivor's earning/ETA, deletes the `batches` row, and is
  idempotent. `cancelOrder` calls it when the cancelled order had a `batch_id`. No cross-request
  partial state, no FK ordering trap. Prefer folding the status update + dissolution into one RPC
  only if the refund flow permits it; otherwise call the dissolve RPC immediately after the
  guarded update and return a warning on failure.
- **Option B (smallest change): extract and fix the app helper.**
  Move `cleanupBatchSurvivors` to a shared module (`src/lib/batchCleanup.ts`), clear the cancelled
  order too, clear members before deleting the batch, recompute survivor earning, make it
  idempotent, and call it from `cancelOrder`. Not atomic across PostgREST calls; acceptable only
  if races are judged low-risk. This also fixes the latent admin path if it is ever wired.
- **Option C (band-aid):** special-case `dispatchOrder` to dissolve on a cancelled sibling.
  Leaves the rider pickup-code path and any other batch consumer broken until dispatch is
  attempted; not recommended alone.

Either way, the customer-cancel action is the single integration point; `CheckoutForm`'s
price-changed cancel inherits the fix automatically.

### 2.10 TDD plan (red first)

**Integration — `src/tests/integration/batch-cancel-dissolution.test.ts` (new; authoritative)**

Seed rider + A/B, join with deterministic delay-gate inputs. Reach the dissolution through the
exported helper/RPC (do not mock the DB).

| Test | Arrange | Assert |
|---|---|---|
| cancels stop 2, dissolves batch | joined A (stop 1) + B (stop 2); capture pre-join A earning/ETA | A and B `batch_id`/`batch_index` NULL; `batches` count 0; A earning = solo payout; A status still `ready` |
| survivor dispatchable | after dissolution, run the dispatch precondition/action | A reaches `out_for_delivery`; no `Batch sibling is not ready` |
| symmetric cancel (stop 1) | cancel A; survivor B was stop 2 | B `duration_seconds`/`eta_minutes` restored per §2.8 decision |
| idempotent | call dissolution twice | second call succeeds/no-op; counts unchanged |
| non-batched cancel | cancel a solo order | no batch side effects |
| FK ordering (catches BF-01b) | current code path | `batches` delete succeeds; no 23503 |

**Unit — `src/tests/unit/actions/orderCancelBatchCleanup.test.ts` (new; contract only)**

- batched order → `cancelOrder` calls the dissolve helper/RPC with the order id; returns success.
- unbatched order → no dissolve call.
- dissolve failure → chosen failure contract (§2.8.4).
- Note: mock-only is insufficient for order state; the integration file is the authority.

**E2E — `src/tests/e2e/batch-cancel-dissolution.spec.ts` (convert D9 probe)**

Full flow: combine via UI → customer cancel B → owner dispatch A succeeds → A `out_for_delivery`,
rider dashboard shows one stop, no `Dispatch failed`. Reuse the probe's seed/cleanup helpers; no
hardcoded fail.

### 2.11 Acceptance criteria

- D9 probe invariant turns green: survivor `batch_id` is NULL after a customer cancel.
- Survivor can be dispatched and the rider can pick it up.
- No `batches` row remains; no FK error anywhere.
- Admin cancel/delete of a batched order (if wired later) goes through the same fixed path.
- Existing combine / post-hoc merge suites stay green.

---

## 3. BF-02 — merge banner offered to an offline rider

### 3.1 Summary

Two ready orders are held by an online-then-offline rider. The lost-batch alert still shows the
merge banner; clicking it calls `join_batch_held_pair`, and the DB trigger
`trg_reject_offline_batch_assign` rejects the `batch_id` update. The owner sees a raw trigger
message containing the rider UUID. No batch is written (fail-safe), but the UI offers an action
that can never succeed while the rider stays offline.

### 3.2 Exact observed behavior

Probe `M2` (`src/tests/e2e/batch-failure-paths.spec.ts:648`):

- rider: `is_active=true`, `is_online=false`; A and B both `ready`, both assigned to the rider.
- Owner dashboard shows the merge banner (`Solo ₹A+₹B → Trip ₹X`, `Merge into 1 trip`).
- Click → toast: `Failed to merge: batch assignment rejected: rider <rider-uuid> is offline`.
- DB: both `batch_id` NULL, zero `batches` rows (asserted before the defect assertion).

### 3.3 Root cause — a deliberate two-sided conflict

- App side deliberately ignores online for this alert:
  - `src/app/actions/ownerActions.ts:981-984` selects only `id, name, is_active`.
  - `:988-993` filters `is_active !== false`, with the comment "online ignored per G1 (stops
    already held)".
- `combineHeldPair` (`:1135-1143`) selects `is_online` but only rejects `is_active === false`;
  there is no online guard.
- DB side is authoritative:
  - `supabase/migrations/20260919000010_reject_offline_batch_assign.sql:16-23` raises
    `batch assignment rejected: rider % is offline`; trigger at `:30-34` fires on
    `UPDATE OF batch_id`.
  - Static gate `scripts/check-static-gates.mjs:124-130` (HUNT-007) asserts the DB-layer offline
    rejection exists. Removing the trigger is a governed policy change, not a tweak.
- The conflict is encoded in a passing unit test: "should merge when the holding rider is offline
  but active" (`src/tests/unit/actions/ownerHeldPairActions.test.ts:333-350`) mocks the RPC, so it
  never sees the trigger.
- Reachable: a rider can go offline while holding orders — `setRiderOnline` has no active-order
  guard (`src/app/actions/riderActions.server.ts:960-984`), and dashboard logout also sets
  offline (`src/app/rider/dashboard/page.tsx:371`).

### 3.4 Open product decision (blocking)

**Should an offline rider's two already-held orders be mergeable?**

- **No (recommended):** treat the DB trigger as the product rule. Hide the banner for offline
  riders and add a friendly guard in `combineHeldPair`. Small, consistent, no migration.
- **Yes:** relax the trigger for the held-pair case only (both orders already assigned to the
  same rider, `batch_id IS NULL`, so no new assignment happens). This is a deliberate HUNT-007
  change: update the gate, the trigger tests, and the unit test. Larger risk, needs sign-off.

### 3.5 Fix options

- **A (recommended): app-side consistency.**
  - `getLostBatchAlerts`: select `is_online` and require `is_online === true` in `riderLookup`.
  - `combineHeldPair`: early return `{ success: false, error: 'Rider is offline — merge when they
    are back online' }` before route/RPC work.
  - Update the existing unit test that asserts offline merges succeed.
- **B: DB carve-out** for already-held pairs; only if the product decision is "yes".
- **C: friendly error only** (keep banner). Not recommended — the banner still promises an action
  that fails.

If Option A: the banner appears on the next 15s poll once the rider returns online. If the rider
goes offline between render and click, the action-time guard still returns the friendly message.

### 3.6 TDD plan (red first)

**Unit — `src/tests/unit/actions/ownerLostBatchAlerts.test.ts` (new)**

- offline rider with two held ready orders → `data` contains no pair.
- online rider with the same rows → pair still returned (regression; existing behavior).
- inactive rider → no pair (existing behavior).

**Unit — `src/tests/unit/actions/ownerHeldPairActions.test.ts` (modify)**

- Replace `:333-350`: offline rider → `success:false`, friendly error, `mockRpc` **not** called.
- Keep the online-rider success test unchanged.

**Integration (optional but cheap) — DB invariant**

- Seed offline rider + two ready orders; assert the alert action returns none and `combineHeldPair`
  returns the friendly error with zero `batches` rows. The trigger stays untouched, so no migration
  test is needed.

**E2E — convert M2 probe into a regression**

- Offline rider → merge banner hidden (or, if product chooses to keep it, a friendly toast with no
  UUID). Assert no `batches` row. Existing `batch-posthoc-merge.spec.ts` covers the online path.

### 3.7 Acceptance criteria

- No owner-visible toast contains `batch assignment rejected` or a rider UUID.
- Offline rider is not offered a merge that cannot succeed.
- Online merge still works end to end.
- HUNT-007 gate still passes (if Option A) or is deliberately revised with tests (if Option B).

---

## 4. BF-03 — combine chip offered when the rider is already at cap

### 4.1 Summary

A rider holds a ready anchor A and an `out_for_delivery` order C (2 non-terminal orders). The
recommendation engine still offers "RECOMMEND: Batch onto" for an unassigned ready B. Clicking
runs the route/estimate work, then `join_batch` rejects because the rider is at the 2-active cap.
Fail-safe (no batch), but the owner is offered an impossible action and gets raw RPC text.

### 4.2 Exact observed behavior

Probe `C5` (`src/tests/e2e/batch-failure-paths.spec.ts:413`):

- rider holds A (`ready`) + C (`out_for_delivery`, seeded with `pickup_otp_verified_at`); B is
  `ready`, unassigned.
- Chip appears on B.
- Click → toast: `Failed to combine: join_batch: rider already at batch cap`.
- DB: all `batch_id` NULL, zero `batches` rows (asserted before the defect assertion).

### 4.3 Root cause

- `getBatchRecommendations` anchors only `preparing|ready` unbatched assigned orders
  (`src/app/actions/ownerActions.ts:602-608`) and requires exactly one anchor row per rider
  (`:637-651`). The set it groups **does not include `out_for_delivery` or already-batched active
  orders**, so a rider at cap via an OFD order still looks like a valid single-anchor rider.
- `join_batch` counts every non-terminal order (`supabase/migrations/20260923000000_batch_delay_gate.sql:69-75`)
  and raises `join_batch: rider already at batch cap`.
- The RPC error is returned verbatim: `ownerActions.ts:868-885` (`return { success:false, error:
  rpcError.message }`), surfaced with the `Failed to combine:` toast prefix
  (`src/components/owner/OwnerDashboardClient.tsx:325-351`).
- Reachable: a rider may hold two orders when the first is not yet OFD
  (`src/app/actions/riderActions.server.ts:403-428` allows the second accept; only an OFD first
  order unlocks the third), then the owner dispatches C. A is still a held unbatched ready anchor.

### 4.4 Fix options

- **A (recommended): make the anchor eligibility match the DB cap.**
  For the candidate anchor riders, fetch the count of **all non-terminal** orders (never N+1:
  one grouped query) and drop riders with count >= 2. This mirrors `join_batch` exactly. Keep the
  existing "exactly one unbatched anchor" rule.
- **B:** pre-check the cap inside `combineAndDispatch` before route/estimate work and return a
  human message. Still an impossible offer, but cheaper failure.
- **C:** map the raw error only. Band-aid; keep as a defense regardless of A/B.

### 4.5 TDD plan (red first)

**Unit — extend the existing `getBatchRecommendations` unit tests**

- anchor + OFD order for the same rider → no pair offered.
- anchor + another active (non-anchor) order → no pair.
- anchor only → pair still offered (regression).
- two unbatched anchors → no pair (existing behavior; guard against regression).

**E2E — convert C5 probe into a regression**

- Same seed; assert the chip is hidden. Then dispatch or cancel C and re-poll → chip appears
  (state can recover without a page reload, via the 15s poll).
- Keep the keyless K1 behavior untouched.

**Error mapping**

- Even with A, a race can still hit the cap. `combineAndDispatch` maps `batch cap` to
  "That rider already has 2 active orders — finish one first." and logs the raw RPC text.

### 4.6 Acceptance criteria

- No chip is offered when the anchor rider has 2+ non-terminal orders.
- If a cap race still occurs, the owner sees a human message, not `join_batch: ...`.
- Existing combine E2E remains green.

---

## 5. Cross-cutting: raw DB/RPC text in owner-facing errors

| Where | Observed raw text | Suggested human text |
|---|---|---|
| C1 combine | `join_batch: order B (<uuid>) not eligible (must be ready, unassigned, unbatched)` | "This order can no longer be batched — refresh and pick another." |
| C5 combine | `join_batch: rider already at batch cap` | "That rider already has 2 active orders — finish one first." |
| M2 merge | `batch assignment rejected: rider <uuid> is offline` | "The rider is offline. Merge when they are back online." |
| D9 dispatch | `Batch sibling is not ready — trip not dispatched` | Already human; the dead end is the bug, not the wording. |

Pattern: log the raw RPC/Postgres error server-side, return a stable human string from the Server
Action. Do not leak UUIDs to the owner UI. This is defense-in-depth; BF-02/BF-03 fixes should
prevent the errors, not just mask them.

---

## 6. Probe artifacts — keep, convert, delete

- `batch-failure-paths.spec.ts` is a **probe harness**, not a regression suite:
  - C5/M2 terminate in hardcoded `expect(true).toBe(false)`; a red status alone proves nothing.
  - It seeds with the service key and writes E2EBF rows (cleaned up).
  - Do not commit it as-is.
- Reusable helpers: `seedRider`, `seedOrder`, `ordersById`, `cleanup`, `sweep`, `ownerPage`,
  `chipOn`, `mergeBannerOn`, `waitForToast`, `waitForBothBatched`.
- Convert only the three defect flows into real regressions:
  - `batch-cancel-dissolution.spec.ts` (BF-01) — highest value.
  - Offline-merge regression (BF-02) — banner hidden + no raw UUID.
  - Cap-chip regression (BF-03) — chip hidden.
- Keyless `K1`/`K2` passed; if committed, keep as-is minus the probe naming.
- M1 should become an integration/DB guard test if kept at all, not an E2E probe (it needs no
  browser). See §7.
- Every regression must clean up in `finally` and assert zero leftover tagged rows.

---

## 7. Ruled out — M1 / H2 is not a defect

Claim was: `getLostBatchAlerts` offers a merge although the rider holds a third active order, and
`join_batch_held_pair` then fails its exactly-2 assertion.

Disproved:

- `trg_enforce_rider_active_cap` (`supabase/migrations/20260916000000_rider_active_cap.sql:20-53`)
  is `BEFORE INSERT OR UPDATE`, counts other non-terminal orders, and raises at 2. No write path in
  the app can leave a rider with 3 non-terminal orders.
- Repo-wide search found no `session_replication_role`, no `DISABLE TRIGGER`, and no later
  drop/replace of the trigger.
- `join_batch_held_pair` exactly-2 assertion
  (`20260923000000_batch_delay_gate.sql:177-182`) is defense-in-depth for an unreachable state.
- The rewritten M1 probe passes by asserting the DB rejects the third active order.

Consequence: **do not write a fix test for H2.** Do not chase `found 3` in logs unless the trigger
has been removed. The probe plan's row at line 76 is stale and must not be used as a work item.
If a guard test is wanted, move the M1 assertion into `src/tests/integration/` as a DB-invariant
test (service client, expect insert rejection), not Playwright.

---

## 8. Full probe matrix (for reference)

| ID | Path | Verdict | Observed |
|---|---|---|---|
| C1 | B claimed after chip | SAFE | `not eligible` toast; no batch |
| C2 | A cancelled after chip | SAFE | `Order A must be preparing or ready`; no batch |
| C3 | B coords null | SAFE | `Missing stop coordinates`; no batch |
| C4 | stops moved off-path | SAFE | `stop-2 would miss its promise`; no batch |
| C5 | rider at cap (A + OFD C) | **DEFECT BF-03** | chip offered; click → `join_batch: rider already at batch cap` |
| C6 | double-click | SAFE | exactly one batch |
| C7 | stop 1 still preparing | SAFE | `Batch sibling is not ready`; no partial trip |
| C8 | B reassigned | SAFE | chip disappears |
| D9 | customer cancels stop 2 | **DEFECT BF-01** | survivor stays batched; dispatch blocked; batch row remains |
| M1 | third active order | SAFE — unreachable | DB trigger rejects the third active order |
| M2 | offline rider merge | **DEFECT BF-02** | banner offered; click → raw offline trigger error |
| K1 | keyless combine | SAFE | `Route unavailable — combine blocked`; no batch |
| K2 | keyless merge | SAFE | `Route unavailable — merge blocked`; no batch |

---

## 9. Open decisions (need an answer before implementation)

1. **Offline merges (BF-02):** should an offline rider's already-held pair be mergeable?
   Recommended: no — hide/friendly-reject in the app; keep the DB trigger.
2. **Survivor compensation (BF-01):** confirm solo payout recomputation, and choose the
   stop-2-survivor ETA policy (recompute vs store pre-join values).
3. **Failure semantics (BF-01):** cancel succeeds with a cleanup warning, or the whole operation
   is transactional via an RPC?
4. **Post-dispatch customer cancel (BF-01):** in scope now or separate? The probe covers
   pre-dispatch only.
5. **Raw error mapping (all):** approve the human strings in §5 (or provide preferred copy).

---

## 10. File / line index

| Concern | Location |
|---|---|
| Customer cancel | `src/app/actions/orderActions.ts:1124` (payload `:1234-1244`, batch read `:1134`, return record `:1320-1326`) |
| Checkout price-changed cancel | `src/components/CheckoutForm.tsx:725` |
| Track page cancel UI | `src/app/track/order/[id]/page.tsx:199-215` |
| Dispatch sibling guard | `src/app/actions/ownerActions.ts:246-255` |
| Combine RPC + raw error | `src/app/actions/ownerActions.ts:868-885` |
| Stop-2 ETA rewrite | `ownerActions.ts:887-905`, `:1260-1278` |
| Recommendation anchors | `ownerActions.ts:602-608`, grouping `:637-651` |
| Lost-batch alert filter | `ownerActions.ts:981-984`, `:988-993` |
| combineHeldPair rider check | `ownerActions.ts:1135-1143` |
| Admin cleanup helper (broken) | `src/app/actions/adminActions.ts:61-102`, calls `:259-265`, `:433-439` |
| FK RESTRICT | `supabase/migrations/20260917010000_wave_g_db_integrity.sql:14-18` |
| join_batch cap | `supabase/migrations/20260923000000_batch_delay_gate.sql:69-75` |
| join_batch_held_pair exactly-2 | same file `:177-182` |
| Offline trigger | `supabase/migrations/20260919000010_reject_offline_batch_assign.sql:16-34` |
| Rider active cap trigger | `supabase/migrations/20260916000000_rider_active_cap.sql:20-53` |
| Pickup-code stop count | `supabase/migrations/20261106000000_rider_entered_pickup_otp.sql:84-100` |
| Cron exclusion | `src/app/api/cron/complete-stuck-orders/route.ts:9-15` |
| HUNT-007 gate | `scripts/check-static-gates.mjs:124-130` |
| Offline-merge unit test (to change) | `src/tests/unit/actions/ownerHeldPairActions.test.ts:333-350` |
| Rider online toggle | `src/app/actions/riderActions.server.ts:960-984` |
| Second-order accept rule | `src/app/actions/riderActions.server.ts:403-428` |
| Probe specs | `src/tests/e2e/batch-failure-paths.spec.ts`, `batch-failure-paths-keyless.spec.ts` |
