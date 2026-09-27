# TASK 4: Cleanup — unused hero PNGs + doc domain placeholders

> **Goal workflow task file.** Execute independently. Source plan: `../2026-09-14-delivery-todp-implementation.md` (context/reference only — this file is self-contained).

**Objective:** Delete 9 unused hero PNGs (⚠️ CONSENT-GATED) and replace live-doc domain references with `<DEPLOY-DOMAIN>` placeholders.

**Prerequisite:** Tasks 0-3 complete.

**Verification criteria (ALL must hold to mark this task complete):**
1. ⚠️ CONSENT on record: the 9 PNG deletions happened only after the executor listed the exact filenames and the user confirmed IN THIS SESSION — quote the confirmation. NO consent = task PARTIAL, skip deletion.
2. `Test-Path public/hero-dish-isolated-pure.png` → True (the USED image is kept).
3. `Test-Path public/hero-bg-abstract.png` → False (deleted), same for the other 8 listed files.
4. `rg -l "hero-bg-abstract|hero-bg-ambient|hero-bg\.png|hero-dish-final-authentic|hero-dish-transparent|hero-dish-user-final|hero-dish\.png|hero-feast-bg|hero-feast-v2" src/ electron/` → no matches (nothing referenced the deleted files).
5. `rg -n "goodrest-claude.vercel.app" docs/VERCEL-DEPLOY-REPORT.md docs/superpowers/goals/goal-02-origins.md` → no matches.
6. Full gate green: `npm run lint && npm run build && npm run test`.
7. `git status` clean; exactly ONE new commit ("chore(cleanup): ...").

**Evidence to record:**
- User consent message (quote it verbatim)
- Test-Path outputs for kept + one deleted file
- rg outputs
- `git log --oneline -3`

---
## Phase 4: Cleanup

### Task 4.1: Delete 9 unused hero PNGs âš ï¸ CONSENT REQUIRED

**Files:**
- Delete (9 files, ALL require explicit user consent â€” list shown first):
  - `public/hero-bg-abstract.png`
  - `public/hero-bg-ambient.png`
  - `public/hero-bg.png`
  - `public/hero-dish-final-authentic.png`
  - `public/hero-dish-transparent.png`
  - `public/hero-dish-user-final.png`
  - `public/hero-dish.png`
  - `public/hero-feast-bg.png`
  - `public/hero-feast-v2.png`
- KEEP: `public/hero-dish-isolated-pure.png` (used at `src/components/Hero.tsx:154`)

- [ ] **Step 1: Re-verify usage before asking**

Run: `rg -l "hero-bg-abstract|hero-bg-ambient|hero-bg\.png|hero-dish-final-authentic|hero-dish-transparent|hero-dish-user-final|hero-dish\.png|hero-feast-bg|hero-feast-v2" src/ electron/`
Expected: no matches. If ANY match appears, remove that file from the deletion list.

- [ ] **Step 2: Present the list and get consent**

Show the user the 9 filenames above and ask: "Confirm deletion of these 9 unused hero images? `hero-dish-isolated-pure.png` is kept."

- [ ] **Step 3: Delete after explicit confirmation**

```powershell
git rm public/hero-bg-abstract.png public/hero-bg-ambient.png public/hero-bg.png public/hero-dish-final-authentic.png public/hero-dish-transparent.png public/hero-dish-user-final.png public/hero-dish.png public/hero-feast-bg.png public/hero-feast-v2.png
```

- [ ] **Step 4: Verify**

Run: `npm run build && npx vitest run src/tests/unit`
Expected: green. `public/hero-dish-isolated-pure.png` still present (`Test-Path public/hero-dish-isolated-pure.png` â†’ True).

### Task 4.2: Domain placeholders in live docs

**Files:**
- Modify: `docs/VERCEL-DEPLOY-REPORT.md`
- Modify: `docs/superpowers/goals/goal-02-origins.md`

(Historical specs/plans keep their original text â€” do NOT edit historical records.)

- [ ] **Step 1: Replace live-domain references**

In both files, replace every occurrence of `goodrest-claude.vercel.app` with `<DEPLOY-DOMAIN>.vercel.app`.

Run: `rg -n "goodrest-claude.vercel.app" docs/`
Expected: matches only in historical spec/plan files (leave those). The two files above must show none.

- [ ] **Step 2: Verify + commit phase**

Run: `npm run lint && npm run build && npm run test`
Expected: all pass.

```powershell
git add -A
git commit -m "chore(cleanup): remove unused hero images, placeholder live-doc domains"
```

---


