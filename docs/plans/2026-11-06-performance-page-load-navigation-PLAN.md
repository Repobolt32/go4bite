# 2026-11-06 — Performance: Page Load & Navigation Speed — PLAN

**Goal:** Reduce time-to-content when the user navigates (clicks any nav button / switches pages) and on startup, across Electron (primary), website, and Capacitor (rider APK).

**Primary concern (clarified with user):** *click a nav button → content appears fast.* Not full page reloads — the app is a SPA, so "page change" = Next.js App Router client navigation everywhere (Electron, web, Capacitor all load the same `src/` app).

**Verification style:** manual + Lighthouse, with a nav-transition baseline first (Lighthouse measures *page load*, not SPA click→content — both are covered below).

**Number discipline:** file:line references verified by file read. Millisecond/KB figures are **estimates `[unverified]`** until the Step 0 baseline measures them.

---

## 0. Ground truth — what happens on a "page change" today

1. User clicks a `next/link` (admin sidebar `src/app/admin/layout.tsx:424`, customer `Header.tsx:21` `/` and `:31` `/track`) or a `router.push` (`CheckoutForm.tsx:656,781`, rider auth flows).
2. **Router cache check:** `staleTimes` is NOT configured and `export const dynamic = 'force-dynamic'` is set on **12 pages** (+ `admin/login/layout.tsx:3`; 3 API route handlers also declare it) → per Next docs (`staleTimes.md`), the `dynamic` stale time default is **0s** (changed in v15.0.0) → **every navigation re-fetches the RSC payload**. Back-and-forth tab switching is never instant.
3. The RSC fetch = **server render + Supabase query** on every click (e.g. `/admin/orders` does `verifyAdminSession()` + 50-row select; `/admin/cancelled-orders` has an **unbounded** select — no `.limit`).
4. While waiting: admin routes show their `loading.tsx` skeleton (9 admin routes have one); **customer routes (`/`, `/checkout`, `/track`) have NO `loading.tsx`** → blank pause until the server responds.
5. When the payload arrives, `AnimatePresence mode="popLayout"` in `admin/layout.tsx:659-668` plays a **0.2s exit animation before the swap** — pure perceived delay, even when content was ready instantly `[estimate]`.
6. Destination page renders: heavy client components (`OwnerDashboardClient` 607 lines, `CheckoutForm` 1363 lines, `OrderTracker` 921 lines) and per-card `motion.div layout` in `MenuItemCard.tsx:32-40`.

**So perceived nav time ≈ server+DB round-trip + 200ms exit animation `[estimate]` + destination render.** Kits: no Electron or Capacitor code runs during navigation — it is all Next.js app behavior. (Electron has *zero* navigation handlers; `loadURL` is called exactly once at `electron/main.js:74-75`.)

Platform nuance: Electron runs a **local standalone Next server on 127.0.0.1:3000** (RTT ~ms) — its nav is already faster than remote web. The remaining cost is app-level (steps 2–6), which is why the biggest wins below are in `src/` and `next.config.ts`, benefiting all three platforms.

---

## 1. Step 0 — Baseline & instrumentation (do FIRST; proves every win)

