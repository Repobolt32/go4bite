# Rider Tracking Fixes — Session Handoff (2026-10-15)

Continuation point for the next session. Companion plan: `docs/plans/2026-10-15-rider-tracking-fixes.md`.

## Status

- **Code: complete and verified, UNCOMMITTED** (branch `master` @ `dbad045`; 15 modified, 2 new source files — see git list below).
- **Remaining blocker: on-device diagnosis.** The live trip wrote zero GPS fixes; the exact silent failure mode needs the phone's Logcat. **Wireless debugging is now ON** on the phone → next session starts at Task 0 below.
- The JS half of the fix ships via a Vercel deploy (the installed APK loads `https://go4bite.vercel.app/rider/login` from `android/app/src/main/assets/capacitor.config.json`). The Java half (`uploadError` emitter) needs an APK rebuild.

## Root causes found from the live trip (order `65d543ae-e9b5-4831-9a6d-b9906d3aaa80`, rider `715b7303-...`)

1. **Manual dispatch never fetched the road route** → `route_polyline`/`route_fetched_at` null → straight-line map + no live ETA. (`dispatchOrder` owner branches; `startRiding` was the only path that fetched.)
2. **No route ⇒ no ETA stamp** → `recordRiderLocation` skipped orders without a polyline, so `eta_minutes` froze at 43 all trip.
3. **Native GPS silently wrote nothing** — 4 Logcat-only failure modes: (a) fine-location denied → plugin rejects; (b) Android 12+ blocked background FGS start → plugin resolves `{started:false}` and the hook treated it as success (zero writers, no web fallback); (c) `startForeground()` throw → service stops silently; (d) upload 401/4xx/network → swallowed. Plus (e) the hook read `process.env.CAPACITOR_SERVER_URL`, which Next.js replaces with `''` in client bundles, so a capacitor-local origin would post to an unreachable URL.
4. Realtime/read path, staleness UX and bearer-UUID privacy were verified **working** (WS SUBSCRIBED, `Live Sync: ACTIVE`, anon SELECT only on `rider_locations`); they simply received zero writes.

## What changed

| File | Change |
|------|--------|
| `src/lib/orderRoute.ts` **(new)** | `ensureOrderRoutePolyline(orderId)` — reads order, skips if polyline exists or dest coords missing, calls `fetchRoutePolyline(resto→order)`, stores it. Best-effort: returns `string \| null`, never throws. |
| `src/app/actions/ownerActions.ts` | `dispatchOrder` riderless branch **and** rider/batch branch now `await ensureOrderRoutePolyline(...)` per dispatched id. |
| `src/app/actions/riderActions.server.ts` | `startRiding` delegates to the shared helper (inline fetch/update removed); import swap only. |
| `src/lib/riderLocationWrite.ts` | Select gains `lat, lng`; when no polyline, ETA = `ceil(haversineKm(fix→dest) × 1.3 / avgSpeedKmh × 60)`, min 1 (BUG-060 constants). ETA can no longer freeze. |
| `src/hooks/useBackgroundLocation.ts` | Surfaces every native failure: reject → `setGeoError` + `onLocationError`; `{started:false}` → throw → same + web fallback; new `uploadError` listener (message: "Location sync is failing — check your connection or log in again."); refuses native start when base URL isn't `http(s)` ("Location tracking is not configured for this app build."); reads `NEXT_PUBLIC_CAPACITOR_SERVER_URL` (parse via `new URL().origin`). |
| `android/.../LocationSyncService.java` | `UploadErrorListener` + `consecutiveUploadFailures`; fires once at the 3rd consecutive failure (401 / ≥400 / exception), resets on success, 429 not counted; cleared in `onDestroy`. |
| `android/.../LocationSyncPlugin.java` | `EVENT_UPLOAD_ERROR = "uploadError"`; `load()` registers `setUploadErrorListener(this::emitUploadError)`; cleared on `stopTracking`; `emitUploadError(int code)` → `notifyListeners`. |
| `.env.example`, `scripts/lib/clone-lib.mjs`, `scripts/clone.mjs` | Carry `NEXT_PUBLIC_CAPACITOR_SERVER_URL` (`setLine`, appended when absent) so clones/deploys set it. |

## Verification evidence (this session)

