# todo.md

## Rider live-location — 2026-10-13 session (rider 715b7303 / order cc740a5e)

- [ ] **Commit + push `useBackgroundLocation.ts` double-writer fix** (uncommitted in working tree): `nativeMode` guard stops `onVisibilityChange` restarting the web watcher while the native service runs (two writers → shared 12/min bucket → 429 → offline flip → native service torn down). Regression test added (`useBackgroundLocation.test.tsx` "native mode: visibility change must NOT start a second (web) writer"). 16/16 pass, lint 0 errors, build green.
- [ ] **Native plugin never requests `ACCESS_BACKGROUND_LOCATION`** — only checks + rejects (`LocationSyncPlugin.java:102-113`; manifest declares it at line 53). On Android 10+ "While using the app" is not enough, so `startTracking` rejects → silent web fallback → location dies in background. Add runtime request in the plugin.
- [ ] **New APK needed for the native foreground service.** JS fixes reach the installed APK without recompile (`android/app/src/main/assets/capacitor.config.json` `server.url` = prod), native Java does not. apk-latest release was rebuilt 2026-10-13T02:49Z.
- [ ] **Live findings:** backend write→read pipeline proven healthy (13/13 scripted POSTs @ ~5.5s, `riders.location_updated_at` stamped every write). Rider-side writer is unstable: bursty (40s/83s gaps), died 03:35→04:23 (48 min), died again 04:24:41→04:27. Double-writer marker-teleporting observed live when two writers interleaved 0.2s apart. Customer badge `Location updated N min ago` (>60s) is truthful dead-writer signaling, not a tracker bug.
- [ ] Optional: web-only writer throttles to exactly 12/min (5s) — razor-thin vs the limiter; consider 10s.

## Backlog — do later

- [ ] **5 V1 findings from invisible-path audit** (`docs/invisible-path-report.md`, 2026-10-09 — unaddressed)
  - [ ] Admin orders page ignores soft-delete — deleted orders reappear on first paint
  - [x] ~~Settlement silently pays ₹0 for orders with NULL `rider_earning`~~ — **FIXED 2026-10-09** (`8dbe244`: recompute from `distance_km` or refuse settlement with order ids; 2 new unit tests)
  - [ ] Admin layout poll swallows two systemic failures, runs ungated in background tabs
  - [ ] `combineAndDispatch` vs `combineHeldPair` disagree on order-B status gate
  - [ ] IST offset duplicated at 12 sites instead of using the existing helper
- [ ] **Fix `scripts/build-standalone.mjs`** — `spawnSync('npm.cmd')` fails silently on Windows; `npm run electron:build` dies at the pre-step (workaround: run `npm run build` + `node scripts/copy-standalone.js` manually)
- [ ] **Owner POS texture-refresh debt** (from final branch review 2026-10-10, branch `owner-pos-ui-texture-refresh`):
  - [ ] Replace `.glass-card:hover` `!important` lift (Ruling 6) with cascade-safe `translate: 0 -2px` or motion-wrapper/inner-card split + tighten `surface-tokens.test.ts` to assert whichever mechanism is chosen
  - [x] Fix font-variable architecture: `@theme --font-sans/--font-body/--font-display` were inert at `:root` because next/font variable classes lived on `<body>` — **FIXED 2026-10-10**: moved `${inter/fraunces/jakarta}.variable` to `<html>` (`layout.tsx:36`); verified live — Inter body, Fraunces display, Jakarta body-text all resolve + load (rider/admin surfaces now Inter instead of system fallback). Remaining (optional): consolidate `.font-heading` into `font-body` (both resolve to Jakarta now)
  - [ ] Merge the duplicate `:root` blocks in `globals.css`; flip `layout.tsx:36` `colorScheme:'dark'` → `'light'` (pre-existing mismatch with light-only UI)

- [ ] **Electron hardware-dependent tests** (deferred 2026-10-09 — app launch verified OK)
  - [ ] Physical printer IPC (ESC/POS + KOT)
  - [ ] Tray icon behavior
  - [ ] Print Bill UI end-to-end with real printer
  - Note: `node-thermal-printer` install bug found+fixed 2026-10-09; Electron dev launch verified.
- [x] **SEC-7: Electron `.env` bundling rework** — DONE 2026-10-09: `extraResources .env` removed; packaged app reads `userData/env.json`; installer built + scanned clean (no `.env` in `release/`)
- [x] ~~Commit pending session changes~~ — DONE 2026-10-09: 3 commits (`d67cb4c` E2E flakes, `8689815` SEC-7, `00627c9` thermal-printer lock)
- [x] ~~Delete leftover `tests/supabase/`~~ — DONE 2026-10-09 (duplicate removed; canonical `supabase/` restored + clean)
- [x] ~~Full parallel E2E suite run~~ — DONE 2026-10-09: `npx playwright test` → **62 passed / 0 failed (7.2m)**

---

# Owner POS — UI Texture Refresh

