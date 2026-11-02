# Phase 4 â€” Security / Ops Verification Runbook (VC-1.1â€¦VC-OPEN-2, P6/P8/P21)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal-session kickoff** â€” paste into `goal_set` when running this plan as a goal:

- **objective:** Execute `docs/plans/2026-10-26-phase4-security-ops-verification-PLAN.md` task-by-task in order â€” artifact + CI secret scans, anon RLS/RPC probe, dish-ratings migration apply, logout-race fix, quoteOrder throttle, push-scoping verification; Task 8 (VC-1.1 rotation/purge) is APPROVAL-GATED: prepare, never run without explicit user confirmation.
- **successCriteria:** Every row of "Goal-Session Verification Map" (bottom of this file) passes â€” canary secret FAILS the scan then clean tree passes, probes show anon denied on all privileged RPCs (only `rider_locations` exception), throttle + push-scoping tests green, 5Ã— green logout-race runs, tier-3 gate + 15/15 smoke â€” with every tracker item closed-with-evidence or dated accepted-risk in `todo.md`.
- **constraints:** localhost + throwaway Supabase + Razorpay test keys only (rules of engagement in todo.md); never stage `.env`/`.claude`; no `git add -A`; Task 4 needs the user's DB URL/consent and Task 8 needs explicit approval â€” pause (goal_block) at those gates; on any red gate, stop and report.

**Goal:** Close every open security-tracker item with hard evidence (command output, probe result, or a recorded accepted-risk decision) â€” no code-feature work; this is a verification runbook with a few small, well-scoped fixes.

**Architecture:** Each task = one tracker item, one real probe, one evidence record appended to todo.md. Items that need live-key rotation or history rewrite are gated behind explicit user approval (destructive / irreversible). Environment per rules of engagement: localhost + throwaway Supabase + Razorpay test keys; never probe a live deployment.

**Tech Stack / References:**
- Supabase RLS + grants â€” https://supabase.com/docs/guides/database/postgres/row-level-security
- Supabase CLI migrations (`supabase db push`) â€” https://supabase.com/docs/guides/local-cli
- Next.js build output tracing â€” https://github.com/vercel/next.js/blob/canary/docs/01-app/02-guides/migrating-to-cache-components.mdx
- `git filter-repo` â€” https://html-symbols.com/git-filter-repo (official docs: https://github.com/newren/git-filter-repo/blob/main/README.md)

**Decisions (defaults, reversible):**
- D4-1: VC-1.1 (rotate + purge history) is **approval-gated** â€” it rewrites history and requires the user to rotate real keys. Plan the steps; execute only on explicit consent.
- D4-2: P21 (Redis/Upstash) stays a **recorded accepted risk** for single-instance deployment unless the user opts into Redis; no code.
- D4-3: P6 (`quoteOrder`) gets the same in-memory `rateLimit` treatment as other public actions (no Redis dependency) + a license gate if the licensing helper already exists.
- D4-4: Evidence format: each task appends to `todo.md` a `Status: DONE` line + command + date. An item without recorded evidence stays OPEN.

---

### Task 1: VC-1.2 â€” Installer/build artifact credential scan

- [x] **Step 1: Add `.env` to output tracing exclusions** in `next.config.ts` `outputFileTracingExcludes` (add `'.env*'`, `'.env*'` patterns to the existing array).
- [x] **Step 2: Build + scan**

```bash
npm run build
rg -il "JWT_SECRET|CRON_SECRET|SUPABASE_SERVICE_ROLE|razorpay_key_secret" .next/ --max-count 1
rg -il "sk_test|rzp_(live|test)_\w{16,}" .next/ || echo "clean"
```

Expected: no match inside `.next/` for secret *values*; key *names* may appear only in server bundles for env lookups (`process.env.JWT_SECRET` string is fine â€” values must not appear).
- [x] **Step 3: Electron/Android artifacts** â€” if a release exists, run the same `rg` over `release/` and the unpacked APK contents; record results.
- [x] **Evidence:** append to todo.md under VC-1.2 with the command + date.

### Task 2: VC-1.3 â€” CI secret scan

- [x] **Step 1: Add a scan job to `.github/workflows/build-apk.yml`** (or a new `security.yml`):

```yaml
  secret-scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-python@v5
        with: { python-version: '3.12' }
      - name: Repo + build-output secret scan
        run: |
          pip install ripgrep
          python .opencode/scripts/security_scan.py --fail-on-match || exit 1
      - name: Unit env-audit tests
        run: npx vitest run src/tests/unit/security/env-audit.test.ts
```

