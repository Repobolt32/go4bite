# Final Tier-4 Verification Report — 2026-10-09

Scope: full pre-deploy gate (lint → unit → integration → build → full Playwright E2E). Original run was report-only; **security must-fix list + license-integration mock fixes applied same day** (see Remediation Status). Full audit details in `docs/security-audit-2026-10-09.md`.

## Result Matrix (original run — before remediation)

| # | Phase | Command | Result | Detail |
|---|-------|---------|--------|--------|
| 1 | Lint | `npm run lint` | ✅ PASS | 0 errors, 5 warnings (unused vars in test files) |
| 2 | Unit | `npm run test` | ✅ PASS | 175 files passed, 2 skipped — 1875 tests passed, 13 skipped |
| 3 | Integration | `npm run test:integration` | ❌ FAIL | 14/19 files pass — **17 tests fail**, all in `src/tests/integration/license/` |
| 4 | Build | `npm run build` | ✅ PASS | production build clean |
| 5 | E2E | `npx playwright test` | ⚠️ PARTIAL | **54 passed / 8 failed** (62 tests, 20.6 min, 3 dev servers) |
| 6 | E2E serial rerun | `npx playwright test --workers=1` × 5 failed specs | ⚠️ 9 passed / 4 failed (6.6 min) | splits flakes from deterministic failures |

## Remediation Status (updated 2026-10-09 after fixes)

| Item | Status | Evidence |
|------|--------|----------|
| License integration (17 fails) | **✅ FIXED** | Mock `@/lib/razorpayCredentials` (`getDeploymentTenantId` → `test-tenant-uuid`) in all 4 specs; trial drill now imports `getPublicLicenseState` from `@/app/actions/licenseActions` and asserts `{locked}` not `{isLocked}`. Re-run: **18 files passed / 1 skipped, 88 tests passed, 3 skipped**. |
| SEC-1 CRON_SECRET + timing-safe | **✅ DONE** | `src/lib/cronAuth.ts` (`isCronAuthorized`, sha256+timingSafeEqual, fail-closed if secret unset); all 3 cron routes wired. Secret set in local `.env` / `.env.local`. Unit: 3 cron files / 20 tests pass. |
| SEC-2 rotate secrets | **CLOSED — declined** | Owner decision 2026-10-09: **no rotations** (local `JWT_SECRET`/`ADMIN_PASSWORD` rotated earlier this session; Supabase service-role / DB password / central key left as-is). Dashboard procedure kept in `docs/DEPLOY-CHECKLIST.md` for whenever it is wanted. |
| SEC-3 rider pw min 8 | **✅ DONE** | `createRider` + `resetRiderPassword` (`riderManagementActions.ts`) + admin UI (`RiderManagementClient.tsx`); unit tests updated to 8-char passwords. |
| SEC-4 orders-page guard | **✅ DONE** | `verifyAdminSession()` at top of `src/app/admin/orders/page.tsx` (Access Denied block, same as settings/offers). |
| SEC-5 env leakage | **✅ CLEAN** | `.env*` gitignored; no secrets in git history; `E2E_MODE`/`E2E_ALLOWED` only in gitignored `.env.e2e`; `.env.example` has `false` + warning. |
| SEC-6 deps | **✅ MAJOR / residual lint-only** | Upgraded `next@16.3.8`, `@capacitor/android@6.2.2`, `@capacitor/core@6.2.2`, `electron@42.11.12` + `npm audit fix`. Audit: **34 → 17 total, critical 0** (was 1 crit / 18 high). Remaining 6 high = eslint tooling (`eslint-config-next` chain: braces/fast-glob/micromatch) — lint-time only, no runtime path. Lint still 0 errors. |
| SEC-7 Electron .env bundle | **✅ FIXED (2026-10-09 follow-up)** | `extraResources .env` removed; packaged app reads owner `userData/env.json` instead. Installer built + scanned: no `.env` in `release/`. |
| E2E Razorpay (4 fails) | **🔴 BLOCKED (user)** | Needs real Razorpay **test** keys in `.env.e2e` or a `restaurant_payment_settings` row. Cannot invent keys. |
| E2E parallel flakes (4) | **⚠️ OPEN** | Pass with `--workers=1`. Proper fix: de-globalize `failure-path-sweep` delivery toggle / scope bell tests — not done this session. |

