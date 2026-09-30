# Parity Port: goodrest → go4bite (template clone)

**Status:** COMPLETE — S0–S6 ✅ (session 1 + session 2, 2026-09-30); V1–V12 green, pushed to
`origin/fix/known-bugs-round-2`. This file is the living checklist AND the session handoff
document. Work happens only inside stages S1–S6 below; tick `[x]` + write evidence after each.

- goodrest fetched into go4bite-new as `refs/goodrest/*` (remote `goodrest` = local mirror
  `/home/ubuntu/Goodrest`, plus GitHub `Repobolt32/Goodrest`); source-of-truth tip = `8fd2621`
  on `refs/goodrest/security/client-priv-lockdown`. goodrest mirror repo itself never written (V12).

- **Source of truth:** `E:\desktop\goodrest-claude` @ `8fd2621` (branch `security/client-priv-lockdown`), remote `Repobolt32/Goodrest`.
- **Target:** this repo @ `af7ec08` (branch `fix/known-bugs-round-2`), remote `Repobolt32/go4bite-new`.
- goodrest is fetched here as `refs/goodrest/*` (read-only; never push to goodrest — V12).

## Verified findings (2026-09-30, read-only recon)

| Fact | Evidence |
|---|---|
| Repos share **no git history** | go4bite root = single snapshot of goodrest ≈ 2026-09-14; 47 commits vs goodrest 805 |
| Last parity ≈ goodrest `e9366b8` (2026-09-20) | min tree-diff vs go4bite HEAD: 154 files / +4.9k / −3.0k on `src` |
| go4bite missing goodrest 09-22→09-30 work | 0 hits: `isDelayBatchable` (delay gate), shared trip cache (F1), reprice consent (F3); no F-code docs |
| Delta size (S vs both heads, `src+supabase+electron+config`) | **90 goodrest-only** (auto-take), **118 go4bite-only** (keep), **65 both** (manual 3-way) |
| Migrations | goodrest 67 / go4bite 53 files; ~17 genuine deltas missing in go4bite; 10 shared differ in content; go4bite-only (`license_table`, grants, `00000000000000_baseline.sql`, …) to keep |
| goodrest work to port | 112 commits since 09-20 (89 touch `src/supabase/electron/config`): batch delay-gate, rider UX, client-priv lockdown, F1–F25 bug round, lint cleanup |
| Template constraints (must survive) | `TEMPLATE-DRIFT` gate: no `Gaya` / hardcoded phones / `goodrest-claude`; env-driven pricing & coords; go4bite features (plans/quota/license `/admin/plan`) untouched |

## Scope (S0 — confirm with user before S1)

- **Option A (recommended):** all code deltas since parity (09-20 → 09-30). The F-round depends on the
  09-22/23 batch + rider work it builds on.
- Option B: only the F1–F25 known-bugs round (09-29/30).
- Excluded either way: `docs/`, `.planning/`, `.agents/`, `.kiro/`, `.opencode/`, root `*.md`, `.env*`,
  logs, tmp scripts, `app-debug.apk`.
- In scope: `src/`, `supabase/`, `electron/`, `config/`, plus `package.json` / `tsconfig.json` /
  `eslint.config.mjs` only if ported code requires it.

## Multi-session execution design (anti context-rot — MANDATORY)

- **Session = one stage (or one conflict batch).** A session may end early if context feels heavy —
  stop at the next checkpoint, tick, commit, stop. Never carry uncommitted state across sessions.
- **Resume protocol** (first action of every session): read this file → `git status` → `npm run test`
  quick sanity → continue at first unticked stage. No archaeology of prior chat.
- Each session ends with: committed checkpoint + updated checkboxes + one-line evidence note.

| Stage | Content | Exit checkpoint |
|---|---|---|
| **S1** | Pin baseline S (min-diff over goodrest 09-18…09-22 + marker asserts) | S hash recorded below |
| **S2** | Dry-run 3-tree merge (`git read-tree -m <S> HEAD refs/goodrest/security/client-priv-lockdown`), write conflict table to `docs/plans/parity-conflict-table.md` | table complete: ~65 rows, each verdict+status |
| **S3** | Migrations reconciliation (4-bucket table, runner allowlist, fresh-apply check) | V3 green |
| **S4a** | Resolve conflicts: `src/app/actions/` + API routes (cron, webhook) | lint+test green, committed |
| **S4b** | Resolve conflicts: components + libs + `src/types/database.types.ts` | lint+test green, committed |
| **S4c** | Resolve conflicts: ~30 test files + fixture neutralization (Gaya→Test City, env-driven) | V5+V8 green, committed |
| **S5** | Full gate run (V4–V8) | all gates green in one run |
| **S6** | Grouped commits, push to `Repobolt32/go4bite-new` | V11+V12 green |

**Resolution rule:** goodrest wins for delivery/payment/backend logic; go4bite wins for
branding/env/template/plans/license. Resolve file-by-file, never side-by-side.

