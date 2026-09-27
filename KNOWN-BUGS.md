# KNOWN BUGS — Resto Template

Round 2 — full E2E suite attempt + fresh-clone re-verification (2026-09-18).

Second pass, same day: every claim below was re-tested empirically (live DB
queries, CLI runs, code reads, full suite + isolated re-runs). Verdicts and
"Verified" lines are evidence-backed; four new bugs surfaced (T-032..T-035;
T-032 was found and fixed during testing).

Round 1 (T-001..T-020) is fully fixed and committed in `c48ba0d`; its detailed
write-ups are preserved in git: `git show c48ba0d:KNOWN-BUGS.md`.

| ID | Severity | Title | Status |
|---|---|---|---|
| T-021 | HIGH | Full E2E suite has never finished green in one run | OPEN (reproduced + root-caused) |
| T-022 | HIGH | Test DB was 4 migrations behind — server gates silently bypassed | FIXED (DB, verified) |
| T-023 | MEDIUM | Migration history drift (renamed files + orphan `20260918000001`) | FIXED (history, verified) |
| T-024 | MEDIUM | `supabase/config.toml` UTF-8 BOM broke every Supabase CLI command | FIXED (uncommitted, verified) |
| T-025 | HIGH | Test DB has zero menu data — menu-dependent specs fail | FIXED (seed executed + verified) |
| T-026 | HIGH | Env ambiguity — `.env` (xflx) shadows `.env.e2e` (klvr) | OPEN (verified) |
| T-027 | MEDIUM | Four specs are non-hermetic — require pre-existing DB menu | OPEN (verified) |
| T-028 | LOW | Flaky unit test `task2-auth-razorpay-guard.test.ts` | NOT REPRODUCED (10 runs) |
| T-029 | LOW | Android app id renamed — sidesteps normal update path | NOTE (+ case-mismatch found) |
| T-030 | LOW | Earlier verification claims exceeded reality | FIXED (this rewrite) |
| T-031 | LOW | 28 tracked files still carry UTF-8 BOMs; no `.editorconfig` | OPEN (verified) |
| T-032 | HIGH | Draft `global-setup.ts` seeded a nonexistent column — globalSetup aborted every E2E run | FIXED (verified) |
| T-033 | MEDIUM | `failure-path-sweep-14.spec.ts` needs a `:3001` server the config never starts | OPEN (deterministic) |
| T-034 | MEDIUM | `useMenu` mount double-fetch flicker + cart-spec menu-read race | OPEN |
| T-035 | LOW | `.env` `SUPABASE_DB_URL` unreachable (aws-1 pooler tenant not found) | OPEN (note) |

---

## T-021 — Full E2E suite has never finished green in one run (OPEN, reproduced + root-caused)

- Verified 2026-09-18: suite is 53 tests in 16 files (`playwright test --list`; chromium `./tests` + e2e-src `./src/tests/e2e`).
- Run 1 claim check: `e2e-full2.log` zero-summary CONFIRMED (zero `passed`/`failed`/`flaky` lines, one `Running` line). However no retained log anywhere contains `chromium_headless_shell-1217` or `Executable doesn't exist` — the "40 failures, fixed by `playwright install`" story is UNPROVEN.
- Root cause of aborted runs: T-032 — the drafted `global-setup.ts` threw inside globalSetup, killing every `npx playwright test` at setup before a single test ran.
- After fixing T-032, a single full run COMPLETES with a summary (4 workers, 5.0m): **40 passed / 8 failed / 5 did not run** (`%TEMP%\opencode\e2e-full5.out.log`). Suite still not green.
- All 8 failures re-classified with isolated `--workers=1` re-runs:
  - Load flakes (pass alone): `cart-persistence.spec.ts:125`, `batch-posthoc-merge.spec.ts:229` Case 1 (its 5 serial followers then all pass — file went 6/6), `cod-cancel-window.spec.ts:148`, `cod-happy-path.spec.ts:107`.
  - Persistent (fail even at 1 worker): `capacitor-cart.spec.ts:142`, `cart-persistence.spec.ts:16`, `cart-persistence.spec.ts:93` → T-034.
  - Deterministic infra bug: `failure-path-sweep-14.spec.ts:53` → T-033.
- Next: fix T-033 + T-034, then re-run the full suite once.

## T-022 — Test DB was 4 migrations behind (FIXED, DB)