### Still open (for you / next session)

1. ~~Supabase + central key rotation~~ — **declined by owner**; procedure documented only.
2. **Razorpay test keys** into `.env.e2e` (or Admin → Settings → Payments) → re-run the 4 E2E fails.
3. **E2E parallel strategy** — either ship with `--workers=1` / `CI=1`, or de-globalize the sweep toggle.
4. ~~Full gate after dep upgrades~~ — **DONE**: lint 0 errors; unit 1875 PASS; build PASS; integration 88 PASS.
5. ~~Electron installer rework (SEC-7)~~ — **DONE (follow-up)**: no `.env` in installer.


---

## FAILING (original): Integration license suite (17 tests, 4 files) — **FIXED same day**

**Files (were red):**
- `src/tests/integration/license/license.happy-path.test.ts` — 4 fail (H1, H3, H5, H6)
- `src/tests/integration/license/license.sad-path.test.ts` — 6 fail (S1, S3, S4, S5, S6, S14)
- `src/tests/integration/license/locked-createorder.drill.test.ts` — 3 fail (all)
- `src/tests/integration/license/trial-lifecycle.drill.test.ts` — 4 fail (all)

**Root cause:** commit `6b75cd2` added `getDeploymentTenantId()` at the top of `createOrder` (`orderActions.ts:82-92`) which calls `supabaseAdmin...maybeSingle()`. License specs mocked `supabaseAdmin` with a chain that had no `.maybeSingle()` → `TypeError` → caught → `"Payment tenant not configured"` before license logic ran.

**Fix applied:** in all 4 specs, `vi.mock('@/lib/razorpayCredentials')` with `getDeploymentTenantId → 'test-tenant-uuid'` (and passthrough for `PaymentTenantError`). Trial drill also corrected: import `getPublicLicenseState` from `@/app/actions/licenseActions` (not `@/lib/license`) and assert `{ locked: boolean }` (not the removed `{ isLocked }` shape).

**Re-run:** `npm run test:license` → 5 files / 35 tests PASS. Full `npm run test:integration` → 18 passed / 1 skipped, 88 tests PASS.

---

## FAILING: E2E deterministic — 4 tests (env gap, not a code bug)

**Tests:**
- `src/tests/e2e/razorpay-csp.spec.ts:93` — checkout SDK loads and Pay button unlocks
- `src/tests/e2e/razorpay-csp.spec.ts:118` — payment modal opens without CSP violations
- `src/tests/e2e/state-ux-repros.spec.ts:145` — 3.3 dismiss + retry reuses a single order row
- `src/tests/e2e/state-ux-repros.spec.ts:176` — 7.3 returning after background mid-payment

**Symptom:** `expect(locator('button[type="submit"]')).toBeEnabled()` → `element(s) not found` (20s timeout). Fails identically with `--workers=1`.

**Root cause chain (verified):**
1. `src/components/CheckoutForm.tsx:1052` — Pay button renders only when `{paymentCfg.enabled && ...}` (gate predates the payment-settings WIP; commit `8924ce5` only made it dynamic)
2. `paymentCfg` ← `getPublicPaymentConfig()` → `resolveRazorpayCredentials()` → needs a `restaurant_payment_settings` row
3. DB check: **`restaurant_payment_settings` table is empty (0 rows)**
4. Fallback: `NEXT_PUBLIC_RAZORPAY_KEY_ID` — **not present in `.env` or `.env.e2e`** (both gitignored; grep = no match)
5. → `onlinePayEnabled: false` → button never renders → tests time out

