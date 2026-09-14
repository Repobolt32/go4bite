# TASK 5: Acceptance drill — 8 scenarios + recorded report + final gate

> **Goal workflow task file.** Execute independently. Source plan: `../2026-09-14-delivery-todp-implementation.md` (context/reference only — this file is self-contained).

**Objective:** Prove the whole system: run 8 license/template scenarios against local Supabase (incl. the locked-createOrder integration test and the "Test Dhaba" one-clone sweep), record the drill report, final full gate.

**Prerequisite:** Tasks 1-4 complete (the drill tests THEIR work — do not run before).

**Verification criteria (ALL must hold to mark this task complete):**
1. Drill report exists at `docs/superpowers/drills/<execution-date>-license-drill.md` with all 8 scenarios, each showing: setup (DB values/env), cache-reset confirmation, observed behavior, PASS/FAIL.
2. All 8 scenarios PASS — especially Scenario 6 (integration test `src/tests/integration/license/locked-createorder.drill.test.ts` passes: locked rejects, grace allows) and Scenario 7 (missing central row → fail-CLOSED).
3. Integration run command recorded: `npx vitest run --config vitest.integration.config.ts src/tests/integration/license/` → PASS.
4. Final gate: `npm run lint && npm run build && npm run test` green — 92+ files / 1154+ tests, zero regressions.
5. Report includes Gate Results section (lint/build/test outputs + git clean).
6. `git status` clean; exactly ONE new commit ("docs(drill): ...").

**Evidence to record:**
- Path to the drill report + per-scenario PASS/FAIL table
- Integration test output
- Final gate output summary
- `git log --oneline -7` (should show all 6 phase commits + plan)

---
## Phase 5: Acceptance drill (Goal-07 scenarios + locked createOrder) + recorded report

### Task 5.1: Run the 8-scenario license + template drill against local Supabase

**Files:**
- Create: `docs/superpowers/drills/2026-09-14-license-drill.md` (adjust date to execution day)

