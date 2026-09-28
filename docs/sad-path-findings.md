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

---

# Phase 2–4 execution report

## 8. Phase 2 — fixes landed (commit `96766c7`)

Every fix shipped TDD: the new test was watched fail first, then pass.

| ID | Fix | Files | Covering tests |
|----|-----|-------|----------------|
| B1 | `getLicenseState()` never caches `locked`; a renewal is effective immediately without a cache reset | `src/lib/license.ts` | unit: locked-cache bypass, active-still-cached; integration S3 |
| B2 | Login refuses only `locked`; grace owners get in (customers can already order during grace) | `src/app/actions/authActions.ts` | unit: allows login during grace, still blocks when locked; integration S2; Playwright grace spec |
| S13 | Expiry parsed as IST end-of-day: new `parsePlanExpiryMs()` → `...T23:59:59+05:30`, matching `plans.ts` | `src/lib/license.ts` | unit IST parse; integration S13 ISO assert |
| A1/B3 | `alertLicenseTransition()` emits one structured `[license][ALERT] ...` line per transition into `locked`/`fail_open`; healthy state re-arms, relapse re-alerts. Seam for a webhook; no external service yet | `src/lib/license.ts` (called from `fetchLicenseRow`) | unit: alert on locked / fail_open, dedup, relapse, reset re-arms; integration S4, S5 |
| S12 | `LicensePlanInfo.priceINR` honors `row.locked_price_inr` when the central column exists, else code constants. **Central DB still lacks the column → owner action item (§5)** | `src/lib/license.ts`, `src/app/actions/usageActions.ts` | unit stored-price/fallback; integration S12 |
| S16 | Legacy clone (no plan columns) logs `[usage] ... running unlimited ... backfill` | `src/app/actions/usageActions.ts` | unit warn spy; integration S16 |

Note: §4 named the helper `alertLicenseEvent()`; the shipped export is
`alertLicenseTransition()` (same behavior).

## 9. Phase 3 — regression suites

**Integration** — `npm run test:license` (new script in `package.json`;
`vitest.integration.config.ts` excludes `**/*-helpers.ts` so fixtures aren't
collected as suites): **4 files / 31 tests green** — drill 3, usage-credit 5,
`license.happy-path.test.ts` H1–H6, `license.sad-path.test.ts` S1–S17, shared
fixtures in `license-helpers.ts`. All suites exercise the real license layer
against the real central DB, with state flips on `test-drill-resto` only.

**Playwright** — **3 specs / 4 tests green** against a dedicated dev server on
`:3002` seeded with `test-drill-resto` (`playwright.config.ts` third webServer,
`NEXT_DIST_DIR=.next-drill` — the real row is never touched):

- `src/tests/e2e/login-during-grace.spec.ts` — seeded grace expiry, real owner
  login reaches the dashboard.
- `src/tests/e2e/checkout-blocked-order.spec.ts` — `locked` renders `LicenseLock`
  ("temporarily unavailable / ordering service is paused") on `/` and `/checkout`.
  A live active→locked flip cannot be E2E'd: active is cached for 6 h, so the
  specs seed `locked` directly.
- `src/tests/e2e/admin-plan-page.spec.ts` — plan card (Starter, ₹999 / month,
  1 orders included), usage card, statement card (Plan — ₹999, × ₹2.50).

Command: `npx playwright test src/tests/e2e/login-during-grace.spec.ts
src/tests/e2e/checkout-blocked-order.spec.ts src/tests/e2e/admin-plan-page.spec.ts`

## 10. Phase 4 — clone provisioning check

`scripts/check-clone-license.mjs` (same shape as `verify-clone-names.mjs`;
loads `.env.local` then `.env`) **fails** (exit 1) when: the central row is
missing (B3), `active !== true`, `plan_expiry` is NULL/unparseable (S6/S7
free-forever loophole), or `plan_id` is missing (S16). It **warns** on a past
expiry and NULL `included_orders`, and prints the full row.

Verified both paths live:

