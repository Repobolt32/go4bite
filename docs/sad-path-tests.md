# Sad-Path Test Plan — License + Credit System

Status: **PLANNED — execute next session.**
Context: happy path + core credit logic already proven live (see "What's already proven").
Approach: pathwise business testing (happy-path / sad-path), not unit-test-first.

---

## ▶ Next session — start here

**Current state (as of 2026-09-28):**
- ✅ Done: happy path + credit core logic proven live (8/8 tests), `/admin/plan` verified in browser
- ⬜ Not done: Phase 0 decisions (4 business rules), Phase 1 probes (C2/B1/B2/A1/B3), Phase 2 fixes, Phase 3 test suites, Phase 4 alerts
- ✅ Committed & pushed to `fix/known-bugs-round-2` (commit `c143e7f`)

**First actions next session, in order:**
1. `git pull` (this doc + live tests are already pushed)
2. Start dev server: `npm run dev` (env already filled: `NEXT_PUBLIC_RESTO_ID`, `ADMIN_PASSWORD`, `JWT_SECRET`)
3. Confirm live tests still green:
   `npx vitest run --config vitest.integration.config.ts src/tests/integration/license/`
4. Answer the 4 questions in **Phase 0**
5. Run the 6 probes in **Phase 1** (start with C2 — safest, 0-row write probe)
6. Then Phases 2 → 3 → 4 as written below

**Key code locations:**
- License state machine: `src/lib/license.ts` (cache TTL 6h, fail-open, expiry parse)
- Login gate: `src/app/actions/authActions.ts:58` (refuses login on `grace`/`locked`)
- Order gate: `src/app/actions/orderActions.ts:122` (cached state, blocks only on `locked`)
- Usage/overage: `src/app/actions/usageActions.ts` + `src/lib/plans.ts`
- Live tests: `src/tests/integration/license/` (drill + usage-credit)
- RLS: `supabase/migrations/20260918000000_license_table.sql`, `20260909000000_consolidated_rls_lockdown.sql`

---

## Testing layers — what runs where

| Layer | Tool | What it proves | Command | When |
|---|---|---|---|---|
| 1. Unit | Vitest | Pure logic (math, state machine) | `npm run test` | Every commit (fast, mocked) |
| 2. Live-DB | Vitest integration config | Server logic against **real central Supabase** | `npx vitest run --config vitest.integration.config.ts src/tests/integration/license/` | Pre-deploy / when touching license |
| 3. Browser E2E | **Playwright (Chromium)** — already installed (`@playwright/test`) | Real user flows: login page, blocked-order message, plan page | `npx playwright test <spec>` | Pre-deploy |

