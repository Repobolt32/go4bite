# BUG-064 Follow-up — Problems Found (fix next session)

Status: OPEN. Findings only, no fixes applied. Source: adversarial code read (not executed against prod).
Scope: weaknesses in the BUG-064 rider-location staleness fix.

---

## P1 — Badge falls back to the customer's own clock
The freshness anchor is a one-shot offset computed from `serverNow`.
- `OrderTracker.tsx:88-94` — `clockOffset = serverNow - Date.now()`, computed only when `serverNow` changes.
- `page.tsx:80-85` — the 10s poll calls `getOrderById` only; it never refreshes `serverNow`. `serverNow` is set once at page load (`page.tsx:35,39`).
- If `serverNow` is null (fetch failure / `Promise.all` reject / race), `clockOffset` stays `0`, so `getServerTime()` === client `Date.now()`.

Effect: a customer whose device clock is behind never shows the badge (dead writer masked again — the original bug); a clock ahead shows false positives. Offset also never re-corrects during a 20–40 min delivery.

> Correction (verified 2026-10-12, second read): the `serverNow === null → offset 0` path is **unreachable in production** — `page.tsx:37-41` sets order + serverNow together inside `if (result.success)`, and OrderTracker renders only after that. What remains real in P1: the offset is frozen at page load (latency bias, P8) and never re-corrected under clock drift during a long session.

## P2 — The "writer is alive" signal can silently fail
The badge assumes history rows keep flowing, but both writers treat the history insert as non-fatal.
- `api/rider/location/route.ts:68-85` — updates `riders.current_location` first; history insert failure only logs `warn`.
- `riderActions.server.ts:609-620` — same pattern; history failure only logs.

Effect: the marker (reads `riders.current_location`) stays live while the badge (reads newest `rider_locations.created_at`) declares the writer dead → false "Location updated N min ago".

## P3 — Two data sources read non-atomically
Marker position and timestamp come from separate tables read sequentially.
- `trackActions.ts:113-124` — `riders.current_location` read, then `rider_locations.created_at` read.

Effect: a live rider mid-update can render fresh coordinates next to an old timestamp → transient false stale.

## P4 — A malformed timestamp silently disables the badge
- `OrderTracker.tsx:232,249` — `setFixTs(new Date(res.locationTs).getTime())` yields `NaN` on any unexpected value.
- `OrderTracker.tsx:468-469` — `fixTs !== null` passes for `NaN` (NaN ≠ null), but `getServerTime() - NaN > 60000` is false.

Effect: any `locationTs` format drift turns staleness detection off with no error.

## P5 — Unauthenticated read amplification
- `trackActions.ts:100-131` — `getRiderLocationForOrder` is a public server action gated only by the order UUID; no rate limit.
- Now issues 3 sequential DB round-trips per poll (orders → riders → rider_locations) on a 10s cadence per viewer.

Effect: anyone holding one valid order UUID can open many tabs for unbounded DB load. The new index lowers per-query cost, not request count.

## P6 — Writer-liveness is not honesty
A rider with a stolen token or buggy client can keep sending periodic (even bogus) updates, holding the badge hidden indefinitely.

Effect: badge hidden means only "the writer is alive," not "the location is true." The UI implies "fresh."

## P7 — Timestamp inference leak
The reader returns the exact server write-time of the rider's newest fix to anyone with the order UUID (already reveals live coordinates). Low severity.

## P8 — Offset latency bias
- `page.tsx:33-39` — `clockOffset` is computed inside `Promise.all` resolve, folding one-way network latency into a constant bias. Subset of P1.

---

## Not problems (verified sound — do not "fix")
- `created_at` is a DB default `timezone('utc', now())` (`supabase/migrations/20260508000000_add_rider_system.sql:18`) and inserts omit it → freshness cannot be forged by client-supplied timestamp.
- RLS restricts `rider_locations` insert/read to `service_role` (`supabase/migrations/20260909000000_consolidated_rls_lockdown.sql:201-208`) → anon cannot inject fake history.
- Write paths rate-limited 12/min/rider (`route.ts:50`, `riderActions.server.ts:600`).

## Test gap (context for why this slipped through)
Existing tests (`trackActions-rider-location.test.ts`, `OrderTracker.*.test.tsx`) cover only the happy path: valid timestamp + working offset. None exercise missing offset, failed history insert, or malformed `locationTs`. **No test anywhere asserts the badge itself** (`data-testid="rider-fix-age"` / "Location updated" text) — the existing suite would stay green if the BUG-064 fix were reverted entirely. That is the mechanism-insensitivity that made "tests pass" meaningless.

---

# Fix plan + verification criteria (TDD-ready, written 2026-10-12)