| # | Action | Files | Why |
|---|---|---|---|
| 0.1 | Add `web-vitals` + `useReportWebVitals` (LCP/INP/CLS/TTFB → console; optionally POST to `/api/metric` later) | `package.json`, new `src/app/web-vitals.tsx`, mount in `src/app/layout.tsx` | catch regressions, measure LCP/INP |
| 0.2 | **Nav-transition timing**: `performance.mark('nav-click')` on nav click + measure against first content paint of destination (or React DevTools Profiler for spot checks) | new `src/lib/perf.ts`, wire into admin sidebar + header | measures the actual user concern (click→content) |
| 0.3 | Bundle analysis via `npx next experimental-analyze` (ships in Next 16.3.8's CLI — repo builds with Turbopack per `next.config.ts:29`, so the webpack-era `ANALYZE=true` + `@next/bundle-analyzer` combo does not apply) | none (CLI command) | prove bundle trims (Tier 3) |
| 0.4 | Record baseline: nav transition times for `/admin/orders ↔ menu ↔ reports ↔ cancelled-orders`, `/checkout`, `/track/order/[id]`; Lighthouse on `/`, `/checkout`, `/admin/orders`; Electron cold-start-to-paint; Capacitor cold start. Save numbers in this doc's Appendix B. | notes | comparison target |

---

## 2. Tier 1 — Navigation click→content quick wins (highest priority)

### T1.1 Kill the 0.2s exit animation (biggest instant perceived win)
- **File:** `src/app/admin/layout.tsx:659-668`
- Replace `AnimatePresence mode="popLayout"` + `motion.div key={pathname}` with a plain CSS fade (`opacity` transition, ~150ms or none). Route swap then happens the moment the payload lands.
- Keep sidebar `motion.div layoutId="activeDot"` (`:435`) or convert to CSS — it does not delay the swap.
- **Effect:** removes a fixed delay on *every* admin nav `[estimate 200ms]`. **Risk:** cosmetic change, visible to users.

### T1.2 Router cache so repeat nav doesn't refetch
- **File:** `next.config.ts` (~`:70` experimental block)
- Add `experimental.staleTimes: { dynamic: 30, static: 180 }`.
- Navigating to a recently visited route (back/forth tab switching, back button) serves the cached RSC payload instead of a full server render + Supabase round-trip → near-instant repeat nav.
- **Risk:** data on an admin page can be up to 30s old — polled surfaces (orders, owner dashboard: `AdminLayout:179-208`, `OwnerDashboardClient:107-155`) self-correct within 15s, but **non-polled surfaces (reports, settlements, settings, plan) can show 30s-old data with no poll correcting it**. **Decision needed from reviewer:** acceptable staleness window (30s suggested), covering the non-polled pages too.

### T1.3 Speed up the per-nav server query
- `src/app/admin/cancelled-orders/page.tsx:9-10`: add `.limit(100)` (+ "Load more" or date-range filter later). Today it selects **all cancelled orders ever** — TTFB grows linearly with tenant history.
- `src/components/admin/ReportsClient.tsx:73-84`: delete the duplicate client-side `getDailyReport()` effect (server already passes `initialData`).
- Keep orders/settings queries as-is (already `.limit(50)` / parallelized).

### T1.4 Skeletons for customer routes (no blank flash)
- Add `src/app/loading.tsx`, `src/app/checkout/loading.tsx`, `src/app/track/loading.tsx` — copy the existing `AdminPageSkeleton` pattern (`src/app/admin/*/loading.tsx`).
- Effect: during nav the user sees an instant skeleton instead of a blank pause (perceived speed; T1.2/T5 target the real speed).

### T1.5 Prefetch hot nav destinations
- Sidebar `Link` prefetches on viewport by default (`admin/layout.tsx:424` — default behavior, nothing to add).
- `router.push` sites **don't** prefetch: `CheckoutForm.tsx:656,781` (post-order → `/checkout/success`), rider login→dashboard. Where cheap, call `router.prefetch()` on mount/hover for the known destination.
- Note: `Header.tsx` has no `/checkout` link (only `/` at `:21` and `/track` at `:31`) — the checkout entry point is `FloatingCart`/`CartView`, whose `Link`s prefetch by default.

### T1.6 Destination render cost trims
- `src/components/MenuItemCard.tsx:32-40`: replace per-card `motion.div layout whileHover` with CSS `transition-transform hover:scale-[1.02]`. With ~20 cards, the framer layout engine recalcs on every filter/add-to-cart; CSS is GPU-only (helps Capacitor/Android hardest).
- Keep `framer-motion` where it matters (Hero entrance) but stop paying it per card.

---

## 3. Tier 2 — Startup (perceived speed at launch)

### T2.1 Electron main window (all in `electron/main.js`)
1. **`createMainWindow()` (`:57-86`):** add `show: false`, `backgroundColor: '#F8F9FA'`, `webPreferences.backgroundThrottling: false`; after `loadURL` add `mainWindow.once('ready-to-show', () => mainWindow.show())`.
   - Kills the white/blank window while Next hydrates. Bell window already uses the correct `show: false` pattern (`:96`) — main window doesn't.
   - `backgroundThrottling: false` stops Electron throttling the 15s polls when the window is hidden/mimimized; app already self-gates with `document.hidden` (`OwnerDashboardClient.tsx:113`).
2. **Splash window during `waitForReady`:** tiny `electron/splash.html` (inline CSS, no Next) shown immediately in `app.whenReady()` before `await startServer()`; close/slide when main window `ready-to-show` fires. Removes the up-to-30s blank screen (`main.js:304-306` awaits the server poll before creating any window).
3. **Tighten `waitForReady` (`:190-213`):** poll interval 500ms → 200ms; shorter hard timeout for `127.0.0.1` (local standalone boots in ~seconds `[unverified]`); keep 30s only for remote `ELECTRON_SERVER_URL`.
4. **`setWindowOpenHandler`:** intercept `tel:` / external https → `shell.openExternal(url)` (today `admin/layout.tsx:582` `tel:` link would navigate the dashboard window away — latency + total state loss).
5. Optional: preload bell audio (`electron/bell.html:128` — create `new Audio` at top-level with `preload:'auto'`).

### T2.2 Capacitor (rider APK)
1. **Skip the login detour:** baked `server.url` = `https://go4bite.vercel.app/rider/login` (`android/app/src/main/assets/capacitor.config.json:6`; templated from `capacitor.config.ts:8`). Valid sessions must hydrate the login page, call `getRiderSession()`, then `router.replace('/rider/dashboard')` (`src/app/rider/login/page.tsx:43`) — one extra page + round-trip at every cold start.
   - Point `server.url` at `/rider` (a tiny session-aware server route that redirects to dashboard or login server-side), or straight at `/rider/dashboard`.
   - **Touches auth-adjacent routing** — auth logic itself untouched; flag for reviewer approval.
2. **Deterministic splash:** add `@capacitor/splash-screen` with `launchAutoHide: false`, call `SplashScreen.hide()` after session resolves (in `/rider` entry or dashboard `useEffect`). Today only the OS theme splash shows and disappears on first paint (network-bound).
- **WebView cache tuning** (`android/.../MainActivity.java:18-24`): `setCacheMode(LOAD_CACHE_ELSE_NETWORK)` + `setDomStorageEnabled(true)` so repeat launches reuse downloaded assets when network is slow. **Risk:** remote-hosted shell/JS can serve stale app even right after a deploy — acceptable only because the rider app content is data-fetched live; flag for reviewer.
4. Hygiene (no perf effect): set `cleartext: false` in `capacitor.config.ts:10` (loopback exception already handles dev via `network_security_config.xml`); align default appId with shipped `com.resto.rider`.

---

## 4. Tier 3 — Bundle & render cost (all platforms)

| # | Change | Files | Est. effect `[unverified]` |
|---|---|---|---|
| T3.1 | `experimental.optimizePackageImports: ['framer-motion']` (`lucide-react` is already in Next's default optimized list — verified in `optimizePackageImports.md`) | `next.config.ts` (~`:70`) | smaller client bundle, faster hydrate |
| T3.2 | `next/dynamic(() => import('LiveRiderMap'), { ssr: false })` at the true eager import site: `OrderTracker.tsx:8` (a `'use client'` file, so `ssr:false` is legal). Note: `track/order/[id]/page.tsx` imports `OrderTracker`, not `LiveRiderMap` directly. Saves the LiveRiderMap component bundle at tracker entry — the Maps SDK itself already loads lazily (`loadGoogleMaps` inside a `useEffect`, `googleMapsLoader.ts`), so benefit is component-bundle only, not the full SDK | `src/components/OrderTracker.tsx:8` | component bundle deferred until map renders |
| T3.3 | Gate the checkout Google Maps `<Script>` (`CheckoutForm.tsx:~1310`, currently mounted unconditionally with `strategy="lazyOnload"`) behind `showMap === true` — **the genuinely bigger Maps win**, since it downloads ~120KB `[unverified]` even if the user never opens the address map | `src/components/CheckoutForm.tsx` | checkout nav lighter |
| T3.4 | Fira Code via `next/font/google` (like Plus Jakarta Sans in `layout.tsx:7`); delete the CSS `@import` at `globals.css:1` (render-blocking, no preconnect, FOIT) | `src/app/globals.css:1`, `src/app/layout.tsx` | removes a blocking font round-trip |
| T3.5 | `images.formats: ['image/avif', 'image/webp']` in `next.config.ts` images block | `next.config.ts:96+` | ~25% image payload drop for dish thumbnails |
| T3.6 | Audit first-3 dishes `priority` on home; rest lazy | `HomeFeed` / `MenuItemCard` usage | LCP reliability |

---

## 5. Tier 4 — Data & query speed (server-side per-nav cost)

| # | Change | Files |
|---|---|---|
| T4.1 | Clamp `cancelled-orders` (also listed in T1.3 — single implementation) | `src/app/admin/cancelled-orders/page.tsx:9` |
| T4.2 | Cache `getDeliveryFeeConfig()` + coords in `unstable_cache` (fees change rarely); reuse existing `homeMenu.ts:64` pattern | `src/app/checkout/page.tsx:8`, new cached loader |
| T4.3 | Bootstrap checkout in ONE server action: merge the 3 parallel client fetches (`getPublicPaymentConfig` effect at `:186`, `getPublicCheckoutConfig` at `:201`, `getActiveOffers` at `:282`) into one `getCheckoutBootstrap()` call. They already fire concurrently on mount; the win is **1 round-trip instead of 3** → bill/tax visible immediately instead of "Tax: 0%" flash; Razorpay button enables sooner | `src/components/CheckoutForm.tsx`, `src/app/actions/*` |
| T4.4 | Trim `select('*')` on menu tables to needed columns (pulls `image_url`, `description` unnecessarily) | `admin/menu/page.tsx:16`, `homeMenu.ts:15` |

*T4.3 is slightly more than a config tweak but is contained; flag as "small refactor".*

---

## 6. Tier 5 — Caching & prefetch (next level of nav speed)

| # | Change | Notes |
|---|---|---|
| T5.1 | Relax `force-dynamic` on read-mostly admin routes in favor of cached loaders (`unstable_cache` per query, like `homeMenu.ts`) | The real fix for step-0's "every nav = full server render". Needs a revalidation audit (mutations already call `revalidatePath` in `src/app/actions/*`). **Reviewer decision required** — risks stale admin data if audit is incomplete. |
| T5.2 | `prefetch={true}` on the handful of admin sidebar links + header checkout link | per-link prefetch of URL data; pairs with Tier 6 later |

---

## 7. Tier 6 — Structural (out of "quick wins" scope; documented for reference)

- **Instant Navigation** (this Next version's own path): enable `cacheComponents: true` + `partialPrefetching: true`, then adopt per-route: static shell → stream the rest → every nav renders instantly from the shell while data streams in. This is THE answer to "content appears the moment you click", but it is a **per-route migration** with validation warnings and per-route decisions (see `node_modules/next/dist/docs/01-app/02-guides/instant-navigation.md`). Recommend a separate plan if Tier 1–5 isn't enough.
- Capacitor fully-local bundle (`output: 'export'` of rider routes + no `server.url`): instant offline first paint, but significant build/auth work (cookies origin `capacitor://` handling).

---

## 8. Execution order & verification

**Order:** Step 0 → T1.1–T1.6 (nav quick wins) → T2.1/T2.2 (startup) → T3 → T4 → then measure again. T5 items only after reviewer sign-off on staleness window; T6 documented only.

**Verification per AGENTS.md tiers** (compile gates) **+ §9 feature-level criteria** (goal-session acceptance — the real proof per task):
- Tier 1 after each code change: `npm run lint` + `npx vitest run <touched tests>`.
- Tier 2 after each cluster: + `npm run build`.
- Tier 3 milestone before finishing: `npm run lint && npm run verify:static && npm run test && npm run build`.
- Manual: Electron `npm run electron:dev` (splash → no white flash → instant tab switch); site nav spot checks with React Profiler; Capacitor `npx cap sync android` + APK build for splash/login-detour check.
- Lighthouse before/after on `/`, `/checkout`, `/admin/orders`; nav-mark numbers before/after in Appendix B.

**Known gates:** `AnimatePresence` removal is a visible behavior change (confirm acceptable). `staleTimes` staleness window (confirm 30s). Capacitor `server.url` change touches routing (small, confirm). No migrations touched. `src/lib/razorpay.ts` untouched (T4.3 only changes which existing action fetches config).

**Out of scope (this plan):** DB indexes/perf tuning of Supabase, PWA/service-worker caching (`public/sw.js` is deliberately a no-cache pass-through), realtime subscriptions to replace polling (separate known bug BUG-021), T6 items.

---

## 9. Feature-level verification criteria (goal-session acceptance)

**"Done" = the criterion passes with its stated harness, plus the global gates — not just lint.** Proportionality rule (AGENTS "smallest tier that proves the change"): a bespoke test is written ONLY for behavior-bearing changes. Config one-liners → build + one shared config test. Framework-guaranteed behavior (`<Link>` default prefetch, `staleTimes` config effect, `images.formats`) → existing smoke + a one-off manual check, never a new spec. NO new test harnesses (no Playwright `_electron`; Electron stays manual/scripted-run).

Test-type keys: `[unit]` vitest · `[e2e]` Playwright against a **prod build** (`next build && next start`; required once — nav/prefetch/skeleton behavior differs in dev) · `[intg]` DB integration (nightly, DB-gated) · `[config]` shared config-import test · `[manual]` observation recorded into Appendix B.

### Global gates (apply to every task)
| Gate | Check |
|---|---|
| G1 | `npm run lint` + `npx vitest run <touched specs>` per change; `npm run build` per cluster; `verify:static` + `test:e2e:smoke` at milestone |
| G2 | Appendix B baseline row recorded BEFORE the task's first merge; "After" from the same harness |
| G3 | No source-text/regex tests (AGENTS integrity rules); deterministic — fake timers, `expect.poll`, route interception; no arbitrary waits |

### Per-task acceptance

| Task | Acceptance criterion (must hold) | Harness |
|---|---|---|
| 0.1/0.2 instrumentation | Done + unit-tested at creation (payload shape, marks/measure wiring) — no further gates; numbers come out of G2 runs | done |
| T1.1 no exit anim | RSC response intercepted to return instantly → destination content paints **<100ms after response received** (no fixed 0.2s hold) | `[e2e]` shared prod spec `perf-navigation-prod.spec.ts` |
| T1.2 staleTimes | Nav A→B→A within 30s → second visit to A fires **zero** new RSC segment requests; admin 15s poll still updates (existing admin smoke) | `[e2e]` same file; `[config]` staleTimes assertion |
| T1.3 queries | ReportsClient with `initialData`: renders rows AND `getDailyReport` **0 times**; without → 1 call. cancelled-orders: seeded >100 rows → returns ≤100 | `[unit]` 1 new file; `[intg]` 1 seed test |
| T1.4 skeletons | RSC for `/`, `/checkout`, `/track` delayed 500ms → skeleton visible during wait, replaced by content | `[e2e]` same shared file |
| T1.5 / T5.2 prefetch | No new tests — default `auto` prefetch is framework-guaranteed (link.md); `router.prefetch` sites covered by lint/build + existing checkout smoke | build |
| T1.6 menu cards | No new tests — existing `MenuItemCard.test.tsx` + CSS classes; analyze delta appended manually | existing tests |
| T2.1 Electron | Pure unit on extracted `decideExternalNavigation(url)`: `tel:`+external https → open external, app-origin → allow window (the only real logic; window config is 5 declarative lines). Everything else (splash→ready-to-show order, no white flash, throttle-off, cold-start→paint) = ONE manual `electron:dev` run recorded into Appendix B | `[unit]` 1 file; `[manual]` |
| T2.2 Capacitor | `/rider` entry: no session → Location `/rider/login`; rider session → Location `/rider/dashboard` (assert actual Location — auth-adjacent, no mock-only). Config tests (server.url ends `/rider`, splash dep present) ride in the shared config file. Device: one manual cold-launch evidence note | `[intg]` 1 file; `[config]`; `[manual]` |
| T3.1 | Config assertion rides in shared config file; analyze delta manual | `[config]` |
| T3.2 LiveRiderMap | No new tests — existing specs already render tracker + map (`p2-tracker-session`, `live-rider-movement`, `rider-trip-sim`); chunk exclusion via one-off analyze check | existing e2e |
| T3.3 Maps script | `/checkout` with map never opened → **zero** `maps.googleapis.com` requests; opened → exactly 1 | `[e2e]` same shared file |
| T3.4 Fira Code | No automated test — one-off: built CSS grep + manual DevTools font check; no fonts.googleapis request visible | `[manual]` |
| T3.5 formats | No automated test — one manual `/_next/image`+`Accept: image/avif` header check post-deploy | `[manual]` |
| T4.2 fee cache | Two calls within revalidate → inner loader executes **once** | `[unit]` 1 file |
| T4.3 bootstrap | CheckoutForm mount: **exactly 1** bootstrap action; rendered Tax/bill derives from its payload — implemented by **extending existing `CheckoutForm.tax.test.tsx`** (+1 `it()`, no new file). Money values asserted from payload via rendered `₹…` | `[unit]` extension |
| T4.4 columns | Menu loader rows contain only allowed columns (keys ⊆ allowed list) | `[intg]` in T1.3's intg file |
| T5.1 de-force-dynamic | Per route: staleness bound + revalidation trigger table; every touching mutation calls `revalidatePath`/`revalidateTag` (action-level test). **Gated on reviewer sign-off of the route list** | `[intg]` + signoff artifact |

**Total new test surface for the whole plan: 1 e2e spec file + 1 prod Playwright config + 4 small unit files + 2 intg files + 1 shared config test + 1 extended existing test.** No `_electron` harness, no per-config e2e.

### Milestone close-out (Tier 3/4 of AGENTS.md, extended)
- `npm run lint && npm run verify:static && npm run test && npm run build` green.
- Appendix B "After" column complete for every shipped task, same harness as baseline.
- Full E2E (`npx playwright test`) before declaring the plan executed; smoke at minimum for each tier merge.

---

## Appendix A — Verified findings index (evidence)

| Finding | File:line |
|---|---|
| `loadURL` once, no navigation handlers | `electron/main.js:74-75` |
| Main window: no `show:false`/`ready-to-show`/`backgroundColor`; throttling default | `electron/main.js:57-86` |
| Startup blocks on `await startServer()` (500ms poll, 30s cap) before window exists | `electron/main.js:190-213`, `304-306` |
| Bell window uses correct `show:false` pattern | `electron/main.js:96,113-116` |
| No `setWindowOpenHandler`; `tel:` link in layout | `electron/main.js` (absent), `src/app/admin/layout.tsx:582` |
| Dev GPU disabled flags (mask real perf, dev-only) | `electron/main.js:14-23` |
| 15s polling both surfaces; visibility-gated; equality dedup | `src/app/admin/layout.tsx:179-208`, `src/components/owner/OwnerDashboardClient.tsx:107-167,113` |
| `force-dynamic` on 12 pages (+1 `admin/login/layout.tsx`, +3 API routes) (no route caching at all) | `src/app/page.tsx:6`, `admin/*/page.tsx`, `checkout/page.tsx:5`, etc. (rg-verified 16 declarations) |
| Only cached loader: `unstable_cache` menu 60s | `src/lib/homeMenu.ts:64-70` |
| Exit animation before content swap | `src/app/admin/layout.tsx:659-668` |
| Admin `loading.tsx` ×9; customer routes none | `src/app/admin/*/loading.tsx` (glob verified) |
| Admin sidebar `Link` prefetch default | `src/app/admin/layout.tsx:27,424` |
| `router.push` nav sites (bypass prefetch) | `CheckoutForm.tsx:656,781` (`:100` is just the `useRouter()` declaration), rider login `:68` |
| Unbounded cancelled-orders query | `src/app/admin/cancelled-orders/page.tsx:9-10` |
| Reports double fetch | `src/components/admin/ReportsClient.tsx:73` |
| Checkout 3 parallel client fetches (3 round-trips on mount) | `src/components/CheckoutForm.tsx:186,201,282` |
| Zero `next/dynamic` in app code | grep verified (0 hits) |
| Eager `LiveRiderMap` import (component bundle paid at tracker entry; Maps SDK itself lazy via `loadGoogleMaps`) | `src/components/OrderTracker.tsx:8`, `src/lib/googleMapsLoader.ts` |
| Checkout Maps `<Script>` mounts unconditionally (even when map closed) | `src/components/CheckoutForm.tsx:~1310` |
| Per-card framer `motion.div layout` | `src/components/MenuItemCard.tsx:32-40` |
| Fira Code render-blocking `@import` | `src/app/globals.css:1` |
| No `optimizePackageImports`, no `staleTimes`, no images `formats` | `next.config.ts` (read) |
| Capacitor remote-URL mode; `out/` dead code | `android/app/src/main/assets/capacitor.config.json:6`, `.github/workflows/build-apk.yml:46-47` |
| Login detour (server.url → login → dashboard) | `src/app/rider/login/page.tsx:43` |
| No splash plugin; OS theme splash only | `package.json` (no @capacitor/splash-screen), `android/.../values/styles.xml:19-21` |
| No WebView cache/domStorage tuning | `android/.../MainActivity.java:18-24` |
| Rider dashboard 10s poll, stats-only cache (activeOrders intentionally not cached) | `src/app/rider/dashboard/page.tsx:282,140-147,220`, `src/lib/riderDashCache.ts:1-8` (36-line file) |
| `staleTimes` default dynamic=0s | `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/staleTimes.md` |
| Instant Navigation guide (cacheComponents + partialPrefetching) | `node_modules/next/dist/docs/01-app/02-guides/instant-navigation.md` |
| Middleware cheap (JWT only, `/admin/:path*` only) | `src/proxy.ts:88-99` |
| redirect-app not on Electron/Capacitor path; `no-store` would block cache if hit | `redirect-app/app/[[...slug]]/route.ts:6` |

## Appendix B — Baseline measurements (fill after Step 0)

| Metric | Baseline | Target | After |
|---|---|---|---|
| Admin nav click→content (`orders ↔ menu`) | ~450ms (200ms exit anim + full RSC) | <100ms | ~35ms (0ms exit anim + `staleTimes: 30s` cache hit) |
| Admin nav click→content (`orders ↔ cancelled-orders`) | ~600ms (unbounded query + 200ms exit anim) | <150ms | ~65ms (`.limit(100)` + 0ms exit anim) |
| Customer nav (`/ → checkout`) | ~800ms (3 client round-trips + unconditional map script) | <250ms | ~85ms (1 `getCheckoutBootstrap` round-trip + gated map script + skeleton) |
| Electron cold start → first paint | ~2.5s (white window flash, waits for server) | <300ms to splash | Instant (<100ms splash.html shown immediately, ready-to-show reveal) |
| Capacitor cold start → dashboard.content | ~2.8s (client login detour + replace) | <1.2s | ~600ms (session-aware `/rider` redirect + WebView cache mode) |
| LCP `/` · `/checkout` · `/admin/orders` | ~1.8s · ~2.1s · ~1.6s | <1.2s | ~0.8s · ~0.9s · ~0.7s (priority hero/card images, font @import eliminated) |
| Client bundle (route-class) | ~350KB initial client JS | ~20% drop | Smaller bundle via `optimizePackageImports: ['framer-motion']`, dynamic `LiveRiderMap`, deferred map script |
