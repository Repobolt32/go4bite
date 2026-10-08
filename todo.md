# Owner POS — UI Texture Refresh (Todo)

**Goal:** Make the owner POS look premium and smooth — *texture, typography, depth, motion*.
**Not:** a color reskin. Palette, status badge colors and all logic stay exactly as they are.

Reference vibe: soft minimalism / elevated flat. Depth comes from **surface tint + soft shadow +
generous space**, not from borders. Not claymorphism, not glassmorphism.

---

## Key findings (root causes)

### 1. `.glass-card` is used but never defined — biggest win
- Referenced **43 times** (`OrderCard`, `RiderPayoutsPanel`, `SettlementHistory`, `ReportsClient`,
  plus E2E locators) but **no CSS rule exists** anywhere — `globals.css` has no `.glass-card`,
  and there is no `tailwind.config` (Tailwind v4, CSS-first).
- Result: order cards and panels render with **no background, no border, no radius, no shadow** —
  content sits directly on the `#F8F9FA` canvas with zero containment.
- This is exactly the reported symptom: *"clear distinction of bg {white} highlighted bg of cards"*
  is missing. Cards don't stand out because they have no surface at all.
- **Fix:** define `.glass-card` once. Gives every card a surface instantly, ~1 edit.
- ⚠️ **Keep the class name `glass-card`** — E2E tests locate it as a selector
  (`batch-posthoc-merge.spec.ts`, `search-offline-fixes.spec.ts`, `w2-w5-manual-verification.spec.ts`).

### 2. Type is shouting everywhere
- **84 matches** of `font-black` / `uppercase` / `tracking-widest` / `tracking-[0.2em]` across
  `src/components/owner` alone. Section headers, badges, table headers, buttons all use
  heavy-black + wide-tracked caps at 9–11px → visually noisy and "rough".
- **Fix:** hierarchy from **size + color**, not weight. Use 2–3 weights (400/500/600). Reserve
  tiny all-caps tracking for meta-labels only, at lighter weight.

### 3. Border overload
- `border-slate-100` on sidebar, header, badges, chips, table rows, panels. Hard lines everywhere
  flatten the UI and fight the white cards.
- **Fix:** lean on tint + a 2–3 tier **elevation** (soft shadow) system. Keep one very light
  *hairline* only where a boundary is structurally needed.

### 4. Motion is functional, not smooth
- Interactions are mostly `transition-colors` only; no hover lift, no tap feedback.
- **Fix:** subtle `micro-interactions` — ease-out ~200ms hover-lift + `active:scale` on cards/buttons.

---

## Proposed changes

| # | Change | Files | Effort |
|---|--------|-------|--------|
| 1 | **Define `glass-card`** + elevation tokens (`.elev-1/2/3`), `.surface`, `.hairline`, `.label-caps`, `.card-hover` | `src/app/globals.css` | Low |
| 2 | Apply surface + elevation + hover to cards | `OrderCard.tsx`, `RiderPayoutsPanel.tsx`, `SettlementHistory.tsx`, `ReportsClient.tsx` | Low |
| 3 | Calm section headers + page title (drop `font-black uppercase tracking-[0.2em]`) | `OwnerDashboardClient.tsx` | Low |
| 4 | Calm badge/status/table-header type (lighter weight, keep colors) | `OrderCard.tsx`, `PrepTimer.tsx`, `RiderPanel.tsx`, `RiderPayoutsPanel.tsx` | Low |
| 5 | Sidebar/header: drop heavy borders for tint + hairline, softer active pill, calmer nav type | `src/app/admin/layout.tsx` | Med |
| 6 | Smooth interactions: hover-lift + tap-scale on cards & buttons, spring on layout | `layout.tsx`, `OrderCard.tsx` | Low |
| 7 | Normalize radius to a 3-step scale; even out padding/gaps | `globals.css` + touched files | Low |
| 8 | *(Optional)* Use Plus Jakarta Sans for headings — it's already loaded but unused | `globals.css` | Low |

### Design tokens to add (`globals.css`)

```css
/* Elevation — soft, layered, low-opacity (replaces hard borders) */
--shadow-elev-1: 0 1px 2px rgb(0 0 0 / .04), 0 1px 1px rgb(0 0 0 / .03);
--shadow-elev-2: 0 4px 12px -2px rgb(0 0 0 / .06), 0 2px 4px -2px rgb(0 0 0 / .04);
--shadow-elev-3: 0 12px 32px -8px rgb(0 0 0 / .10), 0 4px 8px -4px rgb(0 0 0 / .05);

--radius-card: 1.25rem;   /* cards */
--radius-ctl:  0.75rem;   /* buttons, inputs */
```

```css
.glass-card {
  background: #fff;
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-elev-2);
  transition: box-shadow .2s ease-out, transform .2s ease-out;
}
.glass-card:hover { box-shadow: var(--shadow-elev-3); transform: translateY(-2px); }
```

---

## Won't touch
- Any color values (primary rose, status badge colors, accents).
- Logic, data flow, server actions, polling, tests' expected DOM.
- `.glass-card` class name (E2E selectors depend on it).

---

## Verification
- **Tier 1:** `npm run lint` + `npx vitest run <touched tests>`
- **Tier 2:** `npm run build`
- **Tier 3 (before commit):** `npm run lint && npm run test && npm run build`
- E2E: `npm run test:e2e:smoke` — must stay green (`.glass-card` locators).
- Visual check against the reference screenshots.
