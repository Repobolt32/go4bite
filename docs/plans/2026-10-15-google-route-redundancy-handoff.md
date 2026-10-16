# Handoff: Redundant Google Route Calls per Trip

Status: **superseded by `docs/plans/2026-10-15-google-route-redundancy-plan.md` — all open TODOs resolved there (doc research via tavily; Context7 has no Routes API v2 index).**

## The issue

Per order, current code pays Google for **two identical `computeRoutes` calls** (checkout + trip start). User flagged: not industry standard, "2 route + 1 matrix + 2 map loads + n opens" per trip is bloated. Free tier is NOT an accepted justification.

## Findings (all verified live, not assumed)

### 1. The duplicate — same endpoint, same body, only field mask differs

| | Checkout call | Trip-start call |
|---|---|---|
| Entry | `orderActions.ts:211` → `getGoogleMapsRouteData` (`distanceActions.ts:80`) | `startRiding`/dispatch → `ensureOrderRoutePolyline` (`orderRoute.ts:15`) → `fetchRoutePolyline` (`distanceActions.ts:147`) |
| Endpoint | `routes.googleapis.com/directions/v2:computeRoutes` (`distanceActions.ts:50`) | same (shared `postComputeRoutes`) |
| Body | origin=resto, dest=order, `travelMode: DRIVE`, `requestedReferenceRoutes: SHORTER_DISTANCE` (`:121-128`) | **byte-identical** (`:157-164`) |
| Field mask | `routes.distanceMeters,routes.duration,routes.routeLabels` (`:129`) — **no polyline** | `…,routes.polyline.encodedPolyline` (`:165`) |

Checkout result stored on order: `distance_km`, `duration_seconds` (`orderActions.ts:375-376`). Polyline thrown away (never requested).

### 2. Origin of the trip-start call (past commits)

- `a05c039` 2026-10-15 `feat(tracking): store one road route per order at trip start` — added `orderRoute.ts` + `fetchRoutePolyline`
- `261c272` 2026-10-15 `fix(tracking): ensure route on dispatch, straight-line ETA fallback…` — extended to dispatch paths
- Rationale written in `docs/DELIVERY-TRACKING-DIAGNOSIS-2026-10-15.md:139`: pricing check ($5/1k, 10k free cap) → "monthly cost ≈ ₹0". Functional bug it fixed: manual dispatch never got a polyline → ETA froze (`docs/plans/2026-10-15-tracking-fixes-handoff.md:13`).
- Original spec never wanted a second call: `.planning/ETA-SPEC.md` = prep+travel+buffer, one-time ETA, "no live re-estimation"; `.planning/project-summary.md:239` one server-side Routes call.

### 3. Measured volumes & cost (live DB + official pricing list)

- Route fetches **all-time: 14** (`orders.route_polyline IS NOT NULL`). This trip's 2 orders: fetched 15:08:16 & 15:08:25 UTC.
- Pricing (official list, verified 2026-10-15): Compute Routes Essentials **$5/1k after 10k free/mo**; Route Matrix Essentials $5/1k elements after 10k free; Dynamic Maps $7/1k loads after 10k free. Since Mar 2025 the $200 credit was replaced by 10k-free-per-SKU. India pricing list exists (separate, usually cheaper SKUs).
- Location writes never touch Google (~4-6 POST/min own backend; history 300 rows/240 kB). Marker updates on an open map = $0.

### 4. All other Google call sites (for the plan's blast-radius)

- `distanceActions.ts:301` `computeRouteMatrix` — dispatch batch gate; 120s in-memory leg cache (`tripRouteCache.ts`, `matrixLegKey` rounded-coords)
- `quoteDeliveryFee` (`distanceActions.ts:182`) — per checkout pin-drop → `getGoogleMapsRouteData` (60/min per-IP + 240/min global backstop rate limits)
- `ownerActions.ts:788,806,1155,1173` — batch recompute → `getGoogleMapsRouteData`
- `getGoogleMapsTripRouteData` (`distanceActions.ts:210`) — separate trip-route path (combineAndDispatch)
- Map JS loads: `googleMapsLoader.ts:9` + `CheckoutForm.tsx:1253` (Dynamic Maps SKU per page-open only)

### 5. Proposed fix (draft — MUST be validated in planning, not trusted as-is)

1. Field mask `:129` += `routes.polyline.encodedPolyline` (claim to verify: field-mask fields add no cost)
2. `getGoogleMapsRouteData` returns polyline; `createOrder` stores it (`route_polyline` column exists)
3. `ensureOrderRoutePolyline` unchanged — early-return `orderRoute.ts:29` starves the second call for all new orders; remains fallback for pre-fix orders
4. Acceptance: fresh order → `route_polyline` set + `route_fetched_at = NULL`; `orderRoute` tests green

## Open verification TODOs for next session (no assumptions)

- [ ] Context7 / Routes API docs: polyline returned for `SHORTER_DISTANCE` reference routes; field-mask extension free (prod already proves polyline returns — 14 fetches — but confirm officially)
- [ ] `RouteData` type (`src/lib/distance.ts`) + every consumer of `getGoogleMapsRouteData` return shape (orderActions, quoteDeliveryFee, ownerActions×4, tests)
- [ ] Exact insert site in `createOrder`/`quoteOrder` for `route_polyline`; proximity-override path (`:111-114`) returns no polyline → decide fallback behavior
- [ ] Whether `quoteDeliveryFee` pin-drop callers need polyline or must ignore it
- [ ] Cost table to present: before (2+1+2+n) vs after (0+1+2+n) per trip
- [ ] Process rule to add to plan/AGENTS.md: *grep existing call sites for the same endpoint + check past commits before adding any billable API call; reuse or justify*

## Side context (this session's earlier tracking bug — closed)

Live repro: pipeline healthy end-to-end when armed (sim 1Hz mock → FLP paces to ~9s → POST → DB rows → ETA recompute → customer map). Failing window 20:37–21:39 IST attributed to OnePlus **superpower mode** freezing background/location + rider app absent from doze whitelist (`dumpsys deviceidle whitelist` = only `com.oneplus.backuprestore`). Device clock ~30 min slow. Watchers: `pty_1e662d3f` (adb logcat), `pty_d13293e5` (`live_trip_watch.mjs`).
