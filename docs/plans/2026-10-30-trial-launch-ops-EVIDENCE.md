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

## Task 1 — pending

## Task 3 — pending

## Task 4 — pending (domain plumbing; owner deferred)

## Task 5 — T-3 require Electron for trial owner alerts (2026-11-18)

Implementation was already present in the tree (copy at `src/components/admin/OrderSettingsForm.tsx:120-123`; decision section at `docs/DEPLOY-CHECKLIST.md` §"Owner order alerts (2026-10-31)"). Gate re-run against a local dev server (`next dev`, `http://localhost:3000`), Playwright sign-in with `ADMIN_PASSWORD` from `.env`.

| Task | Gate | Command | Observed | Verdict |
|------|------|---------|----------|---------|
| 5 | O5a | `/admin/login` → `/admin/settings?tab=orders`, read rendered body text | exact sentence visible character-for-character: "Order alerts only fire while this dashboard is open or the Resto desktop app is running. Trials use the desktop app so the bell still rings with the tab closed." | PASS |
| 5 | O5b | same page, scan body for owner web-push/email claims | no such claim found | PASS |
| 5 | Step 3 | `npm run lint` | exit 0; 0 errors, 24 pre-existing warnings | PASS |
| 5 | note | copy renders as plain slate text, not the plan's amber warning box (`mt-2 ... amber-50`); gate is copy-only, so styling deviation not required to change | PASS |

## Task 6 — pending