- `node scripts/check-clone-license.mjs` on the real clone → exit 0
  (`active=true plan_expiry=2026-10-15 plan_id=starter included_orders=250`).
- `NEXT_PUBLIC_RESTO_ID=no-such-resto-id node scripts/check-clone-license.mjs`
  → exit 1 with the B3 message.

## 11. Final verification (2026-09-28, `fix/known-bugs-round-2`)

- [x] `npm run test` — 106 files, 1295 passed / 12 skipped
- [x] `npm run test:license` — 4 files / 31 passed
- [x] `npm run lint` — exit 0, 0 errors / 23 warnings (baseline)
      (`.next-drill/**` added to `globalIgnores`; without it the build output
      added ~12k problems)
- [x] `npm run build` — passes
- [x] Playwright license specs — 4 passed
- [x] `node scripts/check-clone-license.mjs` — exit 0 on the real clone
- [x] Drill row restored — `test-drill-resto`: active=true, expiry=2026-09-29,
      starter, 1, 2.5, price_locked=false
- [x] Real row untouched — `go4bite`: active=true, expiry=2026-10-15, starter,
      250, 2.5, price_locked=false

**Still open (owner action, not code-fixable here):** central DB needs a
stored-price column (`locked_price_inr`) for S12 to honor locked prices;
plan-columns backfill for clones without them (S16); overage collection remains
display-only; `LICENSE_FAIL_MODE=closed` remains a documented footgun (S14).

## 12. Final review fix pass (independent reviewer, `af7ec08..51ff808`)

No Critical findings. Of six Important findings, four were fixed here, one was
ruled out by a binding handoff decision, one was a doc correction:

1. **`fail_open` was cached 6 h** — recovery from an outage could leave a
   lapsed plan fail-open for hours. `getLicenseState` now caches `fail_open`
   for 60 s (RED→GREEN: `getLicenseState re-checks fail_open after 60s`).
   `locked` remains uncached on purpose: the handoff requires renewal to take
   effect on the next check and S3 asserts it; the cost is one central fetch
   per blocked order attempt (locked pages render no ordering UI).
2. **E2E cache race** — new `LICENSE_CACHE_TTL_MS` override (default 6 h);
   the `:3002` license E2E server sets it to 1 ms so specs cannot race a
   cached `active` (RED→GREEN: `getLicenseState honors a LICENSE_CACHE_TTL_MS
   override`).
3. **S10 was vacuous** — it compared `getMonthlyUsage` against a count
   injected into its own mock. It now asserts the production query shape:
   `deleted_at IS NULL` only, no `order_status` filter. Sensitivity proven by
   temporarily injecting `.eq('order_status','delivered')` → S10 failed
   (`expected [['order_status','delivered']] to deeply equal []`), reverted,
   green.
4. **S12 provisioning** — `locked_price_inr` added (idempotent `ADD COLUMN IF
   NOT EXISTS`) to `docs/central-license-plan-fields.sql`, and
   `check-clone-license.mjs` now warns when `price_locked=true` has no stored
   price. The central DB itself still lacks the column → owner action.
5. **Misleading deploy doc** — `DEPLOY-CHECKLIST.md` claimed
   `LICENSE_FAIL_MODE=closed` protects production; it is a no-op (S14). The
   checklist now states fail-open is the real behavior and documents the 60 s
   re-check / TTL override.

**Rulings from review (code stands):**

- `[license][ALERT]` dedup is per-process memory: multi-instance deploys alert
  once **per instance** per transition — duplicates, never misses. A shared
  dedup needs the webhook seam; deferred.
- `LicenseRow.plan_expiry` is typed non-null although the DB allows NULL: the
  NULL path already evaluates to `fail_open` and S6 asserts it; stricter
  typing deferred (minor).
- Alert-spy style differs between unit (`console.error`) and integration
  (`logger.error`) tests; cosmetic, both observe the same line.

**Deferred minors:** `validCodInput` hardcodes drill coordinates;
`check-clone-license.mjs` silent env fallback could mask misconfiguration;
the legacy-plan warning uses `logger.warn`, a no-op under `NODE_ENV=test`.
