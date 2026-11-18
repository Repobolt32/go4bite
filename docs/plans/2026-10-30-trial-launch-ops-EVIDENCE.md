# Trial-Launch Ops — Evidence Log

Plan: `docs/plans/2026-10-30-trial-launch-ops-PLAN.md`
Format: `Task | Gate | command | observed | PASS|FAIL`

Tree state at Task 2 scan: `HEAD 850e2c4`, `git status --porcelain` empty.

## Task 2 — VC-1.1 read-only history evidence scan (2026-11-18)

| Task | Gate | Command | Observed | Verdict |
|------|------|---------|----------|---------|
| 2 | O2a | `(git log --all --oneline -- .env .env.local onboarding release \| Measure-Object).Count` | `0` | PASS |
| 2 | O2b | scan file (`$env:TEMP\vc11-scan.txt`) grepped for `:(\.env\|onboarding/\|release/\|\.next/)` | 858 raw hits; **all** are `.env.example` (template file, whitelisted by plan Step 1 "Expected"). Leak paths: `0` | PASS (classified) |
| 2 | O2c | `git grep -n -E "(sk_live_\|rzp_live_\|service_role\|eyJhbGciOi)"` value classification | 167 raw hits: 160 `service_role` = SQL/RLS policy references + test assertions; 6 `rzp_live_` = source prefix-detection logic (9 chars) and fake fixtures (`rzp_live_xyz12`, `rzp_live_new`); 1 `eyJhbGciOi` = synthetic JWT fixture in `clone-lib.test.mjs`. Live-looking values: `0` | PASS (classified) |
| 2 | O2d | decision | `clean; rotation only` — no purge, no `git filter-repo` | PASS |
| 2 | extra | local-only checkpoint audit: `git show feb1913b:vercel-prod.env` (values classified, never printed) | Commit `feb1913` "untracked files on cline checkpoint" reachable only via `refs/cline/checkpoints/1791803536734_w1170/2`; no branch or remote contains it. All secret values are empty strings; only non-empty long value is `VERCEL_OIDC_TOKEN`, expired `2026-10-11T01:16:54Z` (iat 2026-10-10, 12h lifetime) | PASS (no live value) |
| 2 | extra | `git show HEAD:.env.example` value classification | `env-example-live-values=0` | PASS |

Conclusion: history carries key **names** only (source/docs/tests), never live values. Rotation-only path confirmed; VC-1.1 purge is not required from this evidence.

## Task 1 — clean tree, version `0.2.0`, annotated tag (2026-11-18)

Version commit: `1f8bf31` (`chore(release): v0.2.0; close verified rider-dashboard items`). Note: `todo.md`, the readiness spec, and both plan files were already tracked from earlier commits; this commit carries `package.json`/`package-lock.json` (`0.1.0 → 0.2.0`) and the tracker close-out.

| Task | Gate | Command | Observed | Verdict |
|------|------|---------|----------|---------|
| 1 | O1a | `git for-each-ref refs/tags/v0.2.0 --format='%(objecttype)'` | `tag` (annotated) | PASS |
| 1 | O1b | `git rev-parse v0.2.0^{commit}` / `git rev-parse HEAD` / `git status --porcelain` | both `1f8bf31bb9088b4933c8caa053b61b3e4747aa49`; status `0` lines | PASS |
| 1 | O1c | `git show v0.2.0:package.json` version; `git ls-tree` spec + payout plan | `0.2.0`; `1`; `1` | PASS |
| 1 | Step 6 | `git describe --tags --exact-match HEAD` | `v0.2.0` | PASS |
| 1 | Step 7 | clone precondition (`git status --short` empty) | `0` lines | PASS (clone run `DEFERRED — clone not provisioned`) |
| 1 | O1d | this section, committed after the tag | recorded | PASS |

## Task 6 — close tracker and final release gate (2026-11-18)

| Task | Gate | Command | Observed | Verdict |
|------|------|---------|----------|---------|
| 6 | O6a | tracker vs evidence | rider-review items 1–3 marked FIXED (`3a42b19`/`435611d`, `151e539`, `c06da63`) and proven by the full suite below. Ops-plan T-items: T-10 done (tag), T-3 done (Task 5), P-7 implemented (`src/lib/riderPayout.ts` 30/40/12); T-1 deferred (domain); VC-1.1 scan clean but rotation record rows absent — stays open | PARTIAL (honest) |
| 6 | O6b | `git rev-list -n1 v0.2.0` / `git rev-parse HEAD` / `git status --porcelain` | tag `1f8bf31`; HEAD after this evidence commit is `HEAD ahead of v0.2.0 by 1 commit (docs evidence only)`; tag NOT moved (no owner approval); status clean | PASS (tag state explicit) |
| 6 | O6c | `npm run lint` | exit 0; 0 errors, 24 pre-existing warnings | PASS |
| 6 | O6c | `npm run verify:static` | exit 0; 13/13 static gates passed | PASS |
| 6 | O6c | `npm run test` | exit 0; 343 files / 3025 tests passed (235.7 s) | PASS |
| 6 | O6c | `npm run build` | exit 0; Next.js 16.3.8 production build, TypeScript clean | PASS |
| 6 | O6d | decision | NOT FULL PASS: Task 3 (O3a–O3e rotation records) has no evidence rows and Task 4 (domain) is deferred by owner. Tag `v0.2.0` is cut on a fully green gate; ops-plan close-out remains open | OPEN |

## Task 3 — key rotation record (owner/operator)

Rotation checkboxes in the plan are ticked (Supabase service role + DB password, Razorpay test key + webhook secret, FCM key, per-clone JWT/CRON/ADMIN, old cookies rejected, COD smoke passed), but the O3a–O3e evidence rows (build without live secret, old session rejected with timestamp, new login, money-path proof) were never recorded here. Owner needs to supply/confirm those values before VC-1.1 can be marked done.

## Task 4 — wildcard DNS / redirect (deferred by owner 2026-11-18)

Per owner instruction, domain plumbing is out of scope for this pass. O4a–O4f remain unchecked.

## Task 5 — T-3 require Electron for trial owner alerts (2026-11-18)

Implementation was already present in the tree (copy at `src/components/admin/OrderSettingsForm.tsx:120-123`; decision section at `docs/DEPLOY-CHECKLIST.md` §"Owner order alerts (2026-10-31)"). Gate re-run against a local dev server (`next dev`, `http://localhost:3000`), Playwright sign-in with `ADMIN_PASSWORD` from `.env`.

| Task | Gate | Command | Observed | Verdict |
|------|------|---------|----------|---------|
| 5 | O5a | `/admin/login` → `/admin/settings?tab=orders`, read rendered body text | exact sentence visible character-for-character: "Order alerts only fire while this dashboard is open or the Resto desktop app is running. Trials use the desktop app so the bell still rings with the tab closed." | PASS |
| 5 | O5b | same page, scan body for owner web-push/email claims | no such claim found | PASS |
| 5 | Step 3 | `npm run lint` | exit 0; 0 errors, 24 pre-existing warnings | PASS |
| 5 | note | copy renders as plain slate text, not the plan's amber warning box (`mt-2 ... amber-50`); gate is copy-only, so styling deviation not required to change | PASS |

## Task 6 — pending
