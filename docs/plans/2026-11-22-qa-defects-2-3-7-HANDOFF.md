# QA Defects #2 / #3 / #7 — Session Handoff

**Date:** 2026-11-22
**Plan file:** `docs/MANUAL-TEST-PLAN.md` — see the **Remediation Plan — QA Defects #2, #3, #7** section (starts around line 669). It is a lean record: decisions, task cards, verification, status. The full step-by-step TDD code lives in the task briefs.
**Branch:** `fix/qa-defects-2-3-7` (created from `main` at `d47f1f4`)
**State:** Tasks 1–4 complete. Final whole-branch review + manual retests pending.

## What is in the plan file

The plan file is the SDD implementation plan and the QA defect log. It contains:

- Defect log with #2 (DLV-003 GPS-denied proof), #3 (STM-001/002/003/006/007 settlements UI), #7 (LIF-017 stale pending row).
- Resolved product calls and acceptance behavior.
- Four lean task cards with exact files, tests, and commit messages; the full failing-test and implementation code is in `.superpowers/sdd/MANUAL-TEST-PLAN/task-N-brief.md` (authoritative for execution).
- Final verification and post-fix manual retests.

## Completed

### Task 1 / defect #2 — fail closed on a stale rider fix

**Commits:**

- `c5089d9` `fix: fail closed on stale rider location at delivery`
- `e5a0ee8` `test: seed fresh rider location timestamps for delivery proof`

**Behavior:** `markOrderAsDeliveredRider` now requires `riders.location_updated_at` to be present and no older than `DELIVERY_LOCATION_MAX_AGE_MS = 60_000`. Stale or missing timestamps return exactly `Delivery proof missing: rider location unavailable` before the coordinate check and before `deliver_order`. The owner override path is unchanged.

**Verification:**

```powershell
npx vitest run src/tests/unit/actions/riderActions.test.ts src/tests/unit/security/vc-5.2-delivery-proof.test.ts src/tests/unit/actions/orderLifecycle.test.ts
```

Result: 3 files / 188 tests passed.

The E2E expectation in `src/tests/e2e/rider-gps-refresh.spec.ts` was updated to expect only `/rider location unavailable/i`, but the E2E suite was not executed (needs the dedicated test Supabase).

**Rulings made:**

- Kept app-clock `Date.now()`; did not add a `db_now()` RPC. The 60 s window absorbs normal app/DB skew, and the extra round-trip adds a failure mode.
- Expanded Task 1 from three files to five because two sibling test fixtures (`vc-5.2-delivery-proof.test.ts`, `orderLifecycle.test.ts`) lacked `location_updated_at` and were invalid under fail-closed.

**Deferred minors for final review triage:**

- No boundary test at exactly 60 s / 60 s + 1 ms.
- No malformed-timestamp test.
- Future timestamps always pass (negative age).

## Pending

| Task | Defect | Brief | State |
|---|---|---|---|
| Task 2 | #3 settlements wiring | `.superpowers/sdd/MANUAL-TEST-PLAN/task-2-brief.md` | complete — `f82ff41` |
| Task 3 | #7 stale pending row | `.superpowers/sdd/MANUAL-TEST-PLAN/task-3-brief.md` | complete — `b43c5eb` |
| Task 4 | QA plan status/expectation updates | `.superpowers/sdd/MANUAL-TEST-PLAN/task-4-brief.md` | complete — `19fabe6` |
| Final | verification + whole-branch review | plan's **Final verification** section | verification green; review pending |

## Next-session start

1. Open the SDD ledger: `.superpowers/sdd/MANUAL-TEST-PLAN/progress.md`. Tasks 1–4 are complete; do not re-dispatch them.
2. Run the final whole-branch review, then the post-fix manual retests in the plan.
3. Briefs and stripped SDD scripts are in `.superpowers/sdd/MANUAL-TEST-PLAN/` (git-ignored scratch). If WSL `/tmp` was cleared, use the copies there.
4. Final verification (last run 2026-11-22: lint 0 errors, 3 suites / 133 tests green, static gates green, build green):

```powershell
npm run lint
npx vitest run src/tests/unit/actions/riderActions.test.ts src/tests/unit/components/admin/SettlementsPage.test.tsx src/tests/unit/components/owner/OwnerDashboardClient.test.tsx
npm run verify:static
npm run build
```

## Worktree cautions

- The worktree is dirty with many unrelated prior-session changes. Never `git add -A`; stage only the files named by the current task.
- `docs/MANUAL-TEST-PLAN.md` and this handoff are committed on the branch (Tasks 4 commit `19fabe6`).
- Do not revert or reformat unrelated modified files, especially `ownerActions.ts`, `riderActions.ts`, `auth.ts`, `license.ts`, `useCart.ts`, migrations, or the new `src/lib/refundRecovery.ts`.
- **Resolved tree issue:** `src/lib/refundRecovery.ts` and its 4 call-site/test edits were committed as `669c3cc` (`refactor: extract runRefundRecovery into lib/refundRecovery`), so the branch tip is self-contained.
- Work only on `fix/qa-defects-2-3-7`, not `main`.
