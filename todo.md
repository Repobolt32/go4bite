# TODO

Last updated: 2026-11-14. Items 1–3 were found by the independent review of the 2026-11-13 rider-dashboard work (shipped in `b425406`, `d1b8417`, `b7c43b5`, `a517822`). **TDD implementation plan ready:** `docs/superpowers/plans/2026-11-14-rider-dashboard-review-fixes.md` (git-ignored). Item 4 is approval-gated and out of that plan's scope.

---

## 1. Week earnings on Terminal can disagree with the Earnings tab (MEDIUM — product bug)

**Files:**
- `src/app/actions/riderActions.server.ts` — `computeRiderStats` (week query ~:899-904, sums ~:912-921)
- Reference: `src/lib/riderPayout.ts:52-53` (payout fallback), `src/app/actions/riderActions.server.ts:1491` (deleted_at filter used by Earnings history), `src/app/actions/adminActions.ts:417` (admins soft-delete delivered orders)

**Current behavior:**
1. Week/today sums use `o.rider_earning || 0`. A delivered row with `rider_earning = NULL` is undercounted. The Earnings tab's `computeSettlementBreakdown` falls back to `calculateRiderPayout(distance_km, config)` for NULL earnings → Terminal shows less than the Earnings tab.
2. The week query omits `.is('deleted_at', null)` (Earnings history has it at `:1491`). Soft-deleted delivered orders are counted on Terminal but not in Earnings. Today's stats inherit both bugs because they are derived from the same week rows.

**Expected:** Terminal week/today stats match the Earnings tab's delivered-earnings definition: exclude soft-deleted rows; count NULL-earning rows via `calculateRiderPayout` with `getRiderPayoutConfig()` (fetch the config only when a NULL-earning row exists — no extra poll read in the common case).

---

## 2. A resolved DB error (not a hang) wipes live UI state (MEDIUM — product bug)

**Files:**
- `src/app/actions/riderActions.server.ts:1004-1043` — only rejected (timed-out) sections become `undefined`
- `:934-948` `fetchActiveOrders` returns `[]` on error; `:78-88` `fetchPendingReturns` returns `[]` on error; `:878-932` `computeRiderStats` ignores read errors and returns zeros
- `src/app/rider/dashboard/page.tsx:236-241` — client applies any defined section

**Current behavior:** A transient PostgREST error resolves successfully with `[]`/zeros, so the client clears live order cards, pending returns, today/week earnings, and the penalty banner (`penaltyNotice` flips to `null`). Only hangs are omitted — the exact failure mode the timeout work was meant to prevent, one layer down.

**Expected:** A failed read is omitted (`undefined`) exactly like a timeout; only a successful read may produce `[]`/zeros/`null` ("server says none"). Implement by throwing inside the internal read functions (the dashboard's `Promise.allSettled` already maps rejection → `undefined`), with the exported wrappers keeping today's fallbacks (`getRiderStats` zeros, `getRiderActiveOrders`/`getRiderPendingReturns` empty).

---

## 3. Poll-guard test is vacuous (MEDIUM — test defect)

**File:** `src/app/rider/dashboard/page.test.tsx:768-792` (guard under test: `src/app/rider/dashboard/page.tsx:316-324`)

**Current behavior:** The test advances 10 s (poll starts and hangs) then only **5 s** more. The next interval tick is at t=20 s, so no tick fires during the asserted window — the "skip" assertion passes trivially and deleting the `pollInFlightRef` guard would not fail the test.

**Expected:** Advance 10 s → poll hangs; advance 10 s → t=20 s: the interval tick fires BEFORE the hung poll's 10 s client timeout (verified against vitest 4.1.11 fake timers) and is skipped; the timeout releases the guard; advance 10 s → polling resumes. Verify by mutation (remove the guard → test must fail).

---

## 4. Transient auth-DB errors feed the 3-strike logout (PRE-EXISTING — approval required, out of plan)

**Files:** `src/lib/auth.ts:135` (riders-read error → `{success:false}`), `src/app/actions/riderActions.server.ts:1000-1001` (→ `authExpired: true`), `src/app/rider/dashboard/page.tsx:226-234` (3 strikes → forced logout)

**Current behavior:** Three consecutive transient auth-DB errors log the rider out. Fixing `src/lib/auth.ts` requires explicit user approval per AGENTS.md; decide the approach first (error-kind vs catch at verify step). Do not start without approval.