**Conflict hotspots (known):** go4bite's Razorpay-skip guards vs goodrest F4/F21 refund fixes;
`OrderTracker` de-brand vs F14 tracking fixes; `PlanUsageBanner` wiring in `OwnerDashboardClient`;
dual-drift `database.types.ts`.

### Stage checklist

- [x] **S0** scope confirmed with user (A or B) — **Option A**; user directive 2026-09-30:
      "do it. and only stop till varificagion criteria met" = proceed with recommended scope,
      no clarifying stop.
- [x] **S1** baseline S pinned: `S = 251c04e` (`feat(db): RLS/RPC lockdown, wave-G hardening,
      batch merge guards + rider fixes`, 2026-09-18) + marker asserts recorded here
      **(session 1, 2026-09-30)**
      - Min tree-diff over goodrest 09-18…09-22 vs HEAD (`src supabase electron config`):
        `251c04e` 159 files/+7222/−915 beats `a77c3c1` 163, `611ba64` 165, `e9366b8` 190/+7060/−3161;
        also min over a widened 09-10…09-23 scan. Dual-touched in-scope at S = **63** (plan ~65 ✓).
      - Pre-S present in go4bite ✓: `cleanupBatchSurvivors` (adminActions.ts:43),
        `20260914000000_batch_rpc_guards.sql`, `20260917*_wave_g_*`, `20260915000000_rider_token_version.sql`.
      - Post-S absent pre-merge ✓ (0 hits in go4bite root): `isDelayBatchable`, `tripRouteCache` /
        `TRIP_CACHE_TTL_MS` / `fetchTripRouteCached` (F1), `handlePriceConsent` / `price-confirm` (F3);
        same greps hit goodrest tip (6/1/1 files) and 0 files at S — markers are genuinely post-S.
- [x] **S2** `docs/plans/parity-conflict-table.md` written, all rows resolved or scheduled
      **(session 1, 2026-09-30)** — 63 dual-touched in-scope rows, each with verdict+stage+status;
      27 content conflicts scheduled to S3/S4a/S4b/S4c, 36 auto-rows resolved; 9 out-of-scope
      conflicts (docs/.env/.gitignore/scripts/.opencode/.planning) → keep-OURS policy recorded.
      merge-tree evidence: 36 conflicted paths total (27 in-scope), all ⊆ dual set.
- [x] **S3** migrations bucketed; missing deltas copied or proven folded into baseline (grep evidence);
      `00000000000000_baseline.sql` untouched; new names in test-runner allowlist; fresh apply clean
      **(session 1, 2026-09-30)** — table: `docs/plans/parity-migrations-table.md` (77 unique names:
      33 identical / 10 differs side-classified / 24 missing → 2 renamed-folded byte-identical + 22 copied /
      10 go4bite-only kept). Final set 75 files. Resolutions: `20260919000000` add/add → theirs wins;
      go4bite-only `20260920000002` edited to union HUNT-004 total guard into create_order_with_items and
      drop its stale settle_rider_week redefinition (fresh-apply had failed: "cannot change return type").
      `scripts/apply_migrations.mjs` ported w/ all 20 ported names in allowlist + idempotent 0002 appended;
      coords made env-driven. Fresh-apply: `FRESH-APPLY CLEAN: 75 files applied` (supabase/postgres:17.6,
      ON_ERROR_STOP=1, LC_ALL=C order); baseline diff vs HEAD empty; migrations unit tests 55/55 green.
- [x] **S4a** actions + API routes resolved — evidence: `2bcf850` (session 2, 2026-09-30) —
      3-way merge of `src/app/actions` + `src/app/api` vs base S: distance rate limits (t,t),
      F23 survivor-propagate, settlement F5+T-018 union, riderActions split →
      `riderActions.server.ts` (ours' vehicle_number/log-trim carried), F18 normalizedItems
      snapshot, F19 isVerifiedWrite, reconcile/recover unions (ours Razorpay skip guards +
      theirs flagFailures/F21), webhook F20 requires_refund. eslint scoped clean.
- [x] **S4b** components + libs + types resolved — evidence: `7a46af0` (session 2, 2026-09-30) —
      CheckoutForm (theirs F3 price-consent + GAP-4 cache, ours T-018/env tooltip), OrderTracker
      union (A1 de-brand + F14), TerminalView F11 batch gating, rider/dashboard T-018+union,
      useMenu/useCart/useBackgroundLocation unions, RapidoDispatch restaurant.name (V8),
      customerCache restored, database.types union (idempotency_key/rapido_booked_at/
      auto_completed_at); OwnerDashboardClient auto-merge kept PlanUsageBanner wiring (V9).
- [x] **S4c** tests + fixtures neutralized — evidence: `4115b43` + carry-over `918e4b9`
      (session 2, 2026-09-30) — 100 files (S4c) + 14 files (deps/hardening/migrations/scripts);
      all 9 conflicted test rows resolved (5 = tip-identical, 2 = union w/ A2 skip-guard tests,
      anon/batch-posthoc neutralized); fixtures de-branded (resto_customer_v1, Test City,
      join-trick PII — V8 0 hits); orderActions duplicate nameMap fixed (was SyntaxError at
      7a46af0); copy-standalone.js HUNT-016 hardening ported (electron-env-exclusion test).
- [x] **S5** V4–V8 green in one run — evidence (session 2, 2026-09-30, all post-final-fix,
      same tree as HEAD `918e4b9`):
      - V4 `npm run lint` → 0 errors, 0 warnings
      - V5 `npm run test` → `Test Files 153 passed | 2 skipped (155)` /
        `Tests 1678 passed | 13 skipped (1691)`, 0 failed (baseline ≥1282/12 ✓;
        template-drift.test.ts in pass set)
      - V6 `npm run build` → exit 0 (Next 16.3.7, 18/18 pages, `/admin/plan` in routes)
      - V7 `npm run verify:clone` → template defaults OK
      - V8 `grep -riE "gaya|919876543210|98765 43210|goodrest" src electron config
        supabase/migrations` → 0 hits (rg absent; grep used)
      - V9/V10 re-verified present (plans/usage/license files, all F-markers)
- [x] **S6** grouped commits pushed to `go4bite-new` — evidence (session 2, 2026-09-30):
      push #1 `3ae274a..7626c18 → origin/fix/known-bugs-round-2` (8 commits: `6896643`
      S0+S1, `aa73e53` S2, `22aa417` S3, `2bcf850` S4a, `7a46af0` S4b, `4115b43` S4c,
      `918e4b9` carry-over, `7626c18` docs S4a–S5); push #2 = this S6 checkbox commit.
      Working tree clean; V12: goodrest mirror still at `ad995f2`, `git status` clean.