> **Execution plan:** `docs/plans/2026-10-10-owner-pos-ui-texture-refresh-PLAN.md` (re-grounded 2026-10-10; steps 3/4 already landed via `92bcb32`, `29ad676`, `3502b3d`)
> **Executed 2026-10-10** on branch `owner-pos-ui-texture-refresh` — all plan tasks complete, verified (guard test, lint, 1908 unit tests, build, smoke 13/15 with 2 pre-existing Razorpay-key env failures, 13/13 `.glass-card` locator E2E, live visual V11/V12).

**Goal:** Make the owner POS look premium and smooth — *texture, typography, depth, motion*.
**Not:** a color reskin. Palette, status badge colors and all logic stay exactly as they are.

Reference vibe: soft minimalism / elevated flat. Depth comes from **surface tint + soft shadow +
generous space**, not from borders. Not claymorphism, not glassmorphism.

## Root causes

1. **`.glass-card` used 43× but never defined** (no CSS rule; Tailwind v4 CSS-first, no config) → cards render with no surface. **Fix:** define it once. ⚠️ Keep the class name — E2E locators depend on it (`batch-posthoc-merge`, `search-offline-fixes`, `w2-w5-manual-verification` specs).
2. **Type shouting** — 84 matches of `font-black`/`uppercase`/`tracking-widest` in `src/components/owner`. **Fix:** hierarchy from size + color; 2–3 weights (400/500/600); tiny caps only for meta-labels.
3. **Border overload** — `border-slate-100` everywhere flattens UI. **Fix:** tint + 3-tier elevation, one hairline where structurally needed.
4. **Motion functional, not smooth** — mostly `transition-colors`. **Fix:** ~200ms ease-out hover-lift + `active:scale`.

## Plan

- [x] 1. Define `glass-card` + elevation tokens (`.elev-1/2/3`), `.surface`, `.hairline`, `.label-caps`, `.card-hover` — `src/app/globals.css` (done: `.glass-card` + `--shadow-elev-1/2/3` + `--radius-card`/`--radius-ctl` + `.btn-press` + `.font-heading`, `a989f85`/`9ed7352`; surface/hairline/label-caps utilities skipped — YAGNI per plan)
- [x] 2. Apply surface + elevation + hover to cards — `OrderCard.tsx`, `RiderPayoutsPanel.tsx`, `SettlementHistory.tsx`, `ReportsClient.tsx` (folded into Task 1 — `glass-card` already present on all 15 elements; defining the class lights them up)
- [x] 3. Calm section headers + page title — DONE via `92bcb32` + `29ad676` (OwnerDashboardClient.tsx)
- [x] 4. Calm badge/status/table-header type (keep colors) — DONE via `3502b3d`, `29ad676`, `92bcb32`
- [x] 5. Sidebar/header: tint + hairline instead of heavy borders, softer active pill — `src/app/admin/layout.tsx` (pill + nav/logout weight done via plan Task 2 `a97f66c`; tint/hairline border swap deliberately out of plan scope — borders stay 1px hairlines)
- [x] 6. Hover-lift + tap-scale on cards & buttons — `layout.tsx`, `OrderCard.tsx` (done: `.glass-card` hover elev-3 + -2px lift w/ `!important` to beat framer inline transform, `.btn-press` on 6 POS buttons, nav `active:scale-[0.98]`)
- [x] 7. Normalize radius to 3-step scale; even padding/gaps (folded into Task 1 tokens `--radius-card`/`--radius-ctl`; existing `rounded-2xl`/`rounded-xl` usage consistent enough not to touch JSX)
- [x] 8. *(Optional)* Plus Jakarta Sans for headings (already loaded, unused) — `globals.css` (done via `e22791f` + `c2ffece` — `.font-heading` element-level utility because `--font-body` is inert at `:root`)

### Tokens (`globals.css`)

```css
--shadow-elev-1: 0 1px 2px rgb(0 0 0 / .04), 0 1px 1px rgb(0 0 0 / .03);
--shadow-elev-2: 0 4px 12px -2px rgb(0 0 0 / .06), 0 2px 4px -2px rgb(0 0 0 / .04);
--shadow-elev-3: 0 12px 32px -8px rgb(0 0 0 / .10), 0 4px 8px -4px rgb(0 0 0 / .05);
--radius-card: 1.25rem;
--radius-ctl:  0.75rem;

.glass-card {
  background: #fff;
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-elev-2);
  transition: box-shadow .2s ease-out, transform .2s ease-out;
}
.glass-card:hover { box-shadow: var(--shadow-elev-3); transform: translateY(-2px); }
```

## Won't touch

- Color values (primary rose, status badges, accents)
- Logic, data flow, server actions, polling, tests' expected DOM
- `.glass-card` class name (E2E selectors depend on it)

## Verification

- Tier 1: `npm run lint` + `npx vitest run <touched tests>`
- Tier 2: `npm run build`
- Tier 3 (before commit): `npm run lint && npm run test && npm run build`
- E2E: `npm run test:e2e:smoke` must stay green (`.glass-card` locators)
- Visual check against reference screenshots
