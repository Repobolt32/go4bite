# Sad-Path Findings — License + Credit System (Phase 1 Report)

**Date:** 2026-09-28
**Branch:** `fix/known-bugs-round-2` (base `af7ec08`)
**Method:** live probes against the real central license DB (`xflxiilggdxwikndxnwq.supabase.co`,
same instance as the clone DB) + `createOrder`/`login` server actions executed in-process
with the app's Supabase client mocked, license layer real and uncached (`resetLicenseCache()`).
**Safety:** all state flips on `test-drill-resto` only; real row (`go4bite`) untouched;
C2 is a zero-row / no-op probe. Test row restored (§7).

---

## 1. Probe results — expected vs actual

| ID | Probe | Expected (plan) | **Actual** | Severity | Phase 2 fix |
|----|-------|-----------------|------------|----------|-------------|
| C2 | Anon key **write** license table | unknown — MUST test; 401/403 = safe | **HTTP 401 `42501 permission denied for table restaurants`** (both 0-row filter and no-op write on test row; hint says UPDATE grant missing) → **SAFE** | none (pass) | none |
| C1 | Anon key `SELECT` dump | acceptable per decision; already reproduced | **HTTP 200, 2 rows** — `restaurant_id, active, plan_expiry, plan_id, included_orders, overage_rate, price_locked` exposed | low (accepted) | none (documented) |
| B1 | Renewal lag after payment | blocked up to 6 h (cache TTL) | **CONFIRMED**: after `active` flips back to `true`, `createOrder` still returns *"temporarily unavailable"*; manual `resetLicenseCache()` → order succeeds. Root cause `license.ts:87-92` caches `locked`. | **HIGH** | `getLicenseState()`: never serve `locked` from cache |
| B2 | Owner login during grace | refuses login (bug) | **CONFIRMED**: `login(<correct password>)` → `{success:false, "Plan expired — inside grace period. Contact support to renew."}` while customers can still order. `authActions.ts:59` blocks both `locked` **and** `grace`. | **HIGH** | allow `grace`, block only `locked` |
| A1 | License host unreachable | fail-open, log only, **no alert** | **CONFIRMED**: order **succeeds**; `logger.error("[license] Failed to reach central license service — failing open")` fires; no alert path exists (grep: no alert/webhook code). | **MEDIUM** | alert on transition into `fail_open` |
| B3 | `RESTO_ID` with no central row | `locked` blackout, no alert | **CONFIRMED**: order refused *"temporarily unavailable"*; **zero log lines** (silent). `evaluateState(null)` → `locked` without logging. | **HIGH** | alert on transition into `locked`; provisioning check script |

### Raw evidence (condensed)

```
C2a PATCH /rest/v1/restaurants?restaurant_id=eq.no-such-row   → 401 {"code":"42501",...}
C2b PATCH test row {active:true} (no-op)                      → 401 same
      (test row unchanged before/after: active=true, plan_expiry=2026-09-29, starter)
C1  GET   /rest/v1/restaurants?select=...                     → 200, rows=2
B1  createOrder while active=false        → {"success":false,"error":"Online ordering is temporarily unavailable..."}
    createOrder right after active=true   → {"success":false, same error}          ← BUG (cached locked)
    createOrder after resetLicenseCache() → {"success":true,"data":{"id":"order-1"}}
B2  login(correct password) during grace  → {"success":false,"error":"Plan expired — inside grace period..."}
A1  createOrder with NEXT_PUBLIC_LICENSE_URL=dead host → {"success":true,...}; logger.error: "Failed to reach central license service — failing open"
B3  createOrder with NEXT_PUBLIC_RESTO_ID=no-such-resto-id → {"success":false,"error":"...temporarily unavailable..."}; logger.error calls: (none)
```

**Probe method note:** C1/C2 were raw REST calls with the public anon key
(`.superpowers/sdd/sad-path-tests/probe-c2-c1.mjs`). B1/B2/A1/B3 were one temporary
integration spec (`src/tests/integration/license/probe-campaign.tmp.test.ts`, deleted
after this report — bugs must not be frozen into tests). A1's dead-host env override
inside the probe process only; `.env` untouched.

---

## 2. Additional findings (code inspection, confirmed while probing)

