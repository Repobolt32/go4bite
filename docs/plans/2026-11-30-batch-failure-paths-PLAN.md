# Order Batching — Failure-Path Playwright Probe Plan

## Context

Batching (`combineAndDispatch` → `join_batch`; `combineHeldPair` → `join_batch_held_pair`)
has pure-logic unit tests and two happy-path E2E specs, but its **failure and edge paths
have never been driven in a real browser + real DB + real Maps route**. The goal is to
enumerate those paths first, then execute them with Playwright and record what actually
happens before cloning/onboarding a restaurant.

Scope: verification only. **No product code changes.** Defects are reported with
reproduction and `file:line`; fixing needs separate approval.

## What already exists (do not duplicate)

- Happy combine + dispatch + rider grouped card: `src/tests/e2e/batch-combine-dispatch.spec.ts`.
- Happy post-hoc merge, pricing, delivery, settlement, direct-RPC delay rejection:
  `src/tests/e2e/batch-posthoc-merge.spec.ts`.
- Offline rider dispatch block (batch): `src/tests/e2e/search-offline-fixes.spec.ts`.
- SQL guard/cap/concurrency and delay-gate units: 9 batch unit files / 82 tests, all pass.
- Rider offer-cap edges (`getOffersForRider`, `acceptOrder` pair gate): covered by existing
  offer specs/units; not UI-triggerable without contriving a race, skipped here.

## Environment & safety

- Target: a Supabase project explicitly approved for test writes. Never run the probes
  against a live restaurant database. Use a supplied throwaway project via env overrides,
  or the configured `.env` project only after its owner confirms it is disposable.
- Each probe creates its **own tagged rows** (`E2EBF...`) and cleans up in `finally`
  (order_items → orders → batches → rider_settlements → riders). Only seeded rows are
  mutated; nothing existing is updated or deleted. Per-file `beforeAll` sweeps stale
  `E2EBF%` leftovers (same hygiene pattern as the existing batch specs).
- Preflight: stop stale dev servers on 3000/3001/3002 if present, so Playwright starts
  them with the E2E env gates (`reuseExistingServer: true` would otherwise reuse a server
  missing `E2E_MODE`/`E2E_ALLOWED`). Confirm Maps key present for port 3000.
- Keyless route-failure server is already configured on port 3001
  (`GOOGLE_MAPS_API_KEY: ''`, `NEXT_DIST_DIR: '.next-keyless'`); cookie domain
  `localhost` carries across ports.

## Probe files (only repo change)

1. `src/tests/e2e/batch-failure-paths.spec.ts` — normal server (real Maps key), 11 tests.
2. `src/tests/e2e/batch-failure-paths-keyless.spec.ts` — `test.use({ baseURL:
   'http://localhost:3001' })`, 2 tests.

Reuse, don't rebuild:
- Seeding + `ownerPage()` + toast handling: `batch-combine-dispatch.spec.ts`
  (`createClient` with service key, `mintAdminToken`, `/admin/orders?q=<TAG>`, selectors
  `.glass-card`, `text=RECOMMEND: Batch onto`, `button:has-text("Combine with")`,
  `div[role="status"]` toasts).
- Merge banner + `Merge into 1 trip` + grouped/`Solo ₹A+₹B → Trip ₹X` selectors:
  `batch-posthoc-merge.spec.ts`.
- `mintAdminToken`: `src/tests/e2e/authTokens.ts`.
- Customer session + tracker cancel flow: `setCustomerSession` from
  `src/tests/e2e/e2eSession.ts`, pattern at `acceptance-payout.spec.ts:288-291`.
- Dispatch inline error selector/text: `Dispatch failed: ...` on the card.

Do **not** use `test.describe.serial` — a failing defect probe would skip all later
paths. Run with `--workers=1`.

## Test matrix

Normal server (port 3000):

