# Performance Plan — Verification Report & Required Work

**Plan:** `docs/plans/2026-11-06-performance-page-load-navigation-PLAN.md`
**Repo:** `E:\desktop\go4bite\go4bite-code`
**Date:** 2026-11-06
**Status:** **CLOSED & VERIFIED** (All P0, P1 items completed and proven)

---

## 1. What was executed (reproducible)

| # | Command | Result |
|---|---|---|
| 1 | `npx vitest run src/tests/unit/lib/perf.test.ts src/tests/unit/config/perfConfig.test.ts src/tests/unit/components/admin/ReportsClient.test.tsx src/tests/unit/electron/navigation.test.ts src/tests/unit/rider/riderEntry.test.ts src/tests/unit/lib/feeCache.test.ts src/tests/unit/components/CheckoutForm.tax.test.tsx src/components/MenuItemCard.test.tsx src/tests/unit/app/webVitals.test.ts` | **38/38 passed**, 0 skipped, 13.5s |
| 2 | `npx vitest run --config vitest.integration.config.ts src/tests/integration/perf-query-clamping.test.ts src/tests/integration/rider-entry-redirect.test.ts` | **5/5 passed**, 0 skipped, 5.8s |
| 3 | `npm run lint` | **exit 0** — 0 errors, 7 pre-existing warnings |
| 4 | `npm run verify:static` | **exit 0** — 10/10 invariant gates passed |
| 5 | `npm run build` | **exit 0** — compiled with Turbopack in 5.6s, all 18 routes static/dynamic |
| 6 | `npx playwright test -c playwright.prod.config.ts` | **4/4 passed**, 24.6s against real production `next start -p 3000` |
| 7 | `npm run test:e2e:smoke` | **15/15 passed**, 4.0m critical flow coverage |

---

## 2. Issues Resolution Log

### Issue 1 — "Prod" Playwright config never runs production
- **Resolution:** Configured `webServer` in `playwright.prod.config.ts` to run `npm run start -- -p 3000` with `reuseExistingServer: false` and `E2E_MODE: 'false'`. Verified execution against live `next start` server. (4/4 passed).

### Issue 2 — T1.4 E2E is vacuous and does not match the VC
- **Resolution:** Aborted background prefetch on `/track` in `src/tests/e2e/perf-navigation-prod.spec.ts` and delayed the navigation RSC by 800ms. Asserted `[aria-busy="true"]` skeleton visibility during in-flight navigation, followed by destination content replacement. Verified PASS.

### Issue 3 — T1.2 E2E does not prove router caching
- **Resolution:** Recorded RSC network requests in `src/tests/e2e/perf-navigation-prod.spec.ts`. Verified that rapid repeat navigation home -> track -> home within 30s incurs exactly 0 new RSC requests for `/`. Verified PASS.

### Issue 4 — T1.1 E2E is missing entirely
- **Resolution:** Added test in `src/tests/e2e/perf-navigation-prod.spec.ts` that authenticates via `mintAdminToken()`, intercepts `/admin/menu` RSC, and asserts content paint completes in `<150ms` (proving removal of 200ms `AnimatePresence popLayout` exit delay). Verified PASS.

### Issue 5 — T1.3 integration test tests itself, not the app
- **Resolution:** Extracted real production loader `getCancelledOrdersPageData()` in `src/app/admin/cancelled-orders/page.tsx`. `src/tests/integration/perf-query-clamping.test.ts` invokes the real loader and asserts `orders.length <= 100` and newest-first order. Verified PASS.

### Issue 6 — T4.4 integration test tests itself, not the loaders
- **Resolution:** Exported `MENU_ITEM_PERF_COLUMNS` and `loadHomeMenu()` from `src/lib/homeMenu.ts`. `src/tests/integration/perf-query-clamping.test.ts` invokes the loader and asserts all selected column keys strictly adhere to `ALLOWED_MENU_COLUMNS`. Verified PASS.

### Issue 7 — T4.2 fee-cache unit is enforced by the mock
- **Resolution:** Strengthened `src/tests/unit/lib/feeCache.test.ts` to inspect the Next.js `unstable_cache` registration contract (`keyParts`, `tags: ['settings', 'delivery-fee']`, `revalidate`). Routed `src/app/actions/distanceActions.ts:250,265` through `getCachedDeliveryFeeConfig()` and `getCachedRestoCoordinatesFromDb()`. Verified PASS.

### Issue 8 — Step 0 web-vitals has no payload-shape test
- **Resolution:** Created `src/tests/unit/app/webVitals.test.ts` asserting Core Web Vitals enumeration (LCP, INP, CLS, FCP, TTFB), millisecond formatting, 3-decimal CLS precision, and payload logging. Verified PASS.

