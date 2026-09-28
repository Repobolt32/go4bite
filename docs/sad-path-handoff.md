# Handoff — Sad-Path License Test Campaign (Goal Mode)

Purpose: this file lets a fresh session execute `docs/sad-path-tests.md` end-to-end
without re-asking business questions. Read this first, then the full plan doc.

Status: **READY TO EXECUTE.** Target: Phases 1 → 4, report first, fixes second.

---

## 1. Decisions already made (do NOT re-ask)

| # | Question | Decision |
|---|----------|----------|
| 1 | Do cancelled/refunded orders count toward monthly quota? | **YES — count them.** Only `deleted_at IS NULL` filtering stays. Test S10 asserts today's behavior. |
| 2 | Can the owner log in during 3-day grace? | **YES — allow it.** Phase 2 fix: `src/app/actions/authActions.ts:58` — refuse only `locked`, not `grace`. Customers can already order during grace; owner must see the renewal statement. |
| 3 | Is `price_locked` a real promise? | **YES — make it real.** Statement must honor a stored locked price when `price_locked=true`, not just code constants from `src/lib/plans.ts`. See §5 implementation note. |
| 4 | How is overage collected? | **Display-only for now.** No reminder cadence. Test asserts math + display only; note "no collection mechanism" as a known gap in the findings report. |
| 5 | Scope | **Phases 1 → 4 end-to-end** in this goal run. |

## 2. Defaults for remaining "decide in test" items (do NOT stall on these)

| Test | Item | Default to assert |
|---|---|---|
| S5 / B3 | Central row missing | Stay `locked` (blackout) **+ add alerting** (Phase 2 fix 3). No fail-open. |
| S6 | `plan_expiry = NULL` | Today's behavior: NaN → `fail_open` (orders flow). Assert it AND flag in report as "free-forever loophole" + include in provisioning check. |
| S9 / C1 | Anon key SELECT on `restaurants` | **Acceptable** — only `src/lib/license.ts:48` reads it, server-side. Revisit only if C2 probe shows anon WRITE. |
| S11 | Mid-month downgrade overage | Row's `included_orders` wins (current code: `info.includedOrders ?? plan?.includedOrders`). Assert that. |
| S13 | TZ inconsistency | **Fix it**: `license.ts:35` parses `T23:59:59` server-local; must be IST (`+05:30`) to match `plans.ts`. Add regression test. |
| S14 | `LICENSE_FAIL_MODE=closed` footgun | Document only — no code change. |
| S15 | Row `included_orders` vs `plan_id` | Row value wins (same precedence as S11). Assert it. |

## 3. Safety rules (hard constraints)

- **Test row only:** flip state exclusively on `restaurant_id='test-drill-resto'`.
  The real row (`NEXT_PUBLIC_RESTO_ID`) is NEVER flipped. C2/B3/A1 are request-level
  probes (no row writes to real data).
- **C2 is a 0-row probe:** `PATCH /rest/v1/restaurants?restaurant_id=eq.no-such-row`
  with anon key. It must match 0 rows — it proves permission, changes nothing.
- **Restore test row after probes** (run verbatim):
  ```sql
  UPDATE public.restaurants
     SET active=true, plan_expiry=(now()+interval '1 day')::date,
         plan_id='starter', included_orders=1, overage_rate=2.50
   WHERE restaurant_id='test-drill-resto';
  ```