**Do we need Playwright/Chromium?** Yes for layer 3 — but it is already in the repo
(`src/tests/e2e/*.spec.ts`, `npm run test:e2e:install`). No new tooling. Playwright
drives Chromium. Unit tests keep running as the regression net — they are necessary
but NOT sufficient (they mock the DB, so they can't prove real behavior).

Rule of thumb:
- Bug in **money math** → layer 1 (unit)
- Bug in **DB/license interaction** → layer 2 (live-DB)
- Bug in **what a human sees/does** (login page, error message, statement) → layer 3 (Playwright)

---

## Phase 0 — Decide business rules first (no code)

Tests just encode decisions. Decide before writing them:

1. **Do cancelled/refunded orders count** toward the monthly quota? (today: YES — only `deleted_at` is filtered)
2. **Can the owner log in during the 3-day grace?** (today: NO — `authActions.ts` refuses login on `grace`; customers can still order. Likely a bug.)
3. **Is `price_locked` a real promise?** (today: label only — statement uses code constants from `src/lib/plans.ts`, so a price change hits "locked" owners too)
4. **How is overage collected?** manual UPI forever, or reminder after N days? (today: display-only, nobody chases)

---

## Phase 1 — Live probes of the dangerous paths (half day, before fixes)

Each probe = one reversible state flip on the **test row** (`test-drill-resto`) or a
safe request. Never touch live orders or the real restaurant row.

| ID | Probe | How | Expected today | Why it hurts |
|---|---|---|---|---|
| C2 | Can the public anon key **write** the license table? | `PATCH /rest/v1/restaurants` with anon key, filter matching **0 rows** (`restaurant_id=eq.no-such-row`), body `{active:false}`. 204/200 = anon can write → **existential**. 401/403 = safe | unknown — MUST test | Anyone could unlock/free a license |
| B1 | Renewal lag: how long are orders blocked **after** payment? | Set test row `active=false` → confirm blocked → set `active=true` → immediately call `createOrder` again. Cache TTL = 6h (`license.ts CACHE_TTL_MS`) | Blocked for up to **6h after renewal** | Paid owner, dead shop |
| B2 | Can owner log in during grace? | Set test row expiry=yesterday → POST admin login | **Refuses login** while customers order | Owner locked out of own dashboard for 3 days |
| A1 | License service unreachable → orders? | Point `NEXT_PUBLIC_LICENSE_URL` at a dead host (or bad key) → `createOrder` | **fail-open**: orders flow, only a log line, **no alert** | Silent revenue leak, every clone |
| B3 | Central row missing → blackout? | Set `NEXT_PUBLIC_RESTO_ID` to a non-existent id → `createOrder` | **`locked`** → orders refused ("call the restaurant"), no alert | Clone blackout on day 1 |
| C1 | Anon data dump | Anon `GET /rest/v1/restaurants?select=*` | Returns all rows (names, plans, expiries) — **already reproduced** | Customer/renewal data leak |

---

## Phase 2 — Fixes expected from Phase 1

Probably (confirm against probe results):

1. **Renewal lag** — bypass the 6h cache when state was previously `locked`/`grace`, or shorten TTL, or add a webhook on license update.
2. **Grace login** — allow admin login on `grace` (customers already can order; the owner must be able to see the renewal statement). Keep `locked` = no login.
3. **Alerting** — every transition to `fail_open` or `locked` must notify you (log/metric/webhook), because both failure directions are silent today.
4. **RLS lockdown** — confirm anon has SELECT-only; if C2 probe shows write → drop anon SELECT/WRITE policy and move reads behind a service-side proxy.

Fix BEFORE writing the permanent tests — otherwise tests freeze the bugs.

---

## Phase 3 — The pathwise test suite (the deliverable)

Two files in `src/tests/integration/license/`, one test = one business path,
Given/When/Then naming. Runner: add script `"test:license": "vitest run --config vitest.integration.config.ts src/tests/integration/license/"`.

### `license.happy-path.test.ts`
| ID | Path |
|---|---|
| H1 | Paid + active → customer order succeeds |
| H2 | Paid + active → owner can log in |
| H3 | Over quota → order STILL succeeds (billing only) — *already in drill* |
| H4 | Statement math: plan fee + extra orders × ₹2.50 = total — *already live* |
| H5 | Expired within grace → customer order succeeds — *already in drill* |
| H6 | Renewed before expiry → nothing changes for customers |

### `license.sad-path.test.ts`
| ID | Path | Source |
|---|---|---|
| S1 | Expired + locked → order blocked with "temporarily unavailable" — *already in drill* | Group B |
| S2 | Grace → **owner login attempt** (outcome per Phase 0 decision #2) | B2 |
| S3 | Just-renewed (was locked) → order must succeed **immediately**, not after 6h | B1 |
| S4 | License URL unreachable → order allowed (fail-open) **+ assert an alert/log fires** | A1 |
| S5 | `RESTO_ID` with no central row → decide: blackout vs fail-open; assert chosen behavior | B3 |
| S6 | `plan_expiry = NULL` → not "free forever"; assert chosen behavior | A2 |
| S7 | Garbage/timestamp expiry string → assert chosen behavior (today: fail_open) | B6 |
| S8 | Anon key UPDATE on license row → must be **denied** (0-row probe) | C2 |
| S9 | Anon key SELECT → decide acceptable vs lockdown; assert decision | C1 |
| S10 | Cancelled orders → count or not (per decision #1); assert | D1 |
| S11 | Mid-month downgrade (800 used, plan→250) → assert overage shown is per chosen rule | D2 |
| S12 | `price_locked=true` + code price change → statement must honor locked price (per decision #3) | D3 |
| S13 | Server TZ = UTC → lock moment must still be 23:59:59 **IST** (today: `license.ts` parses server-local, `plans.ts` uses `+05:30` — inconsistent) | B4 |
| S14 | `LICENSE_FAIL_MODE=closed` + network blip → orders blocked (document as config footgun) | B5 |
| S15 | Row `included_orders` conflicts with `plan_id` definition → assert which wins | A5 |
| S16 | Plan columns missing (migration not run) → Legacy/unlimited, **and** surfaces a warning (regression for the incident found on 2026-09-28) | A4 |
| S17 | Clone provisioning checklist: row exists + expiry set + plan set → script/SQL check for every new clone | E1/E2 |

### Playwright specs (layer 3, real browser)
- `login-during-grace.spec.ts` — grace state → login page shows X (per decision #2)
- `checkout-blocked-order.spec.ts` — locked state → customer sees the "call the restaurant" message, never a silent hang
- `admin-plan-page.spec.ts` — real login → statement shows plan, 2/250, day count, ₹ math (reproduces what was verified manually on 2026-09-28)

---

## Phase 4 — Ops glue

1. Alert on license state transition to `fail_open` or `locked` (both are money events).
2. `scripts/check-clone-license.mjs` — provisioning check (E1/E2): central row exists, expiry not null, plan set.
3. Overage reminder cadence (per Phase 0 decision #4).

---

## What's already proven (2026-09-28, live central DB)

- Drill `locked-createorder.drill.test.ts`: locked→refused, grace→accepted, over-quota→accepted (**3/3**)
- `usage-credit.live.test.ts`: plan read, IST-month count, overage math, legacy fallback, auth rejection (**5/5**)
- Manual browser check: real login → `/admin/plan` shows Starter, 2/250, Day 28/30, ₹ statement
- Full unit suite 1282 pass, lint 0 errors, build OK
- Commit: `023fc05 test(license): live over-quota order drill + credit-system DB tests`

## Environment notes for next session

- Test row: `test-drill-resto` (starter, included_orders=1, expires tomorrow) — flip its
  `active` / `plan_expiry` freely; drill restores it. Real row (`NEXT_PUBLIC_RESTO_ID`)
  stays untouched unless a probe explicitly says so.
- Local `.env` now has `NEXT_PUBLIC_RESTO_ID`, `ADMIN_PASSWORD`, `JWT_SECRET` (gitignored).
- Restore test row to healthy state after probes:
  ```sql
  UPDATE public.restaurants
     SET active=true, plan_expiry=(now()+interval '1 day')::date,
         plan_id='starter', included_orders=1, overage_rate=2.50
   WHERE restaurant_id='test-drill-resto';
  ```
- Revert real row (if needed):
  ```sql
  UPDATE public.restaurants
     SET plan_id=NULL, included_orders=NULL, overage_rate=NULL
   WHERE restaurant_id='<NEXT_PUBLIC_RESTO_ID>';
  ```
- Run all live license tests: `npx vitest run --config vitest.integration.config.ts src/tests/integration/license/`