## Verification criteria (checkable)

- **V1 Baseline pinned:** S hash recorded; asserts pass — pre-S features present in go4bite,
  post-S markers (`isDelayBatchable`, shared trip cache, reprice consent) absent pre-merge.
- **V2 Conflict table complete:** every dual-touched file (~65) has row: file → verdict
  (`goodrest-wins` / `go4bite-wins` / `manual-merge`) → `resolved` + resolver note.
- **V3 Migrations:** all 67 goodrest + 53 go4bite files bucketed (identical / differs-10 /
  missing-~17 / go4bite-only); each "missing" either copied or proven folded into baseline;
  baseline migration untouched; allowlist updated; fresh-project apply clean.
- **V4 Lint:** `npm run lint` → 0 errors, ≤23 warnings (goodrest baseline is 0 — adopt where free).
- **V5 Tests:** `npm run test` → 0 failed, ≥1282 passed / 12 skipped baseline **plus** ported suites;
  `template-drift.test.ts` in pass set.
- **V6 Build:** `npm run build` exit 0 (incl. `/admin/plan` route).
- **V7 Clone gate:** `npm run verify:clone` passes.
- **V8 String audit:** `rg -i "gaya|919876543210|98765 43210|goodrest" src electron config supabase/migrations`
  → 0 hits.
- **V9 go4bite features intact:** plans/usage/license/quota suites green; `src/lib/plans.ts`,
  `usageActions`, `PlanUsageBanner`, `LicenseLock` present; `PlanUsageBanner` still wired in
  `OwnerDashboardClient`.
- **V10 Port coverage (grep each marker):** `isDelayBatchable`, shared trip cache, server-normalized
  items snapshot (F18), refund-truth unification (F4), reprice consent (F3), F10 sweep scope,
  `>5km` pricing (F2), batch canonical orderA/B (F7), `updateRefundStatus` null guard (F4/F21).
- **V11 Delivery:** grouped commits on agreed branch, pushed to `Repobolt32/go4bite-new`,
  working tree clean, all checkboxes above `[x]` with evidence.
- **V12 Isolation:** goodrest-claude repo untouched (its `git status` clean, no new commits).

## Success criteria (goal session)

**Objective:** Port goodrest's delivery-backend parity into the go4bite template repo per this file,
executed across multiple sessions (one stage per session, checkpointed commits), ending with all
gates green and pushed to `Repobolt32/go4bite-new`.

1. All stages S1–S6 ticked with evidence; conflict table has zero `unresolved` rows.
2. V4–V8 green in a single final run (lint 0 err, test ≥1282+ported & 0 fail, build OK,
   verify:clone OK, string audit 0 hits).
3. V10 markers all present in go4bite (port actually landed, not just "no conflicts").
4. V9: go4bite's own plans/license/quota features unregressed.
5. V11 pushed to go4bite-new; V12 goodrest untouched.
6. Process: ≥2 sessions, each ending in a committed checkpoint; resume used only via this file.

## Risks

- S (`e9366b8`) is approximate → V1 pins it; a wrong S inflates the conflict set, not correctness.
- Semantic conflicts in the ~65 dual-touched files need judgement, not side-by-side paste.
- `database.types.ts`: both sides changed; reconcile manually or regenerate against clone schema.
- Never rewrite `00000000000000_baseline.sql`; deltas only (existing clone DBs already applied it).

## Out of scope

- goodrest-only docs/plans/todos; go4bite redesign; any push to the goodrest repo.