| ID | Finding | Evidence | Severity | Linked fix |
|----|---------|----------|----------|------------|
| S13 | Expiry moment parsed as **server-local** (UTC on Vercel): `new Date("YYYY-MM-DDT23:59:59")`, while `plans.ts:64` uses `+05:30` | `license.ts:35` vs `plans.ts:64` | MEDIUM (locks ~5.5 h late/early depending on server TZ) | parse `T23:59:59+05:30` |
| S6 | `plan_expiry = NULL` → `new Date("nullT23:59:59")` → NaN → **`fail_open`** (free forever, silent) | `license.ts:35-36`; default per handoff §2 to assert + flag | MEDIUM | report as loophole + provisioning check requires non-null expiry |
| S7 | Garbage expiry string → `fail_open` (same path) | `license.ts:36` | LOW | covered by S6 assertion |
| S16 | **No migration in `supabase/migrations/` creates `plan_id`, `included_orders`, `overage_rate`, `price_locked`** — only `restaurant_id/active/plan_expiry` (`20260918000000_license_table.sql`). Columns exist only on the live central DB (probe row shows them). New clones will run as legacy/unlimited. | migration file + live probe row | MEDIUM (incident class 2026-09-28) | new migration (clone-side, idempotent) + `check-clone-license.mjs` |
| — | No alerting path exists anywhere for license state transitions (only `logger`); `resetLicenseCache()` is test-only (no production invalidation) | grep `alert\|webhook` → none; grep `resetLicenseCache` → only `license.ts` + tests | (see A1/B3) | `alertLicenseEvent()` in `license.ts` |

---

## 3. Decisions applied (handoff §1/§2 — no re-asking)

1. Cancelled/refunded orders **count** toward quota (only `deleted_at IS NULL` filtered).
2. Owner **can** log in during grace — fix `authActions.ts:59` to block only `locked`.
3. `price_locked` becomes real (statement honors stored locked price when available;
   if the central column is missing the code-side best effort is to fall back + list
   the required column as an owner action item).
4. Overage collection = display-only; "no collection mechanism" recorded as a known gap.
5. Phases 1→4 in this run.
6. S5/B3: stay `locked` **+ add alerting** (no fail-open).
7. S6: assert today's behavior (`fail_open`), flag loophole.
8. S9/C1: anon SELECT acceptable (C2 shows no write).
9. S11/S15: row's `included_orders` wins over `plan_id` defaults.
10. S13: fix the TZ inconsistency.
11. S14: document `LICENSE_FAIL_MODE=closed` footgun only.

---

## 4. Phase 2 fix list (only probe-confirmed)

1. **Grace login** — `src/app/actions/authActions.ts:59`: refuse only `locked`.
2. **Renewal lag** — `src/lib/license.ts getLicenseState()`: do not serve cached `locked`;
   re-fetch fresh (locked is a money-event state, not a friendly one).
3. **IST expiry parse** — `src/lib/license.ts:35`: `T23:59:59+05:30` (+ regression test).
4. **Alerting** — every transition into `locked` or `fail_open` logs a structured alert line
   (`logger.error("[license][ALERT] ...")`) via a shared `alertLicenseEvent()` helper
   (no external service configured yet — the seam exists for a webhook later).
5. **RLS** — none (C2 = 401).

---

## 5. Known gaps / owner action items (not code-fixable here)

- **Overage collection:** display-only; nobody chases unpaid overage (decision #4).
- **Central DB plan columns:** live DB has them; repo has no migration. Owner must ensure
  every clone's central row is provisioned (Phase 4 script checks this).
- **`LICENSE_FAIL_MODE=closed`:** deliberate footgun — a network blip blocks all orders
  (S14). Documented in DEPLOY-CHECKLIST.
- **`plan_expiry=NULL` free-forever loophole:** provisioning check must require non-null.

---

## 6. Files (this phase)

- `docs/sad-path-findings.md` (this report) — committed
- `.superpowers/sdd/sad-path-tests/probe-c2-c1.mjs` — raw C1/C2 probe script (workspace, not committed)
- `src/tests/integration/license/probe-campaign.tmp.test.ts` — temporary B1/B2/A1/B3 probe (deleted, not committed)

## 7. Test-row restore

Verified after probes: `test-drill-resto` = `active=true`, `plan_expiry=2026-09-29`,
`plan_id=starter`, `included_orders=1`, `overage_rate=2.5`, `price_locked=false`
(read back with service role after C2; probes' `afterAll` re-seeded active+tomorrow).
