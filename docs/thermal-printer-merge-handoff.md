# Thermal-Printer Branch — Merge Handoff (2026-10-09)

Status: **NOT merged.** Conflicts exist with `master`. This doc captures everything known so next session can resolve and merge without re-discovery.

## Branch facts

- Branch: `thermal-printer` @ `6d10065`
- Checked out in worktree: `.worktrees/thermal-printer` (HEAD matches branch tip — **cannot checkout in main tree**; `git checkout thermal-printer` fails with "already used by worktree")
- Divergence from merge-base `175a9cf`: master **+10**, thermal-printer **+8** (`git rev-list --left-right --count master...thermal-printer` → `10 8`)
- **Uncommitted in worktree** (pre-existing, untouched by us):
  - `M docs/superpowers/plans/2026-10-09-thermal-printer-pos.md`
  - `M scripts/apply_migrations.mjs`
- Remote: branch **not pushed** (no `origin/thermal-printer`)

## The 8 commits (what the feature is)

```
6d10065 chore(infra): exclude build artifacts + sibling worktrees from vitest scan
3d2112f fix(print): guard nullable created_at in PrintDTO
df8e0e7 feat(print): Electron printer-IP settings panel with test print
5526b17 feat(print): Print Bill button on ready + out-for-delivery order cards
2f71080 feat(print): client print bridge + auto-print KOT on order accept (dashboard + bell)
19ae36b feat(print): Electron ESC/POS engine — KOT + bill builders, TCP print IPC, print-config store
db5ecd3 feat(print): getOrderForPrint server action + shared PrintDTO
d6c6d8b feat(settings): GST breakup toggle for printed bills (tax_enabled on restaurant_profile)
```

Scope: 30 files, +1178/−32. New surface:
- `electron/printer/*` (bill, billMath, format, kot, printReceipt), `electron/preload.js` IPC +4
- `src/app/actions/printActions.ts` (+test), `src/lib/printing/client.ts` (+test)
- `src/components/admin/PrinterSettingsPanel.tsx` (+test), `RestaurantInfoForm` GST toggle (+test)
- `OrderCard` Print Bill button, `OwnerDashboardClient` + `admin/layout` auto-KOT on accept
- Migration `20261009000000_restaurant_profile_tax_enabled.sql` (tax_enabled on restaurant_profile)
- Dep: `node-thermal-printer@^4.6.1`; electron-builder `files` += `electron/printer/**/*`
- `vitest.config.ts` excludes += `.worktrees/`, `release/`, `.next*/`

## Merge conflicts with master (3 files, verified via `git merge-tree --write-tree`)

| File | Cause | Resolution |
|------|-------|------------|
| `package.json` | master bumped `next ^16.3.8`, `@capacitor/core/android ^6.2.2`, `electron ^42.11.12`; thermal adds `node-thermal-printer ^4.6.1` + `electron/printer/**/*` in `build.files` | **Union:** take master's version bumps + add thermal's two lines |
| `package-lock.json` | both sides changed | **Do not hand-merge** — resolve `package.json` first, then `npm install` to regenerate |
| `src/components/owner/OrderCard.tsx` | master type-calmed badges/chips/buttons (−44/+44 style edit); thermal added Print Bill button (+80/−28) | Keep master's calm styling; re-apply thermal's Print-Bill button + `PrintDTO` wiring on top |

Auto-merges clean (no manual work expected): `src/app/admin/layout.tsx`, `src/components/owner/OwnerDashboardClient.tsx`, `vitest.config.ts` (both sides added the same vitest excludes — take union if any drift).

## Branch-side verification status

- **Not re-verified this session.** Lint/tests were never run on `thermal-printer` (worktree checkout blocked the attempt).
- Branch includes its own tests: `printActions`, `electronPrint`, `printing/client`, `PrinterSettingsPanel`, `OrderCard`, `OwnerDashboardClient`, `RestaurantInfoForm`, `restaurantProfileActions` — all should be run after merge.
- `git status` in worktree shows only the 2 uncommitted files above; branch tip itself is clean.

## Merge plan (next session, in order)

1. Settle worktree uncommitted files first (`docs/superpowers/plans/2026-10-09-thermal-printer-pos.md`, `scripts/apply_migrations.mjs`) — commit, stash, or discard; **do not lose them silently**.
2. From main tree on `master`: `git merge thermal-printer`.
3. Resolve the 3 conflicts per table above. For `package-lock.json`: `npm install` after `package.json` is resolved (expect `node-thermal-printer` + already-bumped next/capacitor/electron).
4. Sanity: `npm run lint` → `npm run test` → `npm run build`; ensure thermal's print tests + master's security/type-calming tests all pass together.
5. Apply the migration (`tax_enabled`) to any deployment that will use GST print.
6. Push `master` (and push `thermal-printer` for history if desired).
7. Cleanup: remove or keep `.worktrees/thermal-printer` per worktree policy.

## Risks / notes

- Master's type-calming gate (`src/tests/unit/type-calming-gate.test.ts`) bans `font-black`/ultra-wide tracking — if thermal's Print Bill button introduced those classes it will fail post-merge; fix styling to master's calm tokens if so.
- `node-thermal-printer` is a new runtime dep — re-run `npm audit` after merge (expect no new criticals; currently master tree is 0 critical).
- SEC-7 (no Electron `.env` bundling distribution) still applies to any installer that would ship the printer panel.
- Security fixes on master (cronAuth, orders guard, rider pw floor) do not touch print code — no interaction expected.
