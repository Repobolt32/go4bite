# Final Tier-4 Verification Report — 2026-10-09

Scope: full pre-deploy gate (lint → unit → integration → build → full Playwright E2E), **report-only — nothing was fixed or modified**. Git tree clean after run. Security audit findings (must-fix list) appended below; full details in `docs/security-audit-2026-10-09.md`.

## Result Matrix

| # | Phase | Command | Result | Detail |
|---|-------|---------|--------|--------|
| 1 | Lint | `npm run lint` | ✅ PASS | 0 errors, 5 warnings (unused vars in test files) |
| 2 | Unit | `npm run test` | ✅ PASS | 175 files passed, 2 skipped — 1875 tests passed, 13 skipped |
| 3 | Integration | `npm run test:integration` | ❌ FAIL | 14/19 files pass — **17 tests fail**, all in `src/tests/integration/license/` |
| 4 | Build | `npm run build` | ✅ PASS | production build clean |
| 5 | E2E | `npx playwright test` | ⚠️ PARTIAL | **54 passed / 8 failed** (62 tests, 20.6 min, 3 dev servers) |
| 6 | E2E serial rerun | `npx playwright test --workers=1` × 5 failed specs | ⚠️ 9 passed / 4 failed (6.6 min) | splits flakes from deterministic failures |

---

## FAILING: Integration license suite (17 tests, 4 files)

**Files (all red):**
- `src/tests/integration/license/license.happy-path.test.ts` — 4 fail (H1, H3, H5, H6)
- `src/tests/integration/license/license.sad-path.test.ts` — 6 fail (S1, S3, S4, S5, S6, S14)
- `src/tests/integration/license/locked-createorder.drill.test.ts` — 3 fail (all)
- `src/tests/integration/license/trial-lifecycle.drill.test.ts` — 4 fail (all)

**Root cause:** commit `6b75cd2` (2026-09-30, "stamp deployment tenant on createOrder with fail-closed config guard") added a `getDeploymentTenantId()` guard at the top of `createOrder` (`src/app/actions/orderActions.ts:84-95`). It queries via `supabaseAdmin...maybeSingle()` (`src/lib/razorpayCredentials.ts:35`). The license specs `vi.mock('@/lib/supabaseAdmin')` with a chain that **has no `.maybeSingle()` link** (grep in that dir: 0 occurrences) →

1. `TypeError: supabaseAdmin.from(...).select(...).eq(...).maybeSingle is not a function`
2. caught by createOrder → returns `{ success: false, error: "Payment tenant not configured" }`
3. every assertion that expects an order (or a license-specific error message) fails **before license logic ever runs**

Evidence: `expected 'Payment tenant not configured' to contain 'temporarily unavailable'` (S1, S5, locked drill). The commit updated unit tests but never touched these integration mocks. `test:integration` exit code = 1.

**Impact:** license-gate integration coverage is currently vacuous — failing at step zero, not actually exercising the license gate.

**Fix for next session:** in each of the 4 spec files, mock `@/lib/razorpayCredentials` (`getDeploymentTenantId` → test tenant id / `PaymentTenantError` as the scenario requires) or extend the `supabaseAdmin` mock chain with `.maybeSingle()` + a `restaurants` row for `NEXT_PUBLIC_RESTO_ID`. Re-run `npm run test:integration`.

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

### Fix in this session (before first real restaurant)

| ID | Fix | Effort | Why now |
|----|-----|--------|---------|
| SEC-1 | Set `CRON_SECRET` in production env; switch cron compare to `timingSafeEqual` | config + 10 min code | Unset today → auto-refund/reconcile silently dead; first refund would never land (trust loss). Covers audit I6/L2. |
| SEC-2 | Rotate `JWT_SECRET`, `ADMIN_PASSWORD`, both Supabase service keys, central license key | config only | Free while zero customers; retires every secret the audit found sitting in files. |
| SEC-3 | Rider password minimum 8 chars at creation (`riderManagementActions.ts`) | ~5 lines | 4-char floor today = brute-forceable rider accounts (audit L11). |
| SEC-4 | Add `verifyAdminSession()` guard to `src/app/admin/orders/page.tsx` | ~5 lines | Only admin page without a server-side check; relies on proxy alone (audit I3). |
| SEC-5 | Ensure `E2E_MODE`/`E2E_ALLOWED`/`SETUP_TOKEN` unset in production envs | config check | Dev bypass flags must never exist in prod (verified guard exists, env hygiene). |
| SEC-6 | `npm audit fix` + upgrade `@capacitor/android` ≥6.2.2, `next` >16.3.7, `electron` patched 42.x | ~1 hr + full gate | 1 critical (rider APK) + 18 high in tree (audit I4). Run `npm run verify:predeploy` after. |
| SEC-7 | Decision: do **not** distribute the Electron desktop installer until its `.env`-bundling is reworked (audit C1) | decision now, rework later | Installer ships full server secrets + central license key as plaintext; rework = fetch config at runtime instead of bundling. Until then, owners use the browser URL. |

### Deferred to V2 (safe with current model — do not pre-build)

- **COD OTP/captcha (I1):** prank-order risk exists but auto-cancel + owner COD toggle cover it at zero customers; build OTP only if fraud actually occurs.
- **Shared rate limiter (I2):** 24-char admin password makes login brute-force pointless; revisit with real traffic.
- **Manual refund path → Razorpay API (I5):** operating rule until wired — only mark refunded inside the Razorpay dashboard, never only in-app.
- **DB grant lockdown (I7):** RLS verified airtight via live probes; per-table grants are migration-risk work for later.
- All 12 LOW findings in the audit: acceptable for the single-restaurant model.

---

## Green (no action needed)

- Lint: 0 errors (5 cosmetic warnings in test files: `menuImportActions`, `onboardingActions`, `MapPinPicker`, `setupGate`, `clone-lib`)
- Unit: 1875 passed / 13 skipped across 177 files
- Build: clean production build
- Integration non-license: 14/19 files pass (COD, payments, usage-credit, etc.)
- E2E: 54/62 — cart persistence, admin, rider, route audit, offers/discount, owner-rider smoke, settlement, license E2E (port 3002), search/offline, double-click repro, failure-path sweep (non-14), batch merge, w2-w5 verification

## Suggested next-session order (merged: test failures + security)

1. SEC-2 key rotation + SEC-1/SEC-5 env config (config-only, fastest)
2. SEC-4 orders-page guard + SEC-3 rider password floor (small code, targeted tests)
3. E2E Razorpay env keys → clears 4 E2E failures (env-only, needs test keys)
4. License integration mock update → clears 17 integration failures
5. Decide E2E parallel strategy (workers=1 vs de-globalizing sweep toggle)
6. SEC-6 dependency upgrades → re-run `npm run verify:predeploy` for a clean full gate
7. SEC-1 cron timing-safe compare (fold into step 1 if convenient)

Deferred (V2): COD OTP, shared rate limiter, refund→Razorpay wiring, DB grant lockdown, Electron config rework (SEC-7 distribution ban stays until then).