## Root cause of the last failure
1. The badge was never asserted by any test (0% coverage on the thing being fixed).
2. Tests were mechanism-insensitive — green even with the fix reverted.
3. All failure paths (bad `locationTs`, failed history insert, serverNow gaps, writer death over time) untested.
4. No E2E anywhere exercises the tracker badge (smoke covers cart/COD/razor CSP only).

## Ideal behavior (target spec)
- **IB1 — One fix, one row.** A rider position update writes `riders.current_location` + `riders.location_updated_at` in a single UPDATE (both writers). The reader returns position + timestamp from that one row; the live tracker path never reads `rider_locations`. Kills P2/P3 by construction.
- **IB2 — Server-anchored, refreshed time.** Badge age = serverNow-anchored time − fixTs. Every order poll returns a fresh `serverNow`; offset is recomputed each poll. Client clock skew AND drift cannot change badge text. Kills P1/P8.
- **IB3 — Invalid timestamp is never silent NaN.** `locationTs` parsed then guarded (`Number.isFinite`). Invalid value → retain the last valid fixTs (badge text unchanged); if no valid ts has ever arrived → badge hidden while the marker still renders. Kills P4.
- **IB4 — No false staleness ever.** The UI can never render "Location updated N min ago" for a pair of position+time that were not written together. Failed writes change nothing visible. Kills P2 residue.
- **IB5 — Bounded reads, one poll chain.** Reader rate-limited **20/min per order UUID** (single tab = 6/min at 10s cadence, unaffected). The track page runs ONE request chain: the 10s poll fetches order + serverNow + rider location together. Kills P5 amplification.
- **IB6 — Accepted risks, documented.** P6 (writer-liveness ≠ honesty; needs a stolen rider token) and P7 (write-time timestamp leak; coords already leak via the same endpoint) are accepted and recorded, not fixed.

## Rules (non-negotiable)
- **R1 — TDD order.** For each VC: write the test, watch it fail against current code, then implement. No fix code before its test exists and is RED.
- **R2 — Mutation check.** RED VCs (VC1, VC2, VC3, VC5, VC6) must FAIL against pre-fix code (stash the fix, re-run, confirm failure, restore). GUARD VCs (VC4, VC7) must PASS pre- and post-fix. A VC whose pre-fix result contradicts its label is mislabeled — fix the test, not the expectation.
- **R3 — Done per criterion = the exact observable below.** "Lint passes", "unit suite passes", "build succeeds" are not evidence for any VC.
- **R4 — Tiers.** VC1 → integration (embedded Postgres, `test:integration` config). VC3/VC5/VC7 → Vitest component/action tests. VC2/VC4/VC6 → Playwright, real browser, `page.clock` API for time control. Tier-3 gate (`npm run lint && npm run test && npm run build`) before commit.

## Verification criteria

### VC1 — Reader never returns a mixed position/time pair (RED · covers P2+P3)
Integration test, embedded Postgres. Seed: `riders` row with `current_location = v2`, `location_updated_at = t2` (atomic truth), plus a stale `rider_locations` row with `created_at = t1` (simulating the old failed-insert residue). Call `getRiderLocationForOrder`.
- **Assert:** returned `{ location, locationTs }` === `{ v2, t2 }` — both from the same riders row.
- **Red (current code):** reader takes position from `riders` and ts from newest `rider_locations` → returns `{ v2, t1 }` mixed pair → fails.
- **Passes when:** reader reads only the riders row (IB1).

### VC2 — Client clock drift cannot move the badge (RED · covers P1)
E2E, `page.clock.install()` on the track page. Rider posts one real fix at T0 (real writer path). Browser clock is run forward +5 min while server wall time advances only ~35 s (≤3 poll cycles).
- **Assert:** `rider-fix-age` is ABSENT (server truth 35 s < 60 s threshold), and marker still visible.
- **Red (current code):** frozen offset + fast browser clock → `getServerTime() − fixTs ≈ 5 min` → badge appears "Location updated 5 min ago" → fails.
- **Passes when:** serverNow refreshed each poll, offset recomputed (IB2).

### VC3 — Malformed locationTs keeps last known good age (RED · covers P4)
Component test, fake timers. Poll 1: valid `locationTs` = T−3 min → badge shows exactly `Location updated 3 min ago`. Poll 2: `locationTs = "not-a-date"` → **Assert:** badge still present with the SAME text `Location updated 3 min ago` (last valid fixTs retained; no NaN blank, no crash). Poll 3: valid ts again → badge keeps updating.
- **Red (current code):** poll 2 sets `fixTs = NaN` → badge silently removed → fails.
- Also assert: first-ever poll malformed with no prior valid fix → badge hidden, marker rendered (IB3 degraded state).

