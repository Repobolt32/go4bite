# TODO

> Handoff doc. Worktree vs main-branch split and merge plan for the 2026-10-18 plan batch.

---

## 2026-10-18 plan batch — worktree / main split + merge plan

### Plan locations (all under `docs/plans/`)

SPECs (requirements; read-only reference):
- `docs/plans/2026-10-18-menu-ratings-misc-SPEC.md` — Parts A/B/C/D
- `docs/plans/2026-10-18-order-lifecycle-hardening-SPEC.md`

Implementation plans:
- **printer-wired** (SPEC Part D) — `docs/plans/2026-10-18-printer-wired-PLAN.md` ![✅](image.bmp)
- **next-payout-date** (SPEC Part C) — `docs/plans/2026-10-18-next-payout-date-PLAN.md`
- **dish-ratings** (SPEC Part A) — `docs/plans/2026-10-18-dish-ratings-PLAN.md`
- **veg-flag** (SPEC Part B) — `docs/plans/2026-10-18-veg-flag-PLAN.md`
- **order-lifecycle-hardening** — `docs/plans/2026-10-18-order-lifecycle-hardening-PLAN.md`

Absolute paths (workspace root `E:\desktop\go4bite\go4bite-code\`):
- `E:\desktop\go4bite\go4bite-code\docs\plans\2026-10-18-printer-wired-PLAN.md`
- `E:\desktop\go4bite\go4bite-code\docs\plans\2026-10-18-next-payout-date-PLAN.md`
- `E:\desktop\go4bite\go4bite-code\docs\plans\2026-10-18-dish-ratings-PLAN.md`
- `E:\desktop\go4bite\go4bite-code\docs\plans\2026-10-18-veg-flag-PLAN.md`
- `E:\desktop\go4bite\go4bite-code\docs\plans\2026-10-18-order-lifecycle-hardening-PLAN.md`

| Plan | Spec | Notes |
|---|---|---|
| printer-wired | menu-ratings-misc SPEC Part D | isolated |
| next-payout-date | menu-ratings-misc SPEC Part C | isolated |
| dish-ratings | menu-ratings-misc SPEC Part A | coupled (menu UI + migrations) |
| veg-flag | menu-ratings-misc SPEC Part B | coupled (menu UI + adminActions) |
| order-lifecycle-hardening | order-lifecycle-hardening SPEC | coupled hub (adminActions + migrations) |

`2026-10-18-billing-followups-PLAN.md` is already committed in HEAD on `feat/billing-followups` — OUT of this batch.

### Decision: worktree only what has ZERO file overlap

The specs claim all parts are independent. They are not. Real overlaps:

| File / resource | Plans that touch it |
|---|---|
| `supabase/migrations/20261018000000_*` + `...000100_*` | dish-ratings AND order-lifecycle (identical timestamps) |
| `scripts/apply_migrations.mjs` (files array) | dish-ratings AND order-lifecycle |
| `src/components/MenuItemCard.tsx`, `MenuView.tsx`, `src/app/page.tsx` | veg-flag AND dish-ratings |
| `src/app/actions/adminActions.ts` | veg-flag AND order-lifecycle |
| `.env.example` | next-payout AND order-lifecycle (different regions -> auto-merges) |

**Partition:**

| Plan | Where | Why |
|---|---|---|
| printer-wired | **worktree** `feat/printer-wired` | `electron/*`, `PrinterSettingsPanel`, `package.json`, `KNOWN-BUGS.md` — overlap with nothing |
| next-payout-date | **worktree** `feat/next-payout-date` | `payout.ts`(new), `EarningsView.tsx`, `.env.example` — only benign `.env.example` overlap |
| order-lifecycle-hardening | **main** | hub: shares `adminActions.ts` (veg-flag) + migrations/`apply_migrations.mjs` (dish-ratings) |
| dish-ratings | **main** | shares menu UI files (veg-flag) + migrations (order-lifecycle) |
| veg-flag | **main** | shares menu UI files (dish-ratings) + `adminActions.ts` (order-lifecycle) |

printer-wired and next-payout-date do not overlap each other either -> two independent worktrees.

order-lifecycle looks isolated but its merge back into main would hit `adminActions.ts` and
`apply_migrations.mjs` unless it lands FIRST. Keep the coupled trio together on main.

### Pre-flight (before creating anything)

1. Commit the pending `electron/main.js` change (dev bell-test gating, ~line 315; printer-wired Task 2 edits lines 284-301 — different region, but commit first for a clean fork base).
2. Reband dish-ratings migrations (2-line plan edit) so they sort AFTER order-lifecycle's:
   - `20261018000000_create_dish_ratings.sql` -> `20261018000300_create_dish_ratings.sql`
   - `20261018000100_add_rating_threshold.sql` -> `20261018000400_add_rating_threshold.sql`
3. Fork both worktrees from that same base commit, then `npm install` in each:
   ```powershell
   git worktree add .worktrees/printer -b feat/printer-wired
   git worktree add .worktrees/payout  -b feat/next-payout-date
   ```
   (`.worktrees/` already exists and is git-ignored.)

### Merge plan

Do the main-branch trio in order, then merge the two worktrees:

1. **order-lifecycle-hardening** on main (owns migration band 000000-000200).
2. **dish-ratings** on main (rebased 000300/000400).
3. **veg-flag** on main.
4. `git merge --no-ff feat/printer-wired` -> clean (no shared files).
5. `git merge --no-ff feat/next-payout-date` -> at most one trivial `.env.example` hunk (keep both sides).

Why: landing the hub first means dish-ratings/veg-flag are built on merged code, so
`adminActions.ts` and `apply_migrations.mjs` never conflict. Doing them before the worktree
merges keeps `.env.example` and `apply_migrations.mjs` single-writer.

Only unavoidable conflict: a one-hunk `.env.example` resolve at step 5.

### Reminders

- No subagents — single implementer runs sequentially regardless of worktrees.
- Each worktree is a full checkout sharing one `.git`; `npm install` per worktree; give dev servers different ports.
- `runnerCoverage.test.ts` requires every new migration appended to `scripts/apply_migrations.mjs` in chronological order.
- `billing-followups-PLAN.md` is already committed on the current branch, outside this batch.
