# TODO

Security-audit fix list for next session (added 2026-11-18). Item numbering kept from the audit entry; the prior items 1–3 (fixed product bugs) were removed. Full evidence for every finding: local, **git-ignored** `AUDIT.md` — do not commit or push it; delete after fixes. Items 5–7 are the pre-launch minimum bar; item 8 records a knowingly accepted risk; the remaining Medium/Low findings are indexed at the bottom.

---

## Worst offenders by business damage (verified 2026-11-22)

Source: code verification of 16 reported bugs. These five carry the most business damage. The other 11 were triaged separately (7 fixed in this pass with TDD: #2, #3, #5, #7, #8, #9, #16; #4, #13, #14 deferred as non-MVP; #12 by design). Evidence is from code inspection at the cited lines.

- [x] **#15 — Licensing fails open: blank `plan_expiry` = free forever (platform revenue loss).**
  `src/lib/license.ts:71-86` maps null/blank/malformed `plan_expiry` to `fail_open`; `createOrder`/`quoteOrder` block only the `'locked'` state (`src/app/actions/orderActions.ts:475-485`). The 6-hour fail-open budget only covers fetch failures (`license.ts:117-133,194`), so a clean read of a blank expiry stays open indefinitely. Integration test S6 already records it as a "free-forever loophole" (`src/tests/integration/license/license.sad-path.test.ts:263-270`).
  **Fix:** fail closed on missing/unparseable expiry (or short bounded grace), keep fetch-error fail-open budgeted; update S6/S7 tests.
  **Done:** `evaluateState` now returns `locked` for NaN expiry (null/blank/garbage); unit + integration S6/S7 updated.

- [x] **#10 — "Undo" refund corrupts state: `payment_status=refunded` + `refund_status=pending` (double-refund risk).**
  Refund completion sets both fields to `'refunded'` (`src/lib/refundExecution.ts:164-171`). Undo (`refund_status='pending'`) only patches `payment_status` when it is still `'paid'` (`src/app/actions/orderActions.ts:1484-1491`), so after a completed refund it stays `'refunded'` while refund_status flips to pending. The order then renders in both admin tabs (`CancelledOrdersClient.tsx:45,49`), and the Razorpay refund is not reversed — an operator acting on "pending" can refund twice.
  **Fix:** on undo set `payment_status='requires_refund'` (or restore `'paid'`) when the provider refund already executed, or block undo after execution; test the post-undo pair + tab membership.
  **Done:** undo from `refunded` now also writes `payment_status='requires_refund'`; regression test added.

- [x] **#1 — COD orders silently auto-cancel after 5 min if the owner does not tap Accept.**
  pg_cron `auto-reject-expired-orders` runs every 30s (`supabase/migrations/20260519100000_phase5_owner_dashboard.sql:74-79`); `auto_reject_minutes DEFAULT 5` (`:16`); the function flips `confirmed` → `cancelled` (`supabase/migrations/20261111000100_auto_cancel_refund_amount.sql:40-41`). COD orders are inserted as `confirmed` (`src/app/actions/orderActions.ts:551`) and Accept is the only escape (`src/app/actions/ownerActions.ts:96,133`). Paid orders become `requires_refund`.
  **Fix:** pick policy — longer default, per-clone override, loud owner notification/countdown, or grace period; add a test for the chosen policy.
  **Done:** default raised to 30 minutes with a 10-minute floor (migration, onboarding, clone config, settings UI, owner validation, cron function clamp).

- [x] **#11 — Admin force-delivered skips rider earnings, pickup proof, GPS, and batch order (latent).**
  `src/app/actions/adminActions.ts:42,166-175` allows `out_for_delivery → delivered` with a bare update: never calls `deliver_order`, so `rider_earning`, `total_deliveries`, `total_earnings` are not credited (`supabase/migrations/20261030000001_deliver_order_credits_earning.sql:22-42`); also skips pickup-OTP proof, GPS proximity, and batch stop-1-first rules enforced on the rider path (`src/app/actions/riderActions.server.ts:719-783`). No live UI currently calls this transition, so it is one wire-up away from rider pay disputes.
  **Fix:** route admin delivered through `ownerConfirmDelivery`/`deliver_order`, or forbid the direct transition; add a regression test.
  **Done:** admin `updateOrderStatus` refuses `delivered` when a rider is assigned; riderless deliveries keep the owner mark-delivered behavior.

- [x] **#6 — `/admin/menu` renders the full live editor without admin login.**
  `src/app/admin/menu/page.tsx:9-20` omits `requireAdminSession` (guard exists: `src/lib/adminGuard.ts:4-8`; other admin pages such as offers/settings/orders call it). No middleware exists, and public RLS lets the page read the live catalog, so an unauthenticated visitor sees the complete editing UI plus menu data. Writes fail because `adminActions` checks auth.
  **Fix:** add `await requireAdminSession()` at the top of the page (one line).
  **Done:** page now awaits `requireAdminSession()` before any data read; redirect test covers unauthenticated and non-admin sessions.

---

## 4. Transient auth-DB errors feed the 3-strike logout (PRE-EXISTING — approval required)

**Files:** `src/lib/auth.ts:135` (riders-read error → `{success:false}`), `src/app/actions/riderActions.server.ts:992-999` (→ `authExpired: true`), `src/app/rider/dashboard/page.tsx:226-234` (3 strikes → forced logout)

**Why it happens (verified 2026-11-18):** `src/lib/auth.ts:135` returns `{ success:false, error:'Unauthorized' }` for **any** riders-row read failure (`if (error || !rider)`) — a network/5xx PostgREST error is indistinguishable from an invalid/expired token. The dashboard comment at `src/app/rider/dashboard/page.tsx:223-225` says only "definitive" expiries count toward the 3-strike logout, but during a DB blip every poll returns `authExpired: true`, so 3 polls ≈ 30 s of DB trouble = forced logout.

**Recommended approach (AGENTS.md requires explicit approval for `src/lib/auth.ts` — confirm the approach at the start of the fix session):**
- Option A (preferred): add a third state to `verifyRiderToken` — e.g. `unavailable?: true` (or `reason: 'invalid' | 'unavailable'`). Set `unavailable` only for non-PGRST116 DB errors (PGRST116 = row missing → genuinely invalid token). Keep the `catch` (bad signature) as invalid.
- Callers: on the dashboard poll path only, map `unavailable` → omit the section (`undefined`, same timeout pattern the dashboard poll already uses) and do **not** increment the auth-expiry streak. Keep `authExpired: true` strictly for invalid token / epoch bump / deactivation. One-shot actions (accept order, etc.) should keep failing closed on `unavailable` — denying the operation is correct there.
- Option B (fallback): leave `auth.ts` alone and make the client require 3 strikes *within a time window* or on distinct error kinds — but the server still lies about the cause, so this is a worse fix.

**Tests:** `auth.ts` unit — DB error object (non-PGRST116) → `unavailable`; bad signature / row-missing → invalid. Dashboard test — three consecutive `unavailable` polls keep state and don't log out; epoch bump still does (existing behavior). Verify: `npm run lint` + `npx vitest run <touched test files>` + `npm run build`.

---

## 5. Upgrade `next` — critical advisories on the installed framework (CRITICAL — do first)

**Files:** `package.json:56` (`"next": "^16.3.8"`), `package-lock.json:9429-9430`. Fix also needed for `follow-redirects` (`package-lock.json:7258`, pulled via `razorpay@2.9.6 → axios@1.20.0`).

**Evidence (re-verified 2026-11-18 via `npm audit --omit=dev`):**
- `next 16.0.0–16.4.4` **critical**: GHSA-2464-fhr4-w9xw (unauth RCE in Image Optimization when SVG is used), GHSA-673q-mjm6-r5xr (unauth RCE in `use cache` typed arrays), GHSA-p3m5-59mp-jv5r (DoS via App Router Server Actions), GHSA-mfr8-8qww-v76h + GHSA-vc7v-qv4w-wrv8 (cache leaks across root params).
- `follow-redirects 1.16.0` **high**: GHSA-q3jh-wrc6-jgq8, GHSA-8r9p-f939-6h3c, GHSA-mrwp-f3q8-3g9p (credential headers can follow redirects).
- Both report `fixAvailable: true`.

**Current exposure:** the Server-Actions DoS is fully reachable without login — this app's public actions (`createOrder`, `getMenuData`, `getActiveOffers`, …) are exactly that surface. The SVG RCE is mitigated **for now** (uploads block SVG at `src/app/actions/adminActions.ts:898-900`; `dangerouslyAllowSVG` is off), and the `use cache` RCE is not currently reachable (app uses `unstable_cache`) — do not rely on either staying true.

**Fix:**
1. Upgrade `next` past 16.4.4 (newest patched 16.x; `npm audit` confirms the exact version). Read the upgrade notes in `node_modules/next/dist/docs/` first per the AGENTS.md Next.js rule; this repo already uses the `src/proxy.ts` convention, so expect no middleware rename work.
2. `npm audit fix` (plain — **never** `npm audit fix --force`, per the audit protocol) for follow-redirects. If the razorpay→axios chain pins it, add `"follow-redirects": "^1.16.1"` to the existing `overrides` block in `package.json:128-130` (same pattern as the postcss pin).
3. Do not combine with other changes (one commit: lockfile + package.json only).

**Verify (framework bump = milestone tier):** `npm audit --omit=dev` clean of critical/high → `npm run lint && npm run verify:static && npm run test && npm run build` → `npm run test:e2e:smoke` (Razorpay CSP spec is the most likely to break) → if shipping the desktop app: `npm run preelectron:build` and confirm the standalone bundle still assembles. Rollback = revert `package.json` + `package-lock.json`.

---

## 6. APK signing key + plaintext password are copied into every clone (HIGH — fix before the first external clone)

**Files:** `android/release.keystore`, `android/release.keystore.password.txt` (both untracked: `.gitignore:33-36` ignores `*.keystore`, `:58` ignores `*.txt` — so **not** in Git history), `scripts/clone.mjs:49-59` (copy filter), `scripts/lib/clone-lib.mjs:5-10` (SKIP set — contains `node_modules`, `.next`, `.git`, `release`, … but **not** `android`).

**Current behavior (verified 2026-11-18):** `fs.cpSync(root, dest, {filter})` skips only first-segment SKIP entries, `android/.gradle`, `android/app/build` and `.env*` basenames — so the keystore **and its plaintext password file** land in every directory produced by `npm run clone`. Clone recipients = restaurant owners/contractors, i.e. people outside your trust boundary. CI already signs releases from secrets (`.github/workflows/build-apk.yml:18,101-107` → `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD`), so the local files are only needed for local builds.

**Blast radius:** one leaked key = malicious APKs signed as your app. Update-path risk depends on distribution: with Play App Signing you rotate the upload key in the Play Console; with sideloaded APKs, an attacker-signed build can't overwrite an install signed by the real key — but *anyone* can ship a "legitimately signed" app, and if the real key leaks it can be used to sign updates that install over yours. Also note the clone script rewrites only `package.json`, `electron/package.json` and `strings.xml` (`scripts/clone.mjs:62-74`) — the Android `applicationId` is not per-clone (confirm in `android/app/build.gradle`), so all clones share one signing/install identity.

**Fix:**
1. Move both files outside the repo (e.g. a user-profile keys directory) and update the local-build notes; CI is already independent.
2. Belt and braces: exclude `*.keystore`, `*.p12`, `*.jks` and `*keystore*password*` in the `clone.mjs` filter + `shouldSkipCopy`.
3. Add a static gate in `scripts/check-static-gates.mjs` that fails if a keystore/password file exists in the tree (prevents regression).
4. Rotation decision: if any clone directory has ever left your machine, generate a new keystore and rotate (Play Console upload key if using Play Signing). Keep an offline backup — losing the key blocks updates.

**Verify:** `node scripts/clone.mjs --dry-run` (dry-run mode exists) → no keystore/password copied; `npm run verify:static`; `git status` clean.

---

## 7. `runRefundRecovery` is a session-free export from a `'use server'` module (MEDIUM — cheap money-adjacent fix)

**Files:** `src/app/actions/ownerActions.ts:1324-1328` (authed wrapper `recoverStuckRefunds` → `verifyAdminSession`), `:1334-1338` (session-free core exported with the HUNT-015a comment), `src/app/api/cron/recover-refunds/route.ts:33-34` (dynamic `import('@/app/actions/ownerActions')` → `runRefundRecovery`). Tests that bind to the current export path: `src/tests/unit/actions/ownerActions.test.ts:2630-2845`, `src/tests/unit/api/cron/recover-refunds.test.ts:5-10`, `src/tests/unit/security/vc-3.6-cron-secret-failclosed.test.ts:6-11`.

**Current behavior (confirmed):** every export of a `'use server'` module becomes an invocable server action. `runRefundRecovery` has no session check — anyone who can present its action ID can invoke it (action IDs ship/derive from the client bundle; the crypto keys are bundle-embedded, so this is not a real barrier). The function sweeps `orders.payment_status = 'refund_processing'` and calls Razorpay fetch/refund per row.

**Why it matters:** unauthenticated money-adjacent entry point + provider-call amplification; it bypasses the admin gate the wrapper enforces and can force the refund sweep outside the daily cron.

**Fix (do not just delete `export` — it breaks the cron):**
1. Create `src/lib/refundRecovery.ts` (**no** `'use server'`); move the function body there, importing its deps (`supabaseAdmin`, `logger`, refund helpers from `refundExecution.ts` / `refundAmount.ts`, razorpay credential helpers). Keep the return shape identical.
2. `ownerActions.ts`: `import { runRefundRecovery } from '@/lib/refundRecovery'`, keep the authed wrapper, delete the export (and any now-unused imports — lint will flag them).
3. `recover-refunds/route.ts`: import from `@/lib/refundRecovery` instead of `@/app/actions/ownerActions`.
4. Update the three test files to import/mock `@/lib/refundRecovery`.
5. Re-grep for other session-free exports in `'use server'` modules as a regression sweep (the audit found only this one).

**Verify:** `npm run lint`; `npx vitest run src/tests/unit/actions/ownerActions.test.ts src/tests/unit/api/cron/recover-refunds.test.ts src/tests/unit/security/vc-3.6-cron-secret-failclosed.test.ts`; `npm run build`; then confirm `runRefundRecovery` no longer appears in `.next/server/server-reference-manifest.json` (or the build's action manifest).

---

## 8. Accepted risk (decision record): in-memory rate limiter

**Files:** `src/lib/rateLimit.ts:2,38-46` (module-level `Map` + the file's own serverless warning), `src/lib/clientIp.ts:43-49`, call sites `src/app/actions/authActions.ts:83` (admin login, IP-only), `src/app/actions/riderActions.server.ts:118` (rider login, phone-only), `src/app/actions/orderActions.ts:500,505` (createOrder IP+phone), `src/app/actions/menuImportActions.ts:24` (AI import, IP-only).

**Decision:** repo records BUG-003 (2026-09-12) accepting per-instance limits rather than adding a shared store. Accepted for the MVP **on the conditions**: single long-lived instance, or acceptance that caps reset/degrade on serverless; OTP attempt lockouts are DB-backed and unaffected; Maps/AI abuse remains possible at low volume.

**MVP add-on (cheap, reduces the same abuse):** Cloudflare Turnstile on checkout + rating (audit check 6.3).

**Revisit triggers (any one):** more than one server instance under real load; a Google Maps/AI bill anomaly; fake COD order spam; owner lockout complaints (off-Vercel shared `'untrusted'` bucket). When revisited: Postgres- or Redis-backed limiter keyed by (account, IP), IP dimension added to rider login, per-account dimension added to admin login and AI import.

---

## Appendix — remaining audit findings (index; full evidence in AUDIT.md)

Audit totals: 44 passed · 21 failed (1 Critical, 2 High, 9 Medium, 9 Low) · 2 N/A · 4 items need live-dashboard access. Items 5–7 above cover the Critical, one High (1.3) and one Medium (5.6b); 6.1 is recorded in item 8.

| Check | Severity | One-liner |
|---|---|---|
| 1.2 | Low | Expired Vercel OIDC token + debug APK in local `refs/cline/*` git objects (not pushed, no remote) — delete the ref and `git gc`. |
| 1.4 | Medium | `Error.message`/`stack` bypass redaction; raw provider/DB errors returned to clients (`logger.ts:27-31`, `redaction.ts` unused). |
| 3.3 | Low | 5 admin pages skip `requireAdminSession`; `proxy.ts` never checks the session epoch; `/admin/menu` shows unpublished items. |
| 5.1 | Low | `updateAppSettings` mass-assignment (`...restUpdates`); `settleWeeklyPayout` doesn't UUID-validate riderId. |
| 5.6 | Low | Public actions (`getMenuData`, `getAppSettings`) return raw PostgREST error text (schema hints). |
| 6.3 | Medium | No CAPTCHA/Turnstile on checkout/rating (same threat as 6.1/8). |
| 6.4 | Low | Rider login returns `token_version` (select * minus password_hash); unbounded report/owner reads. |
| 7.3 | Medium | Razorpay disputes/chargebacks silently acknowledged — no flag, no owner alert. |
| 7.4 | Low | Razorpay `key_secret`/`webhook_secret` stored plaintext in DB; no prod lock against `rzp_test_*`. |
| 10.2 | Medium | Logger emits in prod; Electron prod builds disable the Chromium sandbox (`no-sandbox`). |
| 10.5 | Medium | Failed admin/rider logins are never logged (no brute-force audit trail). |
| 11.1 | Low | 5 pollers don't pause when the tab is hidden (admin 15s, track 10s, pickup/return panels 5s, banner 30s). |
| 11.2 | Medium | Unbounded refund/reconcile cron sweeps with per-row provider calls; no fetch timeouts. |
| 12.1 | Low | Privacy policy linked only at checkout; processors (Razorpay/Google/FCM) + retention periods undisclosed. |
| 12.3 | Medium | No rider hard-delete (only deactivate); no customer data-erasure path despite privacy-page promise. |
| 13.4 | Medium | Electron: no `will-navigate` origin guard (plus no-sandbox) — navigated pages inherit preload IPC (printing, bell). |
| 13.6 | Medium | No in-app account deletion for riders — **blocks Google Play review** if the rider app is published there. |
| 13.7 | Low | Prod console logs payment IDs (`CheckoutForm.tsx:783,1000`); logger not prod-gated. |

**Needs live-dashboard access (do on the deployed app):** Supabase network restrictions + Security Advisor; Razorpay live key values & test/live separation; Google Maps key referrer restriction; rate-limit behavior on the deployed platform.

**Human checklist (audit Step 4, 18 items H1–H18):** pending — will be sent after the fix round; the live-app items above overlap with it.