- Missing on xflx: `orders.idempotency_key` (T-006 idempotency dead) and
  `restaurant_settings.min_order_amount` / `open_time` / `close_time` (T-011/T-012 gates dead).
- Why silent: `createOrder` selects those settings, and when the select fails the
  result is null — every gate is skipped without error (`src/app/actions/orderActions.ts:197-217`).
- Fixed 2026-09-18: `supabase db push --linked --yes` applied `20260919000000`,
  `20260920000000`, `20260920000001`, `20260920000002`.
- Verified after push: all four columns exist; `create_order_with_items` carries the
  idempotency handling.

## T-023 — Migration history drift (FIXED, history)

- Remote history had pre-rename `20260508` / `20260527` (content identical to the
  renamed local files) plus a remote-only `20260918000001` with no local file.
- `20260918000001` content is unaccounted for; its DB effects persist (likely an
  earlier `app_settings` id-cast fix; `app_settings.id` is TEXT).
- Repaired 2026-09-18: renamed versions marked applied, stale + orphan rows reverted
  (`supabase migration repair`).

## T-024 — config.toml BOM broke the Supabase CLI (FIXED, uncommitted)

- Symptom: every `supabase` command failed with
  `failed to merge file config: invalid character at start of key: ï`.
- Cause: `supabase/config.toml` began `EF BB BF` (committed in `c48ba0d`).
- Fix: BOM stripped — the file now starts `23 20 46`; still uncommitted.

## T-025 — Test DB has zero menu data (FIXED, seed verified)

- Live check: `menu_items = 0`, `categories = 0` on xflx.
- Impact: `src/tests/e2e/razorpay-csp.spec.ts` hard-throws
  `E2E pre-condition failed: no available menu_items found`;
  `tests/capacitor-cart.spec.ts` + `tests/cart-persistence.spec.ts` (6 chromium tests)
  fail with "No dishes found in this category."; `failure-path-sweep.spec.ts` partially affected.
- Fix drafted (uncommitted, NOT yet executed/verified): `src/tests/e2e/global-setup.ts`
  seeds 3 categories + 6 items when `E2E_MODE=true` and no available items exist
  (fixed UUIDs, idempotent) — wired at `playwright.config.ts:30` via `globalSetup`.
- Verified 2026-09-18: seed EXECUTED and works — DB steady at 6 available E2E items
  + 3 E2E categories across runs; idempotent (skips when available items exist;
  upsert onConflict id). Seed was originally blocked by T-032 (fixed same day).

## T-026 — Env ambiguity: `.env` (xflx) shadows `.env.e2e` (klvr) (OPEN)

- `playwright.config.ts` loads `.env` then `.env.e2e`; dotenv never overrides — shared
  keys (Supabase URL/keys, DB creds) resolve to `.env` (xflx), while `.env.e2e`-only
  keys (branding, admin password, Razorpay test keys, E2E secrets) are injected.
- Net: app + tests run hybrid against xflx, even though `.env.e2e`'s header says klvr.
- klvr also lacks the four newest migrations.
- Decision needed: intended setup (fix the `.env.e2e` header) or harness bug
  (fix load order/target).
- Verified 2026-09-18: mechanism confirmed — dotenv `populate()` never overrides
  existing keys (`node_modules/dotenv/lib/main.js`), `playwright.config.ts:9-10`
  loads `.env` first; 10 shared keys present in both files, all values differ;
  23 e2e-only keys injected. `.env` has no header comment — "klvr" appears only
  in `.env.e2e`'s first line. Also: `.env` `SUPABASE_DB_URL` is unreachable (T-035).

## T-027 — Non-hermetic specs (OPEN)

- `tests/capacitor-cart.spec.ts`, `tests/cart-persistence.spec.ts`,
  `src/tests/e2e/razorpay-csp.spec.ts`, `src/tests/e2e/failure-path-sweep.spec.ts`
  require pre-existing DB menu rows (read them, or toggle `online_status` / price).
- Model to copy: self-seeding specs such as `src/tests/e2e/batch-posthoc-merge.spec.ts`.
- Verified 2026-09-18: exact throw at `razorpay-csp.spec.ts:57` (direct `menu_items`
  select at `:50-54`, no seeding); cart specs depend on the shared `getMenuItems`
  helper (`waitForSelector('button[aria-label^="Add "]')` + `expect(length > 0)`,
  no seeding); sweep toggles `online_status` (`:153-173`) and item price (`:338-348`);
  the "No dishes found in this category." literal is rendered by `src/app/page.tsx:96`.