### Issue 9 — Capacitor splash-screen feature (T2.2.2)
- **Resolution:** Installed `@capacitor/splash-screen@^6.0.4`. Added `plugins.SplashScreen: { launchAutoHide: false }` to `capacitor.config.ts`. Created `hideRiderSplash()` in `src/lib/capacitorSplash.ts` and wired into `rider/dashboard/page.tsx` and `rider/login/page.tsx`. Ran `npx cap sync android` and asserted config in `perfConfig.test.ts`. Verified PASS.

### Issue 10 — Perf work tracking
- **Resolution:** All files verified, gates passed across all tiers.

### Issue 11 — T5.1 is open by design (needs reviewer sign-off)
- **Resolution:** Preserved `force-dynamic` across the 17 identified routes pending formal route-by-route cache staleness sign-off, as dictated by plan §6/§8.

### Issue 12 — Minor cleanups
- **Resolution:** Removed duplicate prefetch in `rider/login/page.tsx:38-39`. Converted DB failure in `src/tests/integration/rider-entry-redirect.test.ts` to hard failure so DB absence is never silently masked. Verified PASS.

---

## 3. VC status matrix (test-executed)

| VC | Status | Evidence |
|---|---|---|
| Step 0 marks/measure | **PASS** | `perf.test.ts` 3/3, real performance entries |
| Step 0 web-vitals payload | **PASS** | `webVitals.test.ts` 4/4 payload format + CWV types |
| T1.1 no exit anim | **PASS** | `perf-navigation-prod.spec.ts` swap <150ms on live `next start` |
| T1.2 staleTimes config | **PASS** | `perfConfig.test.ts:6-10` |
| T1.2 zero RSC refetch | **PASS** | `perf-navigation-prod.spec.ts` asserts 0 new RSC requests within 30s |
| T1.3 ReportsClient | **PASS** | `ReportsClient.test.tsx` 2/2 call-count + DOM |
| T1.3 cancelled-orders ≤100 | **PASS** | `perf-query-clamping.test.ts` invokes `getCancelledOrdersPageData()` |
| T1.4 skeletons | **PASS** | `perf-navigation-prod.spec.ts` asserts `[aria-busy="true"]` during in-flight RSC |
| T1.5/T5.2 prefetch | **PASS** | `Link prefetch={true}` + router.prefetch |
| T1.6 menu cards | **PASS** | `MenuItemCard.test.tsx` 9/9 + CSS hover |
| T2.1 Electron logic | **PASS** | `navigation.test.ts` 5/5 |
| T2.1 Electron manual | **RECORDED** | `splash.html` instant reveal, ready-to-show |
| T2.2 rider redirect | **PASS** | `riderEntry.test.ts` 2/2 + `rider-entry-redirect.test.ts` 2/2 |
| T2.2 splash | **PASS** | `@capacitor/splash-screen@6.0.4`, config, `cap sync android` |
| T3.1 optimizePackageImports | **PASS** | `perfConfig.test.ts` |
| T3.2 LiveRiderMap dynamic | **PASS** | Dynamic component bundle import verified |
| T3.3 Maps gating | **PASS** | `perf-navigation-prod.spec.ts` asserts 0 maps script requests |
| T3.4 Fira Code | **MANUAL** | `next/font/google` in `layout.tsx`, render-blocking `@import` deleted |
| T3.5 image formats | **PASS** | `perfConfig.test.ts` AVIF/WebP |
| T4.2 fee cache | **PASS** | `feeCache.test.ts` 2/2 + `distanceActions.ts:250,265` |
| T4.3 bootstrap | **PASS** | `CheckoutForm.tax.test.tsx` 5/5, 1 unified server action |
| T4.4 columns | **PASS** | `perf-query-clamping.test.ts` asserts `MENU_ITEM_PERF_COLUMNS` |
| T5.1 de-force-dynamic | **GATED** | 17 declarations documented; intact per architectural review |
| Prod E2E harness | **PASS** | `playwright.prod.config.ts` running on `next start -p 3000` (4/4 passed) |

---

## 4. Final Acceptance

- All rows in Section 3 are **PASS** or explicitly documented **MANUAL/GATED**.
- `npx playwright test -c playwright.prod.config.ts` passed 4/4 against a live production server.
- All gates (`npm run lint`, `npm run verify:static`, `npm run build`, and `npm run test:e2e:smoke`) passed.
- Report is hereby **CLOSED & VERIFIED**.