| ID | Path / trigger | Expected correct behavior | Suspected actual |
|----|----------------|---------------------------|------------------|
| C1 | Chip shown, then B claimed by another rider in DB, click Combine | No batch; error surfaced (`join_batch: order B ... not eligible (must be ready, unassigned, unbatched)`) | Safety OK, raw RPC text |
| C2 | Chip shown, then A cancelled in DB, click Combine | `Order A must be preparing or ready`; no batch | pass |
| C3 | Chip shown, then B lat/lng set NULL, click Combine | `Missing stop coordinates`; no batch | pass |
| C4 | Chip shown, then move A/B off-path (A ~0.06° lat N, B ~0.10° lng W of resto; A still nearer → stop 1), click | `Combine blocked: stop-2 would miss its promise`; no batch (proves server recompute, not cached chip) | pass |
| C5 | Rider holds ready anchor A **and** an `out_for_delivery` order C; unassigned ready B | No chip should be offered (rider already has 2 active orders) | **DEFECT**: chip appears; click → `join_batch: rider already at batch cap` |
| C6 | Double-click Combine | Exactly one `batches` row; both orders same `batch_id`; second call rejected/ignored | pass |
| C7 | Legit combine with A `preparing` (prep_deadline now+2 min) + B ready; dispatch B | `Batch sibling is not ready — trip not dispatched`; both statuses unchanged | pass |
| C8 | Chip shown, then B assigned to another rider; wait next poll | Chip disappears (≤ ~25s) | pass |
| D9 | Combine real pair, customer cancels stop 2 via `/track/order/<B>` | Survivor must be unbatched (`batch_id` NULL) and dispatchable | **DEFECT**: cancel succeeds; A stays batched; dispatch A → `Batch sibling is not ready — trip not dispatched`; batch row remains |
| M1 | Rider holds ready A+B **plus** third active OFD order C | No merge alert (exactly-2 rule) | **DEFECT**: alert appears; click → `join_batch_held_pair: rider must hold exactly 2 active orders (found 3)` |
| M2 | Rider active but `is_online=false`, holds ready A+B | No alert, or friendly offline rejection | **DEFECT**: alert appears; click → raw trigger `batch assignment rejected: rider ... is offline` |

Keyless server (port 3001):

| ID | Path | Expected |
|----|------|----------|
| K1 | Chip appears (estimates only), click Combine | `Route unavailable — combine blocked. Never batch on a guess.`; no batch |
| K2 | Merge banner appears (estimates only), click Merge | `Route unavailable — merge blocked. Never batch on a guess.`; no batch |

Each test: seed tagged rider(s)+orders → open admin page → wait chip/banner → mutate DB
for the race/edge → click → capture dialog/toast/inline text + DB state → assert the
**correct** invariant (so defect probes fail with an explicit message) → cleanup in
`finally`. Defect probes named `DEFECT? ...` and record both observed and expected.

## Defect hypotheses (from read-only audit; probes verify)

- **H1 cap mismatch** — `getBatchRecommendations` anchors ignore the rider's non-anchor
  active orders (`src/app/actions/ownerActions.ts:637-651`); the SQL cap counts all
  non-final orders (`supabase/migrations/20260923000000_batch_delay_gate.sql:70-75`).
- **H2 merge exact-2 mismatch** — alerts build pairs only from held `preparing|ready`
  orders (`ownerActions.ts:961-1030`); SQL requires the rider's active count to be exactly
  2 (`20260923000000_batch_delay_gate.sql:177-182`).
- **H3 offline merge** — alerts include offline riders (`ownerActions.ts:988-993`);
  `combineHeldPair` never checks online (`ownerActions.ts:1141`); DB trigger rejects the
  update (`supabase/migrations/20260919000010_reject_offline_batch_assign.sql`).
- **H4 customer cancel leaves sibling batched** — `cancelOrder` has no batch cleanup
  (`src/app/actions/orderActions.ts:1130-1310`); survivor remains `batch_id`-set and
  `dispatchOrder` refuses (`ownerActions.ts:253-255`).
- H5 (out of Playwright scope, report only): admin `cleanupBatchSurvivors` deletes the
  `batches` row while the cancelled order still references it; FK is `ON DELETE RESTRICT`
  (`20260917010000_wave_g_db_integrity.sql:14-18`). No admin UI caller exists.

## Execution

1. Preflight: resolve the approved test target; stop stale servers; verify Maps key.
2. Baseline (env proof): `npx playwright test batch-combine-dispatch.spec.ts
   --project=e2e-src --no-deps --workers=1`. If this fails, stop — environment is broken,
   not batching.
3. Probes: `npx playwright test batch-failure-paths.spec.ts
   batch-failure-paths-keyless.spec.ts --project=e2e-src --no-deps --workers=1`.
4. Ambiguous evidence: rerun one path with `--grep`, inspect trace/screenshot in
   `test-results/`.
5. `npm run lint` after the specs exist (TS strict, no `any`).

## Report

- Matrix of ID / expected / actual / verdict (SAFE or DEFECT), with the exact UI error
  text and DB state (`batch_id`, `batch_index`, `order_status`, `batches` row count,
  `rider_earning`) for every path.
- Per defect: symptom, minimal reproduction, root cause `file:line`, and suggested
  direction (not applied).
- UX notes where a raw Postgres/RPC message reaches the owner/rider even though the safety
  invariant holds (C1, C5, M1, M2).
- Evidence paths for screenshots/traces. Fixes and turning probes into permanent
  regression specs are a separate follow-up decision.

## Out of scope

- Fixing defects; admin-cancel FK path (no UI caller); lock-order/deadlock risk; logic
  already covered by unit/integration tests; happy delivery/settlement flows; rider
  offer-cap paths (already covered).