## T-028 — Flaky unit test (NOT REPRODUCED)

- `src/tests/unit/actions/task2-auth-razorpay-guard.test.ts` failed once (6060ms,
  "imports orderActions without throwing when Razorpay keys are absent"), then passed
  on the full rerun. Not root-caused.
- Verified 2026-09-18: 10 runs — 1 baseline + 8 loop + 1 `--sequence.shuffle` — all
  5/5 passed; the cited test ran 101–493ms every time. If flakiness exists, rate <10%.
  Keep WATCH; do not mark fixed without CI history.

## T-029 — Android app id renamed (NOTE)

- `com.restoloop.rider` → `com.resto.rider` (package dirs + `.env.e2e`
  `CAPACITOR_APP_ID=com.resto.rider` consistent).
- Existing installs treat this as a different app — side-by-side install or failed
  update. Decide a rollout note (uninstall/reinstall) for restaurants already installed.
- Verified 2026-09-18: rename itself consistent — zero `com.restoloop.rider` stragglers.
- NEW (same day): case mismatch — `android/app/build.gradle:4,7`, Java `package`
  statements and `strings.xml` use `com.Resto.rider` (capital R), while `.env.e2e`
  `CAPACITOR_APP_ID=com.resto.rider` and on-disk dirs `com/resto/rider` are lowercase.
  Invisible on Windows (case-insensitive), breaks on case-sensitive FS (Linux CI
  builds). Align casing before next release.

## T-030 — Earlier verification claims exceeded reality (FIXED)

- Round-1 footer implied a full-suite proof that never existed, and T-018's proof line
  was garbled.
- This rewrite keeps only verified statuses (see below).

## T-031 — UTF-8 BOMs remain in 28 tracked files (OPEN)

- Residual from round-1 T-016: JSON files were stripped, but 28 non-JSON tracked files
  still start with `EF BB BF`; no `.editorconfig` enforces UTF-8 without BOM.
- Harmless to the current toolchain, but any strict parser can break (Turbopack already
  bit once via T-016).
- Affected files (`git ls-files` byte scan, 2026-09-18):

```text
README.md
android/app/build.gradle
android/app/src/main/java/com/resto/rider/MainActivity.java
android/app/src/main/java/com/resto/rider/locationsync/LocationSyncPlugin.java
android/app/src/main/java/com/resto/rider/locationsync/LocationSyncService.java
android/app/src/main/res/values/strings.xml
docs/cod-testing-audit.md
docs/cod-testing-blueprint.md
docs/handover-electron-implementation.md
docs/owner-test-checklist.md
docs/superpowers/plans/2026-09-14-delivery-todp-tasks/task-0-setup.md
docs/superpowers/plans/2026-09-14-delivery-todp-tasks/task-1-license-enforcement.md
docs/superpowers/plans/2026-09-14-delivery-todp-tasks/task-2-template-drift.md
docs/superpowers/plans/2026-09-14-delivery-todp-tasks/task-3-pricing-env.md
docs/superpowers/plans/2026-09-14-delivery-todp-tasks/task-4-cleanup.md
docs/superpowers/plans/2026-09-14-delivery-todp-tasks/task-5-acceptance-drill.md
docs/testing-guide.md
src/hooks/useCart.ts
src/tests/e2e/failure-path-sweep.spec.ts
src/tests/e2e/route-audit.spec.ts
src/tests/e2e/state-ux-repros.spec.ts
src/tests/setup.ts
src/tests/unit/hooks/useCart.test.ts
src/tests/unit/lib/electronConfig.test.ts
src/tests/unit/lib/securityHeaders.test.ts
src/tests/unit/ui/useCartValidationGate.test.ts
tests/capacitor-cart.spec.ts
tests/cart-persistence.spec.ts
```

- Recommend: repo-wide strip + `.editorconfig` with `charset = utf-8`.
- Verified 2026-09-18: `git ls-files` byte scan found exactly 28 files; list above
  matches 1:1.

---

## T-032 — Draft `global-setup.ts` seeded a nonexistent column (FIXED, verified)

- Found 2026-09-18 while testing T-021/T-025: the uncommitted draft upserted
  `category:` on `menu_items` 6 times — the column does not exist (real name is
  `category_id`; columns are `id, name, price, category_id, image_url,
  is_available, description, tags jsonb, created_at, updated_at, is_veg`).
