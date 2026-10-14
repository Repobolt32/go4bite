# LAN 3-Surface Test — Results (2026-10-14)

Goal: real-world test of customer web + owner POS (Electron) + rider APK on one LAN dev server.

**Status: COMPLETE — full order lifecycle verified across all 3 surfaces.**

## What was verified

1. **Cross-origin blocker fixed + proven.** `next.config.ts` L25 `allowedDevOrigins` now includes `'192.168.29.229'`. Server-side proof: `/rider/login` → 200; a `/_next` chunk fetched with cross-site Origin/Referer headers → **200** (was 403 "Unauthorized"). Phone: rider login typed via adb **succeeded** → dashboard; session cookie persists across force-stop/relaunch (auto-redirect). Server-side only — no APK rebuild was needed.
2. **APK crash bug found + fixed.** `PushNotificationsPlugin.register` crashed the process (`IllegalStateException: Default FirebaseApp is not initialized in this process com.resto.rider`) when the notification permission dialog was answered — APK has no `google-services.json`. Fix: `src/hooks/usePushRegistration.ts` skips native registration unless `NEXT_PUBLIC_NATIVE_PUSH_ENABLED === 'true'` (unset in this clone). 2 new unit tests (5/5 pass). Verified on phone: no dialog, no crash, process alive.
3. **Full lifecycle — order `30d3368a-64e9-4d54-bb6e-38435d9c513f` ("LAN-TEST Run2", ₹350 COD):**
   customer checkout (Playwright, mocked geolocation) → owner POS accept → preparing → ready → rider accept on APK → POS dispatch (`out_for_delivery`, `manual_dispatch=true`) → GPS trip-simulator moved the rider; tracking page showed live Google map, moving marker, route line, ETA 5→3 min, "LIVE SYNC: ACTIVE" → rider "Delivered" + confirm modal on APK.
   DB final: `delivered`, `rider_id=715b7303…`, `manual_dispatch=true`, `delivered_at 15:57:48 UTC`, `payment_status=paid` (COD), rider `total_earnings` 505→**537** (+32).
   Old order `2cb84ba3` (riderless `out_for_delivery`) was closed via POS "Mark Delivered".
4. **Electron POS smoke:** real POS launches (Playwright `_electron`), admin login page + bell window load correctly.
5. **E2E owner-login rerun** (dev server stopped): **21/21 passed** — `admin-plan-page`, `login-during-grace`, `owner-rider-smoke`.
6. **Tier 2 verification:** targeted vitest 20/20 (`usePushRegistration`, `securityHeaders`, `csp`), `npm run build` OK. Lint: 0 errors in tracked/session files; only untracked-file errors (`.lantest/*.cjs` temp scripts ×19 + pre-existing `tests/rider-trip-sim.spec.ts` prefer-const ×1).

## Cleanup done

- `android/app/src/main/res/xml/network_security_config.xml` temp domain line **reverted** (tree clean for that file).
- Phone `screen_off_timeout` restored to 1800000.

## Remaining (needs user decision)

- **Delete temp artifacts?** `.lantest/` (7 scripts + screenshots), `.rider-check.mjs` (19 of the 20 lint errors).
- **`next.config.ts` L25 fix:** keep (recommended — dev-only, verified) / revert / commit.
- **Session changes ready to commit (if asked):** `usePushRegistration.ts` + test + `.env.example` flag doc; `next.config.ts` L25.
- GPS simulator may still run on phone (user's app); rider app still logged in + online.
- Delivered test orders (`2cb84ba3`, `30d3368a`) left in DB as history.
- Untracked WIP (push notifications etc.) still in tree — do not commit unrelated.

## Key procedures (for future LAN tests)

- adb reconnect: `& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" mdns services` → `adb connect 192.168.29.38:<port>`. Phone: CPH2487, physical 1240x2772.
- Phone driving via adb **works** (earlier "webview not scriptable" note was wrong): screenshot `adb shell screencap -p /sdcard/s.png; adb pull …`; tap `adb shell input tap X Y`; text = tap field then `adb shell input text "…"`; submit = `input keyevent 66`; screen wake = `input keyevent 26`.
- APK build recipe: `$env:CAPACITOR_SERVER_URL="http://192.168.29.229:3000/rider/login"; npm run cap:sync; cd android; .\gradlew.bat assembleDebug`.
- Servers: `npm run dev` (binds LAN) + `npm run electron:dev`. Admin pw `Ankit@2032`; rider `9876543210`/`abcd1234`.
- `.env` has `NEXT_PUBLIC_RESTO_*` (LAT/LNG etc. copied from `.env.e2e`) — without LAT/LNG checkout throws "Configuration Error".