`playwright.config.ts:11` documents `.env.e2e` as carrying "Razorpay test keys" — this environment was never provisioned with them. WebServer log also shows `PaymentTenantError: RAZORPAY_KEY_ID is not configured`.

**Fix for next session:** add Razorpay **test** credentials to `.env.e2e` (`NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_test_...` + secret, or paste keys via Admin → Settings → Payments so the DB row exists), then re-run `npx playwright test src/tests/e2e/razorpay-csp.spec.ts src/tests/e2e/state-ux-repros.spec.ts`.

---

## E2E flakes — 4 tests (parallel interference, pass serially)

**Tests:**
- `src/tests/e2e/cod-cancel-window.spec.ts:94` — customer cancel within grace window (TimeoutError → `/checkout/success`)
- `src/tests/e2e/cod-cancel-window.spec.ts:148` — owner bell delayed by 30s grace (`new-order-popup` visible too early)
- `src/tests/e2e/cod-happy-path.spec.ts:107` — full COD lifecycle (order never reached `preparing` after Accept)
- `src/tests/e2e/failure-path-sweep-14.spec.ts:53` — keyless distance reject (waitForURL `/checkout` timeout)

**All 4 PASSED on the serial rerun** (`--workers=1`, 9 passed / 4 failed).

**Root cause:** `playwright.config.ts` sets `fullyParallel: true` while specs mutate **shared global DB state**:
- `src/tests/e2e/failure-path-sweep.spec.ts:18` states "This file mutates GLOBAL state" and flips `app_settings.delivery_enabled` false/restore at lines 178/205. Concurrent specs then hit `[createOrder] FAILURE: Delivery is disabled in app_settings` or a checkout that won't render.
- `cod-cancel-window:148` polls an owner-bell popup polluted by other workers' test orders.
- Under full-suite parallel load, dev-server compiles + shared-state races blow the 20s navigation timeouts.

**Fix options for next session (pick one):**
1. Run E2E with `--workers=1` (or `CI=1` which already forces workers:1), or
2. Proper fix: de-globalize `failure-path-sweep` delivery toggle (serialize it, or scope toggling tests), and make popup/bell tests filter by their own order id/phone.

---

## Security must-fix list (audit 2026-10-09 — full report: `docs/security-audit-2026-10-09.md`)

Context: single-restaurant template, manual installs, **zero customers**. Fixes prioritized by real-world risk (money / trust / data loss), not severity theater.

### Fix status (this session)

| ID | Fix | Status | Notes |
|----|-----|--------|-------|
| SEC-1 | Set `CRON_SECRET`; timing-safe cron compare | **✅ DONE** | `src/lib/cronAuth.ts`; 3 cron routes; local secrets set |
| SEC-2 | Rotate `JWT_SECRET`, `ADMIN_PASSWORD`, Supabase keys, central key | **CLOSED — declined** | Owner: no rotations. Local env secrets already rotated earlier in session; Supabase/central untouched by choice. |
| SEC-3 | Rider password min 8 chars | **✅ DONE** | create + reset + admin UI + tests |
| SEC-4 | `verifyAdminSession()` on `/admin/orders` | **✅ DONE** | Access Denied block matching settings/offers |
| SEC-5 | Unset E2E/SETUP flags in prod envs | **✅ CLEAN** | gitignore + no history leaks |
| SEC-6 | Dep upgrades (capacitor/next/electron) + audit fix | **✅ DONE** | crit 0; 34→17 vulns; residual 6 high = eslint tooling only |
| SEC-7 | No Electron installer until `.env` rework | **✅ FIXED (follow-up)** | Installer rebuilt; no `.env` in `release/`; owners can now be given the installer |

### Deferred to V2 (safe with current model — do not pre-build)