- **Never** run two probe sessions concurrently (both flip the same test row).
- Auth-code change (grace login, §1 decision #2) is **pre-approved by the owner** —
  proceed without pausing. Anything in `src/lib/razorpay.ts` is NOT approved.
- Fixes come **after** the probes are reported — never freeze a bug into a test.

## 4. Execution order

0. `git pull` → `npm run dev` → confirm baseline green:
   `npx vitest run --config vitest.integration.config.ts src/tests/integration/license/`
1. **Phase 1 probes** (safest first): C2 → B1 → B2 → A1 → B3 (C1 already reproduced).
   Record expected-vs-actual for each in the report.
2. **Write report** `docs/sad-path-findings.md` (one section per probe: ID, how, actual,
   severity, which Phase 2 fix it triggers). Commit + push.
3. **Phase 2 fixes** (only ones confirmed by probes):
   - Grace login: `authActions.ts:58` → block only `locked`.
   - Renewal lag: `license.ts:87 getLicenseState()` — when cached state is `locked`,
     re-fetch fresh (cache only friendly states), so renewal takes effect immediately.
   - IST expiry parse: `license.ts:35` → `new Date(\`${row.plan_expiry}T23:59:59+05:30\`)`.
   - Alerting: log/metric/webhook on every transition into `fail_open` or `locked`
     (both directions are silent money events today).
   - RLS: only if C2 probe shows anon can write.
4. **Phase 3 test suite** — two files in `src/tests/integration/license/` following the
   existing drill pattern (`locked-createorder.drill.test.ts` is the model):
   `license.happy-path.test.ts` (H1–H6), `license.sad-path.test.ts` (S1–S17).
   Add npm script `"test:license"`. Plus 3 Playwright specs:
   `login-during-grace`, `checkout-blocked-order`, `admin-plan-page`.
5. **Phase 4 ops:** alert wired (from fix 3), `scripts/check-clone-license.mjs`
   (row exists + expiry not null + plan set), note overage-reminder gap as deferred.

## 5. Known code gap (flag in report; fix if cheap)

No migration in `supabase/migrations/` creates `plan_id`, `included_orders`,
`overage_rate`, or `price_locked` — only `restaurant_id/active/plan_expiry`
(`20260918000000_license_table.sql`). Plan columns evidently exist only on the
central DB. This is the S16/A4 incident class. Decision #3 (price_locked real)
likely needs a stored price column there too — if a schema change on the central
DB is required and can't be done from this repo, implement what's possible
code-side, and list the required column in the report as an owner action item.

## 6. Verification criteria (goal = DONE only when ALL pass)

- [ ] `docs/sad-path-findings.md` exists with all 6 probes: expected vs actual, severity, linked fix
- [ ] New/changed behavior covered: grace login, locked-cache bypass, IST parse, alert on `locked`/`fail_open` — each with a test
- [ ] `npx vitest run --config vitest.integration.config.ts src/tests/integration/license/` → all green (incl. new happy/sad suites)
- [ ] `npx playwright test src/tests/e2e/login-during-grace.spec.ts src/tests/e2e/checkout-blocked-order.spec.ts src/tests/e2e/admin-plan-page.spec.ts` → all green
- [ ] `npm run test` → all green (no unit regressions)
- [ ] `npm run lint` → 0 errors
- [ ] `npm run build` → passes
- [ ] `scripts/check-clone-license.mjs` exists and runs against current env
- [ ] Test row restored via §3 SQL; real row untouched (verify with a SELECT)
- [ ] Everything committed + pushed to `fix/known-bugs-round-2` (or a new branch per project convention)

## 7. Key locations

| What | Where |
|---|---|
| License state machine (cache 6h, fail-open, expiry parse) | `src/lib/license.ts` |
| Login gate (grace/locked refusal) | `src/app/actions/authActions.ts:58` |
| Order gate (cached state, blocks `locked` only) | `src/app/actions/orderActions.ts:122` |
| Usage / overage statement | `src/app/actions/usageActions.ts`, `src/lib/plans.ts` |
| Live-test model to copy | `src/tests/integration/license/locked-createorder.drill.test.ts` |
| Integration runner | `vitest.integration.config.ts` |
| RLS policies (restaurants: anon SELECT, service-role writes) | `supabase/migrations/20260909000000_consolidated_rls_lockdown.sql:140-147`, `20260918000000_license_table.sql` |
| Full plan (phases, H/S test tables) | `docs/sad-path-tests.md` |