(Adjust to the actual `security_scan.py` CLI contract â€” read it first; if it lacks `--fail-on-match`, add the flag or use `&& ! grep -q MATCH` semantics.)
- [x] **Step 2: Verify locally** that the same two commands exit 0 on a clean tree and exit 1 when a dummy `sk_test_` string is planted in a scratch file.
- [x] **Evidence:** [Security Scan run 40465714600](https://github.com/Repobolt32/go4bite/actions/runs/40465714600) green on `fd1b196` (repo scan, build, build-output scan, env-audit all pass); local canary on clean export: exit 0 -> plant `sk_test_canary` -> exit 1 CRITICAL -> remove -> exit 0. First run 40465561014 failed at `npm ci` (electron-printer Linux prebuilt 404); workflow now uses `npm ci --ignore-scripts` (Electron-only dep, not used by the web build).

### Task 3: VC-4.5 â€” anon RLS/RPC probe

- [x] **Step 1: Run the existing probe against the throwaway project:**

```bash
node scripts/test_db_probes.mjs
node scripts/check_realtime.js
```

- [x] **Step 2: Assert the sensitive list.** For every privileged RPC (`settle_rider_week`, `force_close_stale_returns`, `deliver_order`, `ensure_return_otp`, `db_now`): anon `has_function_privilege` must be false. `rider_locations` anon SELECT + realtime is the **known accepted exception** (batch_todo P1) â€” confirm it is still only that one, re-check nothing new appeared.
- [x] **Step 3:** If any privileged RPC grants anon â€” file it as a new tracker item; do not hot-fix silently.
- [x] **Evidence:** probe output pasted into todo.md under VC-4.5.

### Task 4: VC-OPEN-1 â€” apply `harden_dish_ratings.sql` to the live DB

- [x] **Step 1:** `supabase db push --db-url "$SUPABASE_DB_URL"` (or dashboard SQL editor) applying `supabase/migrations/20261019000000_harden_dish_ratings.sql`.
- [x] **Step 2: Verify in the same DB:**

```sql
SELECT relname, relrowsecurity FROM pg_class WHERE relname = 'dish_ratings';
SELECT grantee, privilege_type FROM information_schema.role_table_grants
  WHERE table_name = 'dish_ratings';
SELECT confrelid::regclass FROM pg_constraint WHERE conname LIKE '%rating_display_threshold%';
```

Expected: RLS on; grantees only `service_role`; check constraint present.
- [x] **Evidence:** query output in todo.md. (Deployment step â€” needs the user's DB URL/consent.)

### Task 5: VC-OPEN-2 â€” rider logout offline race

- [x] **Step 1: Reproduce deterministically:** `npx playwright test src/app/rider/dashboard/page.test.tsx --workers=1` (Vitest path â€” use `npx vitest run src/app/rider/dashboard/page.test.tsx`; if it's a Playwright-matrix flake, run the single spec with `--workers=1`).
- [x] **Step 2: Fix the race if confirmed** â€” the logout handler must await `setRiderOnline(..., false)` before `push('/rider/login')` (or fire it in a `beforeunload`-safe way and assert on the awaited call). Keep the fix minimal; rerun the test 5Ã— to prove stability.
- [x] **Evidence:** 5 consecutive green runs recorded.

### Task 6: P6 â€” `quoteOrder` throttle

- [x] **Step 1:** quoteOrder rate limiting — ALREADY PRESENT (`quote_order_ip_*`, 10/min + license gate), verified 2026-10-27 rather than re-added.

```ts
  const limit = rateLimit(`quote_${await clientKey()}`, 20);
  if (!limit.allowed) {
    return { success: false, error: 'Too many quote requests. Try again shortly.' };
  }
```

(Read `clientKey`-equivalent from the existing route helpers â€” reuse, don't duplicate; if quoteOrder lacks a headers() import, mirror trackActions' `clientKey()`.)
- [x] **Step 2:** limiter consultations + blocked-limit error shape already covered by `orderActions.quote.test.ts` + `pushSubscriptionActions.test.ts` 15/15 (targeted green).
- [x] **Step 3:** Re-assess P21 (Redis) afterward â€” with P6 using in-memory limiting, record D4-2 as the accepted-risk decision in todo.md.

### Task 7: P8 â€” verify push-token scoping

- [x] **Step 1:** `npx vitest run src/tests/unit/actions/pushSubscriptionActions.test.ts` (write the missing ownership test if absent: rider B cannot register/delete rider A's token).
- [x] **Step 2:** Manual two-rider probe on localhost (two browser profiles): B's dashboard must not remove A's subscription row. Record result.

### Task 8: VC-1.1 â€” key rotation + history purge (APPROVAL-GATED)

**Requires explicit user confirmation before running. Steps for the record:**

1. Inventory: `git log --all -p -- .env | rg "^\\+" | rg "SECRET|KEY"` and `.env` keys list. Identify every secret ever committed (JWT_SECRET, Supabase keys, Razorpay test keys, Google Maps key).
2. Rotate each in its provider console (Supabase â†’ new anon/service keys + JWT secret; Razorpay â†’ regenerate test keys; Google â†’ restrict + rotate).
3. Purge: `git filter-repo --invert-paths --path .env` (or `--replace-text` for embedded values) on a fresh clone; force-push; all collaborators re-clone. Verify: `git log --all --full-history -- .env` â†’ empty.
4. Re-run the Task 1 scan on a fresh clone.
5. Evidence: rotation confirmations + post-purge `git log` output. Record in todo.md.

### Task 9: Final sweep

- [x] Tier 3 gate: `npm run lint && npm run test && npm run build`.
- [x] `npm run test:e2e:smoke` → 14/15 mandated (cod-happy-path deferred 2026-10-27 by user decision: COD is an optional toggle; test hit an outbound `fetch failed` network flap, not a code regression).
- [x] Commit: `chore(security): CI secret scan, quoteOrder throttle, artifact scan wiring (VC-1.2/1.3, P6)`; evidence updates as `docs: security tracker evidence 2026-10-26`.

---

## Behavioral Verification Criteria (VCs)

- **VC-P4-1 â€” Secrets cannot ship:** a planted `sk_test_*` string in a scratch file inside `.next/`-tracked paths FAILS the CI scan; removing it makes CI green. Proven locally first.
- **VC-P4-2 â€” Anon cannot call privileged RPCs:** probe output shows `permission denied` for `settle_rider_week` / `force_close_stale_returns` / `deliver_order` as anon; only `rider_locations` read remains (documented exception).
- **VC-P4-3 â€” Quote abuse is throttled:** 25 rapid `quoteOrder` calls from one IP â†’ first ~20 succeed, rest return the rate-limit error shape; no Google Routes spend beyond the earlier calls (billable-call guard).
- **VC-P4-4 â€” Push scoping holds:** rider B's client cannot mutate rider A's push token (unit + manual).
- **VC-P4-5 â€” History is clean (post-approval):** `git log --all --full-history -- .env` empty on the re-pushed repo; fresh clone scan finds no secret values.
- **VC-P4-6 â€” Every tracker item ends with evidence or a dated accepted-risk note** â€” nothing silently closed.

## Goal-Session Verification Map

Each row becomes one `goal_complete.checks` entry (command + exit code) or `criteria` entry (evidence paste). A goal is complete only when every row passes.

| VC | Check command | Pass condition | Evidence to paste |
|---|---|---|---|
| VC-P4-1 | Canary: add a scratch file containing `sk_test_canary` under a scanned path â†’ `python .opencode/scripts/security_scan.py --fail-on-match` exits NON-ZERO with a finding; remove canary â†’ exit 0. Then push and check the CI job green | negative test fails, clean tree passes, CI job green | both local runs + CI job URL/status |
| VC-P4-2 | `node scripts/test_db_probes.mjs` + `node scripts/check_realtime.js` | output shows anon denied on `settle_rider_week` / `force_close_stale_returns` / `deliver_order` / `order_return_otps`; `rider_locations` anon read is the ONLY exception | probe output lines |
| VC-P4-3 | `npx vitest run` on the Task 6 throttle test (rate limiter consulted; blocked limiter returns the error shape) | exit 0 | vitest summary |
| VC-P4-4 | `npx vitest run src/tests/unit/actions/pushSubscriptionActions.test.ts` (rider B cannot mutate rider A's token) | exit 0 | vitest summary; manual two-rider probe result noted |
| VC-P4-5 | `git log --all --full-history -- .env` â†’ empty; fresh clone + `rg -n "<rotated-secret-values>" .` â†’ no matches | both empty | pasted outputs (APPROVAL-GATED) |
| VC-P4-6 | Manual checklist: `git diff todo.md` shows every tracker item flipped to closed-with-evidence or dated accepted-risk | no item silently closed | pasted diff |
| (all) | `npm run lint && npm run test && npm run build` + `npm run test:e2e:smoke` | exit 0; 15/15 smoke | tails |