- Fixes VC: `npx vitest run src/tests/unit/lib/orderRoute.test.ts src/tests/unit/lib/riderLocationWrite.test.ts src/tests/unit/actions/bug-046-dispatch-atomic.test.ts` → **RED first (4 failed)**, then **129 passed** across the touched set (incl. `ownerActions`, `ownerSearchDispatch`, `riderLocationRoute`, `trackActions-rider-location`, `riderActions`).
- Hook VC: `npx vitest run src/tests/unit/hooks/useBackgroundLocation.test.tsx` → **RED first (6 failed)**, then **20/20 passed**.
- Full suite: `npm run test` → **215 files passed / 2 skipped; 2104 tests passed / 12 skipped / 0 failed**.
- Lint+typecheck: `npm run lint` → **0 errors** (25 pre-existing warnings).
- Java: `android\gradlew.bat :app:compileDebugJavaWithJavac --console=plain` → **BUILD SUCCESSFUL**.
- Red→green tests encode the bugs: missing route helper delegation, missing straight-line ETA, dispatch not ensuring the route, `{started:false}` treated as success, uploadError never surfaced, capacitor-local misconfig, and the two env-name tests now asserting `NEXT_PUBLIC_CAPACITOR_SERVER_URL`.

## Next session runbook

### Task 0 — device diagnosis (wireless debugging already enabled)

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
# Phone: Developer options → Wireless debugging → "Pair device with pairing code"
& $adb pair <PHONE_IP>:<PAIR_PORT>       # enter the 6-digit code from the phone
& $adb connect <PHONE_IP>:<DEBUG_PORT>   # the IP:port shown on the Wireless-debugging screen
& $adb devices                            # expect one device, state "device"

# 1) Dump what's already buffered (the failed-trip evidence may still be there)
& $adb logcat -d -v time | Select-String -Pattern "LocationSync|Capacitor|chromium|ForegroundService"

# 2) Live capture during a fresh trip, to stderr file:
& $adb logcat -v time | Tee-Object -FilePath "$env:TEMP\location_sync.log" | Select-String "LocationSync"
```

What to look for per failure mode:
- `Location permission denied` → mode (a); rider never granted precise location.
- `startForegroundService() not allowed` or `startForeground() not allowed` → mode (b)/(c).
- `Upload rejected with 401` / `Upload failed with HTTP 4xx` / `Upload threw` → mode (d); note whether the URL in the service is `https://go4bite.vercel.app/api/rider/location`.
- No `LocationSync` lines at all while "online" with an active order → the hook never started the service (JS side), check `chromium` console lines for `Native location sync failed to start`.

### Task 1 — deploy the JS fixes

- Deploy `master` to Vercel (**do not deploy the fix only after the APK rebuild** — the installed APK picks JS up from the deploy).
- Set `NEXT_PUBLIC_CAPACITOR_SERVER_URL=https://go4bite.vercel.app` in the Vercel project env (local `.env` may lack it; harmless for prod since the WebView origin is already https, but required for offline/capacitor-local builds).
- Optionally remove the stale out_for_delivery rows' frozen state after the next successful trip: orders `a1a88180`, `c56ddf1d`, `3d64a7ee`, `b9c85d47` (all null route/ETA — they had no rider fixes).

### Task 2 — rebuild + reinstall the APK (Java emitter only)

```powershell
$env:CAPACITOR_SERVER_URL="https://go4bite.vercel.app/rider/login"
$env:NEXT_PUBLIC_CAPACITOR_SERVER_URL="https://go4bite.vercel.app"
npm run cap:sync
cd android; .\gradlew.bat assembleDebug
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r app\build\outputs\apk\debug\app-debug.apk
```

Without `CAPACITOR_SERVER_URL` set, `cap:sync` bakes `http://localhost:3000/rider/login` into `android/app/src/main/assets/capacitor.config.json` — the current asset correctly points at prod; keep it that way.

### Task 3 — proof trip

- Place an order, dispatch it **manually** (this was the failing path), ride it.
- Watch live: `node scripts/live_trip_watch.mjs` (polls DB every 3s; prints ORDER/FIX/RIDER + recomputed ETA cross-check) and `node scripts/live_probe.mjs` for a raw dump. Optionally `scripts/prod_track_observer.mjs` for the customer page.
- Pass criteria: `rider_locations` rows arrive at ~10s cadence; `orders.latest_lat/lng` + `eta_last_updated` move; `eta_minutes` recomputes (not frozen); map draws the road polyline; Logcat shows no upload failures.

## Open items / notes

- **Nothing is committed.** Node modules untouched; no files deleted/moved. `git status` shows the 15 modified + `src/lib/orderRoute.ts`, `src/tests/unit/lib/orderRoute.test.ts`, `docs/plans/2026-10-15-rider-tracking-fixes.md`, and 6 `scripts/*.mjs`.
- `scripts/backfill_active_routes.mjs`, `scripts/check_active_orders.mjs`, `scripts/test_route.mjs` are untracked and **not authored in this session** — probably yours; they backfill/check routes for stuck orders. Not modified.
- PTY tooling was flaky (spawn failed twice); the Gradle compile was run inline instead.
- Unmerged branch `new` (`e92c8ca`, 1 commit: bearer-capability order lookup + persist rider session refresh) — unrelated to this work, still unmerged.
- Verification tiers per `AGENTS.md`: tiers 1–2 done (lint + touched tests + full unit + Java compile). Tier 4 (E2E/predeploy) not run.