### VC4 — Writer death still surfaces the badge truthfully (GUARD · BUG-064 regression)
E2E. Rider posts one fix at T0, then stops (real writer goes silent). Advance clock to T0+61 s → **Assert:** badge appears with text `Location updated 1 min ago`. Advance to T0+5 min → **Assert:** `Location updated 5 min ago`. Before T0+60 s → **Assert:** badge absent.
- Must PASS against pre-fix code AND post-fix code. If this ever fails, everything else stops until it's green.

### VC5 — Reader is rate-limited, single tab unaffected (RED · covers P5)
Action test. 20 rapid `getRiderLocationForOrder` calls with one order UUID → **Assert:** call 21 within 60 s returns `{ success: false }` (rate-limited) and DB query spy total ≤ 60 (3 queries × 20). Separately: calls spaced ≥6 s apart (single-tab cadence) all succeed for 10+ minutes of simulated time.
- **Red (current code):** no limit → call 21 succeeds → fails.

### VC6 — One poll chain, bounded request count (RED · covers P5b)
E2E. Open the track page, record all tracking-related RPCs (order poll + rider location) via request interception for 35 s.
- **Assert:** ≤ 5 RPCs total (initial load + ≤3 polls at 10 s cadence + margin).
- **Red (current code):** two parallel 10 s chains (`getOrderById` + `getRiderLocationForOrder`) → ≥ 8 RPCs → fails.
- **Passes when:** poll merged (IB5).

### VC7 — serverNow refresh failure never falls back to client clock (GUARD · new-code conformance, covers P1)
Component test. Render with valid serverNow → offset set, badge correct. Re-render with `serverNow` undefined (simulating a failed refresh) → **Assert:** badge text unchanged (last offset retained).
- Pins the contract for the NEW refresh path so a failed refresh can never regress into raw client clock. Must be green post-fix; expect green pre-fix too (offset is already retained in state) — that's why it's a GUARD.

## Accepted Risks (IB6 — Verified and Recorded)
- **P6 — Writer-liveness is not honesty:** A rider with a compromised token or buggy client could emit repeated updates, keeping the badge hidden even if coordinates are inaccurate. Mitigated by short rider JWT lifespan (7d) + active rider verification on update. True location honesty requires physical GPS verification / telematics beyond template scope; accepted risk.
- **P7 — Timestamp inference leak:** The exact server write-time of the rider's newest fix is returned alongside the rider's coordinates to any bearer holding the order UUID. The order UUID already authorizes viewing live GPS coordinates; returning the write-time provides minimal incremental information and is essential for freshness detection; accepted risk.

## Verification Results Summary (TDD Run: 2026-10-12)
| Criterion | Type | Pre-fix Observable | Post-fix Observable | Status |
|-----------|------|--------------------|---------------------|--------|
| **VC1** | RED | FAILED: `locationTs` returned `t1` (from `rider_locations`) instead of `t2` (from `riders`) | PASSED: `{ location, locationTs }` returned atomically from `riders` row (`src/tests/integration/vc1-reader-atomic.test.ts`) | ✅ GREEN |
| **VC2** | RED | FAILED: Fast-forwarding browser clock +5 min surfaced `rider-fix-age` ("Location updated 5 min ago") | PASSED: `rider-fix-age` stays hidden; fresh `serverNow` on poll re-anchors clock skew (`tests/tracker-staleness-vc.spec.ts`) | ✅ GREEN |
| **VC3** | RED | FAILED: `locationTs = "not-a-date"` set `fixTs = NaN`, silently clearing the badge | PASSED: Last known good `fixTs` retained; text unchanged; initial malformed hides badge without crash (`src/tests/unit/components/OrderTracker.vc3-malformed-ts.test.tsx`) | ✅ GREEN |
| **VC4** | GUARD | PASSED: Badge absent <60s, appears "Location updated 1 min ago" at 65s, "Location updated 5 min ago" at 5m | PASSED: Verified truthful surfacing on writer death (`tests/tracker-staleness-vc.spec.ts`) | ✅ GREEN |
| **VC5** | RED | FAILED: Call 21 succeeded (no rate limiting on reader action) | PASSED: Call 21 returns `{ success: false }`; cadence >= 6s succeeds for 10+ min (`src/tests/unit/actions/trackActions.vc5-rate-limit.test.ts`) | ✅ GREEN |
| **VC6** | RED | FAILED: Two parallel poll chains generated 12 RPCs in 35s (> 5 RPC threshold) | PASSED: Single unified poll chain (`getOrderTrackingData`) generated <= 5 RPCs in 35s (`tests/tracker-staleness-vc.spec.ts`) | ✅ GREEN |
| **VC7** | GUARD | PASSED: Re-render with undefined `serverNow` retains last computed offset | PASSED: Clock offset and badge age retained on serverNow refresh failure (`src/tests/unit/components/OrderTracker.vc7-serverNow-guard.test.tsx`) | ✅ GREEN |

Status: CLOSED (All 7 VCs verified; IB1-IB6 complete).