- **COD OTP/captcha (I1):** prank-order risk exists but auto-cancel + owner COD toggle cover it at zero customers; build OTP only if fraud actually occurs.
- **Shared rate limiter (I2):** 24-char admin password makes login brute-force pointless; revisit with real traffic.
- **Manual refund path → Razorpay API (I5):** operating rule until wired — only mark refunded inside the Razorpay dashboard, never only in-app.
- **DB grant lockdown (I7):** RLS verified airtight via live probes; per-table grants are migration-risk work for later.
- All 12 LOW findings in the audit: acceptable for the single-restaurant model.

---

## Green (post-remediation)

- Unit: **1875 passed / 13 skipped** post-dep-upgrade (vitest 4.1.11)
- Build: **clean** post-dep-upgrade (next 16.3.8)
- Integration: **18 passed / 1 skipped, 88 tests** (license suite green)
- Lint: 0 errors

## Post-merge re-verification — thermal-printer on master (2026-10-09, later session)

Master now contains: `8804893` (merge of `thermal-printer` — Electron ESC/POS KOT + bill engine, print IPC, `getOrderForPrint` + PrintDTO, Print Bill UI, printer-settings panel, GST `tax_enabled` migration, `node-thermal-printer@^4.6.1`), `ddb8eb2` (migration added to the `scripts/apply_migrations.mjs` runner allowlist — caught by `runnerCoverage.test.ts`), `e6eafdb` (merge `origin/new` doc commits).

| Phase | Command | Result | Detail |
|-------|---------|--------|--------|
| Lint | `npm run lint` | ✅ PASS | 0 errors, 5 pre-existing warnings |
| Unit | `npm run test` | ✅ PASS | **180 files passed / 2 skipped — 1903 tests passed / 13 skipped** (182 files / 1916 tests, incl. all thermal-printer tests; was 177 files / 1875 tests pre-merge) |
| Build | `npm run build` | ✅ PASS | exit 0 |
| E2E smoke | `npm run test:e2e:smoke` | ⚠️ 12 passed / 3 failed | 15 tests, 1 worker, 11.5 min |

**Smoke failures:**
1. `src/tests/e2e/razorpay-csp.spec.ts:93` + `:118` — same known env-gap failures (Razorpay test keys missing), see deterministic list above.
2. `tests/cart-persistence.spec.ts:55` — **NEW FLAKE (not a regression).** 5-cycle cart loop: cycles 1–4 pass; cycle 5's `getByRole('button', { name: 'Add E2E Paneer Tikka to cart' })` resolved but never became clickable ("waiting for element to be visible, enabled and stable") → 120s test timeout. Customer menu was not touched by the merge (thermal changes are owner/Electron-side). Isolated re-run `npx playwright test tests/cart-persistence.spec.ts --workers=1` → **3 passed (3.0m)**.

**Other observed flake (pre-merge, during report verification):** `src/app/rider/dashboard/page.test.tsx:277` — parallel-timing failure; passes in isolation (12/12) and did not recur in the post-merge full unit run.

Not re-run post-merge: full E2E suite, `state-ux-repros` (not in smoke scope), `test:integration` (license mocks in `f8b8c3a` untouched by merge). `docs/thermal-printer-merge-handoff.md` remains untracked; `.worktrees/thermal-printer` untouched.

## Remaining work (priority order)

1. ~~Supabase key rotation~~ — **declined by owner** (no action)
2. **You:** drop Razorpay test keys into `.env.e2e` or Admin → Payments → re-run 4 E2E (only path to green Razorpay specs)
3. ~~Full unit suite after dep upgrades~~ — **DONE**: 175 files / 1875 tests PASS; `npm run build` PASS
4. Decide E2E workers strategy (`--workers=1` vs de-globalize sweep)
5. ~~Electron installer `.env` rework (SEC-7)~~ — **DONE (follow-up)**: `userData/env.json` mechanism, installer scanned clean
6. Fix `tests/cart-persistence.spec.ts:55` flake (cycle-5 add-click never stabilizes; passes in isolation) — flake-harden later