Prerequisites: local Supabase running (`npx supabase start` or the project's standard local stack), central license DB reachable (local Supabase acting as central for the drill â€” point `NEXT_PUBLIC_LICENSE_URL` at it, with `NEXT_PUBLIC_RESTO_ID` + `NEXT_PUBLIC_LICENSE_ANON_KEY` set), dev server on `http://localhost:3000`.

- [ ] **Step 5.1.0: Cache discipline (REQUIRED between every scenario)**

`getLicenseState()` caches for 6h (`CACHE_TTL_MS` in `src/lib/license.ts`). After EVERY central-DB change below, restart the dev server (or call `resetLicenseCache()`) before observing behavior â€” otherwise the previous scenario's cached state masks the change and the drill result is invalid. Record the restart in the report per scenario.

Seed values (from `evaluateState`: missing row â†’ `locked`; boundary is inclusive `>=`, so stay clear of exact day boundaries):
- locked: `active=false` (any expiry) OR `plan_expiry` = 10 days ago
- grace: `active=true`, `plan_expiry` = 1 day ago

For each scenario, record in the report: timestamp, license DB row values (`plan_expiry`, `active`), cache reset confirmation, observed behavior, PASS/FAIL.

- [ ] **Scenario 1 â€” active:** central row `active=true`, `plan_expiry=tomorrow`. Expect: owner login succeeds; storefront + checkout work.
- [ ] **Scenario 2 â€” grace:** `active=true`, `plan_expiry=3 days ago`. Expect: owner login BLOCKED with renewal message (Task 1.1); customer storefront + checkout + COD order still work (grace semantics).
- [ ] **Scenario 3 â€” locked:** `active=false` (or expiry > 3 days past). Expect: owner login blocked; home page shows `<LicenseLock />` with Call + WhatsApp links (Task 1.5); `/checkout` also shows the lock screen (Task 1.3).
- [ ] **Scenario 4 â€” unconfigured:** no central env configured. Expect: everything works (fail-open, `locked:false`).
- [ ] **Scenario 5 â€” central unreachable:** point central URL at a dead port. Expect: login succeeds (fail-open) + `[license]` error in server logs; storefront unaffected.
- [ ] **Scenario 6 â€” locked + direct createOrder (integration test, live Supabase):** server actions cannot be curled, so this scenario runs as a real integration test with NO license mocks. Create `src/tests/integration/license/locked-createorder.drill.test.ts` (default `vitest run` excludes `src/tests/integration/**` per `vitest.config.ts:15`, so `npm run test` stays hermetic; run it explicitly):

```ts
// NO vi.mock('@/lib/license') â€” real getLicenseState against local central DB.
// Seed central `restaurants` row for NEXT_PUBLIC_RESTO_ID before each case
// (see src/tests/integration/cod/ for Supabase fixture patterns).
describe('locked createOrder gate (live license drill)', () => {
  it('rejects COD createOrder when central row is locked', async () => {
    await seedCentralRow({ active: false, plan_expiry: tenDaysAgo() });
    resetLicenseCache();
    const result = await createOrder(validCodInput); // reuse cod/ fixture builder
    expect(result.success).toBe(false);
  });

  it('accepts COD createOrder during grace', async () => {
    await seedCentralRow({ active: true, plan_expiry: yesterday() });
    resetLicenseCache();
    const result = await createOrder(validCodInput);
    expect(result.success).toBe(true);
  });
});
```

Run: `npx vitest run --config vitest.integration.config.ts src/tests/integration/license/` (equiv. `npm run test:integration` scoped to this dir)
Expected: PASS with local Supabase up and the restaurant schema (menu/order tables) migrated. This file is a KEEPER â€” it becomes permanent regression cover for the gate; record its output in the drill report. The mocked unit tests from Task 1.4 remain the fast-path cover.

- [ ] **Scenario 7 â€” row missing / ID typo (template-safety check):** clear the central `restaurants` row for `NEXT_PUBLIC_RESTO_ID` (or set the ID to a non-existent value), reset the cache, restart. Expect: owner login BLOCKED and storefront LOCKED â€” fail-CLOSED on unknown identity. Rationale: fail-open exists ONLY for "central unreachable"; an unverified restaurant identity must never be able to trade. This is the most likely real-world clone mistake on onboarding day (missing central row) â€” it must fail loudly, not silently. Restore the row afterwards and record in the report.

- [ ] **Scenario 8 â€” template-safety sweep (one-clone test):** the drill doubles as the first rehearsal of onboarding a NEW restaurant from this template. With `NEXT_PUBLIC_RESTO_NAME`/`NEXT_PUBLIC_RESTO_PHONE`/coords changed to a fake restaurant ("Test Dhaba"), verify: storefront header shows "Test Dhaba"; checkout stale-bundle message says "Test Dhaba" (Task 2.2); electron tooltip says "Test Dhaba â€” N pending orders" (Task 2.1); no "Goodrest" appears anywhere customer-visible (`rg -in "goodrest" .env.example src/components/CheckoutForm.tsx src/app/actions/orderActions.ts electron/main.js` â†’ no matches). This proves the template's promise: change the envs, get a new restaurant.

- [ ] **Step 5.1.1: Write the drill report file**

`docs/superpowers/drills/2026-09-14-license-drill.md` â€” for each scenario: setup (DB values / env), steps performed, observed result, PASS/FAIL, plus a final section:

```markdown
## Gate Results
- lint: <command + PASS/FAIL>
- build: <command + PASS/FAIL>
- test: <files / tests counts + PASS/FAIL>
- git status: clean after phase commits
```

- [ ] **Step 5.1.2: Final full gate**

Run: `npm run lint && npm run build && npm run test`
Expected: lint clean, build passes, 92+ test files / 1154+ tests green, zero regressions.

- [ ] **Step 5.1.3: Commit**

```powershell
git add -A
git commit -m "docs(drill): recorded 8-scenario license + template acceptance drill + final gate results"
```

---

## Done Definition (all must hold)

1. All 8 scenarios PASS in the recorded drill report â€” including scenario 7 (fail-closed on missing row) and scenario 8 (one-clone "Test Dhaba" template sweep).
2. `npm run lint && npm run build && npm run test` green on the final commit.
3. `rg -in "goodrest" .env.example` â†’ no matches; `rg -n "api/license" src/` â†’ no matches; customer-visible surfaces (CheckoutForm, orderActions messages, electron tooltip) free of hardcoded "Goodrest".
4. Both âš ï¸ CONSENT deletions (route.ts, 9 PNGs) have explicit user confirmation on record in this session.
5. One commit per phase (6 commits total incl. baseline/plan).
6. onboarding Â§10 anti-scope untouched: no signup flow, no auto-billing, no custom domains, no per-restaurant features added.
7. Template promise holds: a fresh clone needs ONLY env changes + APK rename to onboard a new restaurant (proven by scenario 8).