- Effect: PostgREST `Could not find the 'category' column of 'menu_items' in the
  schema cache` → globalSetup threw → **every `npx playwright test` aborted at
  setup before a single test ran** (`e2e-full3.log`).
- Side effect: the aborted seed left 3 orphan E2E `categories` rows on xflx
  (deleted manually; DB back to pristine).
- Fix (only change made to the repo in this verification pass): removed the 6
  bogus `category:` lines. Verified: seed runs, is idempotent, DB steady at
  6 E2E items + 3 E2E categories.

## T-033 — `failure-path-sweep-14.spec.ts` targets a server that never starts (OPEN)

- `src/tests/e2e/failure-path-sweep-14.spec.ts:53` does
  `test.use({ baseURL: 'http://localhost:3001' })` — the "1.4 distance service
  unavailable (keyless server)" case expects a second dev server with no
  `GOOGLE_MAPS_API_KEY`.
- `playwright.config.ts` starts only `next dev -p 3000`. Result: deterministic
  `net::ERR_CONNECTION_REFUSED` 2–3s into the test — failed identically in the
  full 4-worker run and the isolated 1-worker re-run.
- Fix options: add a second `webServer` entry (keyless env, port 3001), or skip
  the test when no keyless server is configured. Zero product code involved.

## T-034 — `useMenu` mount double-fetch flicker + cart-spec menu-read race (OPEN)

- Product side (`src/hooks/useMenu.ts`): the menu-items effect depends on
  `[category, categoryMap]`. On mount `categoryMap` is an empty Map → first fetch
  maps every item to category `'Other'` and renders them; when categories resolve,
  the effect re-runs → `setLoading(true)` → grid torn down to skeleton → refetch →
  items return with real names. Net: a visible content→skeleton→content flicker,
  a wasted duplicate query, and a transient empty-grid window on every load.
- Test side: the shared `getMenuItems` helper in both cart specs does
  `waitForSelector('button[aria-label^="Add "]', 20s)` then immediately
  `evaluateAll` — it can return during the first batch and read 0 buttons during
  the skeleton swap. Post-failure page snapshots show the healed 6-button grid,
  contradicting the `received 0` assertion.
- Evidence: re-run A (chromium, `--workers=1`): `capacitor-cart.spec.ts:142`,
  `cart-persistence.spec.ts:16`, `cart-persistence.spec.ts:93` still fail;
  `cart-persistence.spec.ts:125` passes alone (pure load flake).
- Next: make `useMenu` resolve categories + items in one pass (or don't refetch
  on `categoryMap` change); make the helper wait for a stable count
  (`expect.poll`) instead of first-button-then-read.

## T-035 — `.env` `SUPABASE_DB_URL` unreachable (OPEN, note)

- While wiring direct-DB verification: `.env` `SUPABASE_DB_URL` points at the
  **aws-1** pooler with user `postgres.xflxiilggdxwikndxnwq` — the server replies
  `tenant/user not found`; `db.<ref>.supabase.co` does not resolve (ENOTFOUND).
- Working path: the **aws-0** pooler `:5432` recorded in `supabase/.temp/pooler-url`.
- App runtime is unaffected (uses Supabase JS over REST, not this URL); this only
  bites direct-DB tooling/scripts. Update or delete the stale URL.

---

## Verification Status (2026-09-18)

- Unit (`npm run test`): **1179 passed / 12 skipped (96 files)**, 0 failures.
- Lint (`npm run lint`): **0 errors / 23 warnings**.
- Build (`npm run build`): **Next.js 16 Turbopack, exit 0**.
- T-018 E2E file (`batch-posthoc-merge.spec.ts --project=e2e-src --workers=1`): **6/6 passed**
  — re-confirmed this verification pass (was a run-5 failure at 4 workers; flake).
- Full E2E suite (4 workers, post-T-032): **40 passed / 8 failed / 5 did not run (5.0m)**
  — first single-run summary ever captured. Failures classified under T-021/T-033/T-034.
- Isolated re-runs (`--workers=1`): cart specs **3 failed / 3 passed**;
  `batch-posthoc-merge` **6/6 passed**; COD pair **2/2 passed** (+ sweep-14 fail → T-033).
- DB state on xflx after runs: 6/6 E2E menu items available, 3 E2E categories,
  `restaurant_settings` online with gates open, 2 E2E orders leftover, 0 riders/batches.
- Uncommitted: `playwright.config.ts`, `supabase/config.toml`,
  `src/tests/e2e/global-setup.ts`, `KNOWN-BUGS.md`.
