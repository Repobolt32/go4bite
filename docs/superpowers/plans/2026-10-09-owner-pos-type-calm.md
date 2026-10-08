# Owner POS — Type Calming (Font Weight + Tracking) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Calm the shouting typography in the owner POS and admin shell — replace `font-black`/ultra-wide tracking with lighter weights and tighter tracking, nothing else.

**Architecture:** Pure className string swaps across 13 existing TSX files. No CSS files, no new tokens, no motion, no borders/shadows/radius/color/logic changes. A source-gate unit test (written first, red) locks the sweep in place.

**Tech Stack:** Next.js App Router, Tailwind v4 (CSS-first, class strings only), Vitest + node:fs source-gate test (same pattern as `src/tests/unit/template-drift.test.ts`).

## Global Constraints

- **Type mapping (the ONLY edits allowed):**
  - `font-black` → `font-semibold`
  - `tracking-widest` → `tracking-wide`
  - `tracking-wider` → `tracking-wide`
  - `tracking-[0.2em]` → `tracking-[0.08em]`
- `font-bold`, `font-medium`, `font-mono`, `uppercase`, all `text-[Npx]` sizes, all colors, all text content, all DOM structure: **unchanged**.
- **Zero edits to `*.css` files.** No `.glass-card` definition, no elevation/radius tokens, no motion/hover/transition work in this plan (deliberately deferred).
- Class name `glass-card` must remain untouched (E2E locators: `batch-posthoc-merge.spec.ts`, `search-offline-fixes.spec.ts`, `w2-w5-manual-verification.spec.ts`).
- Out of scope files: customer-facing components (`CheckoutSummary.tsx`, `src/app/track/**`) — `discount-offer.spec.ts:76` locates `[class*="font-black"][class*="text-primary"]` there. Also out: `CancelledOrdersClient.tsx`, `MenuManagementClient.tsx`, and everything else not listed below.
- No restaurant-specific literals (template rule). No `any`. Server code untouched.

**Scope file list (13 files — also the gate test's manifest):**

1. `src/components/owner/OwnerDashboardClient.tsx`
2. `src/components/owner/OrderCard.tsx`
3. `src/components/owner/PrepTimer.tsx`
4. `src/components/owner/RiderPanel.tsx`
5. `src/components/owner/RiderPayoutsPanel.tsx`
6. `src/components/owner/SettlementHistory.tsx`
7. `src/components/owner/PlanUsagePanel.tsx`
8. `src/components/owner/PlanUsageBanner.tsx`
9. `src/components/owner/RapidoDispatch.tsx`
10. `src/components/owner/BellNotification.tsx`
11. `src/components/owner/OnlineToggle.tsx`
12. `src/components/admin/ReportsClient.tsx`
13. `src/app/admin/layout.tsx`

---

### Task 1: Type-calming gate test (RED)

**Files:**
- Create: `src/tests/unit/type-calming-gate.test.ts`

**Interfaces:**
- Consumes: nothing (fs scan only).
- Produces: gate over the 13-file manifest; Tasks 2–6 turn it green.

- [ ] **Step 1: Write the gate test**

```ts
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SCOPE_FILES = [
  'src/components/owner/OwnerDashboardClient.tsx',
  'src/components/owner/OrderCard.tsx',
  'src/components/owner/PrepTimer.tsx',
  'src/components/owner/RiderPanel.tsx',
  'src/components/owner/RiderPayoutsPanel.tsx',
  'src/components/owner/SettlementHistory.tsx',
  'src/components/owner/PlanUsagePanel.tsx',
  'src/components/owner/PlanUsageBanner.tsx',
  'src/components/owner/RapidoDispatch.tsx',
  'src/components/owner/BellNotification.tsx',
  'src/components/owner/OnlineToggle.tsx',
  'src/components/admin/ReportsClient.tsx',
  'src/app/admin/layout.tsx',
];

const FORBIDDEN = ['font-black', 'tracking-widest', 'tracking-wider', 'tracking-[0.2em]'];

describe('type calming gate — owner POS uses calm weights', () => {
  for (const file of SCOPE_FILES) {
    it(`${file} has no font-black or ultra-wide tracking`, () => {
      const content = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      for (const token of FORBIDDEN) {
        expect(
          content.includes(token),
          `${file} still contains "${token}" — replace: font-black→font-semibold, tracking-widest/wider→tracking-wide, tracking-[0.2em]→tracking-[0.08em]`
        ).toBe(false);
      }
    });
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/type-calming-gate.test.ts`
Expected: FAIL — 13 test cases, each reporting `font-black` (and some `tracking-widest`/`tracking-[0.2em]`) still present.

- [ ] **Step 3: Commit (red gate)**

```bash
git add src/tests/unit/type-calming-gate.test.ts
git commit -m "test(gate): type-calming source guard — ban font-black + ultra-wide tracking in owner POS"
```

---

### Task 2: Dashboard headings — `OwnerDashboardClient.tsx`

**Files:**
- Modify: `src/components/owner/OwnerDashboardClient.tsx` (lines 361, 365, 379, 402, 437, 445)

**Interfaces:**
- Consumes: Task 1 gate (must have fewer failures after this task).
- Produces: none (leaf presentation edits).

- [ ] **Step 1: Apply exact replacements**

| Line | Old | New |
|------|-----|-----|
| 361 | `text-3xl font-black tracking-tight` | `text-3xl font-semibold tracking-tight` |
| 365 | `text-xs font-black uppercase tracking-widest` | `text-xs font-semibold uppercase tracking-wide` |
| 379 | `text-sm font-black text-red-500 uppercase tracking-[0.2em]` | `text-sm font-semibold text-red-500 uppercase tracking-[0.08em]` |
| 402 | `text-sm font-black text-slate-400 uppercase tracking-[0.2em]` | `text-sm font-semibold text-slate-400 uppercase tracking-[0.08em]` |
| 437 | `font-bold uppercase tracking-widest text-xs` | `font-bold uppercase tracking-wide text-xs` |
| 445 | `text-sm font-black text-slate-400 uppercase tracking-[0.2em]` | `text-sm font-semibold text-slate-400 uppercase tracking-[0.08em]` |

- [ ] **Step 2: Verify gate progress**

Run: `npx vitest run src/tests/unit/type-calming-gate.test.ts --reporter=basic 2>&1 | Select-String "OwnerDashboardClient"`
Expected: `OwnerDashboardClient` case now PASSES; overall suite still FAIL (other files remain).

- [ ] **Step 3: Commit**

```bash
git add src/components/owner/OwnerDashboardClient.tsx
git commit -m "style(owner): calm dashboard title + section headers (font-semibold, tighter tracking)"
```

---

### Task 3: Order card cluster — `OrderCard.tsx`, `PrepTimer.tsx`, `RiderPanel.tsx`

**Files:**
- Modify: `src/components/owner/OrderCard.tsx` (lines 41, 65, 148, 156, 174, 179, 195, 227, 237, 246, 267, 274, 287, 293, 319, 325, 336, 347, 355, 371, 385)
- Modify: `src/components/owner/PrepTimer.tsx` (line 37)
- Modify: `src/components/owner/RiderPanel.tsx` (lines 61, 69, 78, 85)

**Interfaces:**
- Consumes: Task 1 gate.
- Produces: none (leaf presentation edits). Badge/status text, colors, and `uppercase` stay identical — unit tests (`OrderCard.test.tsx`, `MergeBanner.test.tsx`, `order-card-earning-chip.test.tsx`, `RapidoDispatch.test.tsx`) assert by text/role, not classes.

- [ ] **Step 1: Apply the mechanical mapping in `OrderCard.tsx`**

Apply Global Constraints mapping to every occurrence. The distinct patterns present:

```
statusBadge (line 41):
  text-[9px] font-black uppercase tracking-widest  →  text-[9px] font-semibold uppercase tracking-wide

OFDElapsedTimer (line 65):
  text-[11px] font-black  →  text-[11px] font-semibold

Rapido chip (line 148) + rider earnings chip (line 174) + Book/Booked chips (227, 237):
  font-black uppercase tracking-widest  →  font-semibold uppercase tracking-wide

Customer name (156), Unbook link (246), total (179), offline chip (195),
dispatch error (267), recommend title (274), merge title (304), combined banner (336):
  font-black  →  font-semibold

Action buttons + banner buttons (287, 293, 319, 325, 347, 355, 371, 385):
  text-[10px] font-black uppercase tracking-widest  →  text-[10px] font-semibold uppercase tracking-wide
  (line 355 also has transition-all — untouched)
```

Rule of thumb for this file: **every `font-black` → `font-semibold`, every `tracking-widest` → `tracking-wide`.** Nothing else changes.

- [ ] **Step 2: Apply mapping in `PrepTimer.tsx` line 37**

```
text-xs font-black uppercase tracking-widest  →  text-xs font-semibold uppercase tracking-wide
```
(isUrgent colors/`animate-pulse` untouched.)

- [ ] **Step 3: Apply mapping in `RiderPanel.tsx` lines 61, 69, 78, 85**

All four chips are identical shape:
```
text-[10px] font-black uppercase tracking-widest  →  text-[10px] font-semibold uppercase tracking-wide
```

- [ ] **Step 4: Run affected unit tests**

Run: `npx vitest run src/tests/unit/components/OrderCard.test.tsx src/tests/unit/components/MergeBanner.test.tsx src/tests/unit/components/order-card-earning-chip.test.tsx src/components/owner/RiderPayoutsPanel.test.tsx`
Expected: all PASS (assertions are text/role based).

- [ ] **Step 5: Commit**

```bash
git add src/components/owner/OrderCard.tsx src/components/owner/PrepTimer.tsx src/components/owner/RiderPanel.tsx
git commit -m "style(owner): calm order card badges, chips, buttons + prep/rider status type"
```

---

### Task 4: Payout + settlement tables — `RiderPayoutsPanel.tsx`, `SettlementHistory.tsx`

**Files:**
- Modify: `src/components/owner/RiderPayoutsPanel.tsx` (lines 120, 135–141, 153, 164, 170, 185, 203–208)
- Modify: `src/components/owner/SettlementHistory.tsx` (lines 75, 105–112, 126)

**Interfaces:**
- Consumes: Task 1 gate.
- Produces: none. Table header *text* must stay byte-identical — `RiderPayoutsPanel.test.tsx` asserts `getByText('Rider')`, `'Total Due'`, etc.

- [ ] **Step 1: Apply mapping in `RiderPayoutsPanel.tsx`**

```
Section header (120):
  text-sm font-black ... uppercase tracking-[0.2em]  →  text-sm font-semibold ... uppercase tracking-[0.08em]

All <th> (135–141):
  text-[10px] font-black uppercase tracking-widest  →  text-[10px] font-semibold uppercase tracking-wide

Offline chip (153):
  text-[9px] font-black uppercase tracking-wider  →  text-[9px] font-semibold uppercase tracking-wide

Amount cell (164), Settled chip (170), Settle button (185):
  font-black [uppercase tracking-wider]  →  font-semibold [uppercase tracking-wide]

Totals row (203–208), all six cells:
  text-xs|text-sm font-black  →  text-xs|text-sm font-semibold
```

- [ ] **Step 2: Apply mapping in `SettlementHistory.tsx`**

```
Section header (75):
  text-sm font-black ... uppercase tracking-[0.2em]  →  text-sm font-semibold ... uppercase tracking-[0.08em]

All <th> (105–112):
  text-[10px] font-black uppercase tracking-widest  →  text-[10px] font-semibold uppercase tracking-wide

Total cell (126):
  text-sm font-black  →  text-sm font-semibold
```

- [ ] **Step 3: Run affected unit test**

Run: `npx vitest run src/components/owner/RiderPayoutsPanel.test.tsx`
Expected: all 7 cases PASS (loading skeleton, empty states, header text, totals).

- [ ] **Step 4: Commit**

```bash
git add src/components/owner/RiderPayoutsPanel.tsx src/components/owner/SettlementHistory.tsx
git commit -m "style(owner): calm payout + settlement table headers, chips, totals type"
```

---

### Task 5: Reports page — `ReportsClient.tsx`

**Files:**
- Modify: `src/components/admin/ReportsClient.tsx` (lines 135, 156, 158, 170, 172, 184, 186, 198, 200, 210, 217, 229, 237–249, 266, 272)

**Interfaces:**
- Consumes: Task 1 gate.
- Produces: none.

- [ ] **Step 1: Apply mapping**

```
h1 (135):  text-2xl font-black  →  text-2xl font-semibold
Stat labels (156, 170, 184, 198):
  text-[10px] font-black uppercase tracking-widest  →  text-[10px] font-semibold uppercase tracking-wide
Stat numbers (158, 172, 186, 200):
  text-3xl font-black  →  text-3xl font-semibold
h2 (210, 229):
  text-sm font-black uppercase tracking-widest  →  text-sm font-semibold uppercase tracking-wide
Status chips (217):
  text-xs font-black uppercase tracking-wider  →  text-xs font-semibold uppercase tracking-wide
All <th> (237–249):
  text-[10px] font-black uppercase tracking-widest  →  text-[10px] font-semibold uppercase tracking-wide
Amount <td> (266, 272):
  text-sm font-black  →  text-sm font-semibold
```
Colors (`text-emerald-600`, `text-red-500`, `statusColors`) untouched.

- [ ] **Step 2: Verify gate progress**

Run: `npx vitest run src/tests/unit/type-calming-gate.test.ts 2>&1 | Select-String "ReportsClient|passed|failed"`
Expected: `ReportsClient` case PASSES.

- [ ] **Step 3: Commit**

```bash
git add src/components/admin/ReportsClient.tsx
git commit -m "style(admin): calm reports headings, stat numbers, table headers type"
```

---

### Task 6: Admin shell + remaining owner widgets

**Files:**
- Modify: `src/app/admin/layout.tsx` (lines 384, 422, 452, 486, 507, 516, 527, 541, 557, 579, 594, 607, 621, 624)
- Modify: `src/components/owner/PlanUsagePanel.tsx` (45, 52, 55, 77, 80, 86, 106, 112)
- Modify: `src/components/owner/PlanUsageBanner.tsx` (35, 40, 58)
- Modify: `src/components/owner/RapidoDispatch.tsx` (93, 104, 124, 135, 146, 176)
- Modify: `src/components/owner/BellNotification.tsx` (64, 78, 87, 97)
- Modify: `src/components/owner/OnlineToggle.tsx` (15)

**Interfaces:**
- Consumes: Task 1 gate (this task turns it fully green).
- Produces: none. `AdminLayout.test.tsx` asserts test-ids/text only — safe.

- [ ] **Step 1: Apply mapping in `src/app/admin/layout.tsx`**

```
Brand wordmark (384):  font-black text-xl  →  font-bold text-xl        (brand keeps extra punch)
Avatar initial (624):  font-black  →  font-bold
Badge count (486):     text-[9px] font-black font-mono  →  text-[9px] font-semibold font-mono
Meta labels (422, 452, 507, 516, 557, 579, 607, 621):
  font-black uppercase tracking-widest  →  font-semibold uppercase tracking-wide
Bell item title (541) + auto-complete line (594):
  font-black  →  font-semibold
Empty-state (527):  font-bold uppercase tracking-widest  →  font-bold uppercase tracking-wide
```

- [ ] **Step 2: Apply mapping in the five owner widget files**

All use only the four Global Constraints mappings — mechanical sweep, no judgment calls:

```
PlanUsagePanel:  8× font-black / tracking-[0.2em]  →  font-semibold / tracking-[0.08em]
PlanUsageBanner: 35 font-black → font-semibold; 40 + 58 tracking-[0.2em] → tracking-[0.08em] (+ their font-black)
RapidoDispatch:  6× font-black (+ tracking-widest on 93/124/135/176) → font-semibold (+ tracking-wide)
BellNotification: 64/78/87/97 font-black → font-semibold (97 also tracking-widest → tracking-wide)
OnlineToggle:     15 font-black uppercase tracking-widest → font-semibold uppercase tracking-wide
```

- [ ] **Step 3: Run the gate — expect GREEN**

Run: `npx vitest run src/tests/unit/type-calming-gate.test.ts`
Expected: PASS — all 13 cases.

- [ ] **Step 4: Run admin layout unit test**

Run: `npx vitest run src/tests/unit/components/AdminLayout.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/admin/layout.tsx src/components/owner/PlanUsagePanel.tsx src/components/owner/PlanUsageBanner.tsx src/components/owner/RapidoDispatch.tsx src/components/owner/BellNotification.tsx src/components/owner/OnlineToggle.tsx
git commit -m "style(admin+owner): calm sidebar/bell/plan/rapido/toggle type — gate green"
```

---

### Task 7: Full verification (Tier 2)

**Note:** this task's steps map to **VC1–VC7** in the Verification Criteria section — the goal session's stop condition is the VC list, not this task.

**Files:** none (verification only).

- [ ] **Step 1: Confirm zero stragglers in scope**

Run: `rg -n "font-black|tracking-widest|tracking-wider|tracking-\[0\.2em\]" src/components/owner src/components/admin/ReportsClient.tsx src/app/admin/layout.tsx`
Expected: no output.

- [ ] **Step 2: Lint + full unit suite**

Run: `npm run lint && npm run test`
Expected: both exit 0; `type-calming-gate` and all pre-existing tests pass.

- [ ] **Step 3: Production build**

Run: `npm run build`
Expected: succeeds with no new errors.

- [ ] **Step 4: E2E smoke (verifies `.glass-card` locators + dashboards still render)**

Run: `npm run test:e2e:smoke`
Expected: 6 specs / 15 tests green.

- [ ] **Step 5: Visual check**

Run `npm run dev`, open owner dashboard + Reports + admin shell: type reads lighter/calmer; layout, colors, spacing, badges unchanged.

---

## Verification Criteria (Definition of Done — STOP only when ALL pass)

Run from repo root. Every check is objective: exit code 0 or zero matches.

- [ ] **VC1 — Gate green:** `npx vitest run src/tests/unit/type-calming-gate.test.ts` → exit 0, **13/13 pass** (all 13 scope files free of `font-black`, `tracking-widest`, `tracking-wider`, `tracking-[0.2em]`).
- [ ] **VC2 — Zero stragglers in scope:** `rg -n "font-black|tracking-widest|tracking-wider|tracking-\[0\.2em\]" src/components/owner src/components/admin/ReportsClient.tsx src/app/admin/layout.tsx` → **no output** (exit ≠ 0 is expected here; pass = zero matches).
- [ ] **VC3 — Out-of-scope untouched:** `git diff --name-only main...HEAD` (or against the plan's start SHA) contains **only** the 13 scope files + `src/tests/unit/type-calming-gate.test.ts`. Any other path (especially `*.css`, `src/components/CheckoutSummary.tsx`, `CancelledOrdersClient.tsx`, `MenuManagementClient.tsx`) → FAIL.
- [ ] **VC4 — Lint + types:** `npm run lint` → exit 0.
- [ ] **VC5 — Full unit suite:** `npm run test` → exit 0 (includes VC1 gate + all pre-existing tests: `OrderCard`, `MergeBanner`, `RiderPayoutsPanel`, `AdminLayout`, `order-card-earning-chip`, `template-drift`).
- [ ] **VC6 — Production build:** `npm run build` → exit 0, no new errors.
- [ ] **VC7 — E2E smoke:** `npm run test:e2e:smoke` → 6 specs / 15 tests green (proves `.glass-card` locators + dashboards still render).
- [ ] **VC8 — Working tree scope guard:** `git status --short` shows no staged/unstaged edits outside VC3's file set.

**Stop rule:** all 8 boxes checked = done. Any box failing = not done; fix forward, re-run the failing check. Do not claim done on partial verification.

## Not doing (explicitly cut from this plan)

- `.glass-card` definition, elevation/shadow tokens, hairline/surface utilities (`globals.css` untouched).
- Hover-lift / tap-scale / spring motion.
- Border removal, radius normalization, padding/gap even-out.
- Plus Jakarta Sans heading swap.
- Any color, copy, or DOM changes.

These remain open in `todo.md` if wanted later.
