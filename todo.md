# go4bite — Open Work Tracker

Last cleaned: 2026-10-29. Open work only. Previous security evidence log:
`git show 7216990:todo.md`. Phase 2 bug register: `batch_todo.md`.

**Rules of engagement:** localhost + throwaway Supabase + Razorpay **test** keys.
Never probe a live deployment. A fix needs a server-side proof — hiding a button
or adding a client flag is not a fix.

---

## Decisions (2026-10-29)

- **Customer URL:** print `https://go4bite.com/<slug>` on QR / visiting cards.
  Today: `302` redirect to `https://<slug>.go4bite.com/<rest>` with
  `Cache-Control: no-store`. v2 serves the path natively. Printed QR must never
  change → **slug is immutable after printing**.
- **Supabase:** one project per clone; separate Supabase accounts (free plan =
  2 active projects per org). No shared DB.
- **Vercel:** Pro required — Hobby is non-commercial only.
- **Domain:** `go4bite.com` at Hostinger; DNS access available. Wildcard
  `*.go4bite.com` needs Vercel nameservers or `_acme-challenge` delegation.
- **Trial end:** keep the DB, never delete it. Build v2 after 3–4 accepted
  trials; do not wait for 10+ customers.
- **Maps keys:** browser key restricted to `go4bite.com`, `www`,
  `*.go4bite.com`, `go4bite.vercel.app`, localhost; Maps JavaScript API only.
  Server key: Routes API only, no referrers. Quotas/budget still to set.
- **COD-only trials:** Razorpay per-restaurant KYC is the blocker; do not
  promise online pay on day 1.

---

## P0 — Trial launch blockers

- [ ] **T-1 Redirect app on `go4bite.com`.**
  - [ ] Point `go4bite.com` at a small Vercel project (or the template).
  - [ ] Resolve first path segment → restaurant deployment; `302` +
    `Cache-Control: no-store`.
  - [ ] Reserved slugs: `admin`, `api`, `track`, `checkout`, `rider`, `setup`,
    `www`, `app`, `login`, `assets`.
  - [ ] Add `*.go4bite.com` wildcard DNS + cert (Hostinger → Vercel
    nameservers, or delegate `_acme-challenge`).
  - [ ] Add `<slug>.go4bite.com` to each clone's Vercel project.
- [ ] **T-2 COD forced ON for trial clones.** Today `NEXT_PUBLIC_ENABLE_COD`
  defaults to `false` (`CheckoutForm.tsx:30`, `.env.example:21`,
  `orderActions.ts:482`). Clone script must set `true` for trials.
- [ ] **T-3 Owner order alert when the admin tab is closed.** Today the bell
  needs an open tab or Electron (`admin/layout.tsx:177-207`,
  `BellNotification.tsx:37-58`). Decide: require Electron for trials, or add
  web push/email.
- [ ] **T-4 Admin password reset for the operator.** `ADMIN_PASSWORD` is
  ignored once `owner_credentials` has a hash (`authActions.ts:40-60`). Add
  `npm run reset-password -- <slug>`.
- [ ] **T-5 `CRON_SECRET` + admin health banner.** Missing secret → `503`
  fail-closed (`cronAuth.ts:15-22`), refunds/reconcile never run. Add to clone
  checklist + red banner when `/api/health` is degraded.
- [ ] **T-6 Maps/coords validation at onboarding.** Missing
  `NEXT_PUBLIC_RESTO_LAT/LNG` or key → checkout fails with a generic error
  (`validation.ts:33-36`, `orderActions.ts:268-281`). Fail onboarding early.
- [ ] **T-7 Printer settings.** One printer per restaurant; configurable
  connection (IP:9100 or Windows name), characters/line (32/35/42/48), Test
  Print. No per-brand code.
- [ ] **T-8 Location edit in Settings.** Map pin + lat/lng, same validation as
  onboarding.
- [ ] **T-9 Track fix: verify + commit.** Uncommitted
  `getRecentOrdersForSession` / `recoverOrdersByPhone`, `RecentOrdersList`,
  `TrackRecoveryForm`, tests. Run lint + targeted vitest + build, then commit.
- [ ] **T-10 Commit the uncommitted batch + tag a release.** 44 files with real
  diffs + 22 untracked (home menu cache/skeleton, onboarding/license/plan,
  clone-lib, track recovery). `clone.mjs` copies the working tree, so a dirty
  tree ships to every clone.
- [ ] **T-11 Google Maps quotas + budget alert.** Daily cap on Maps JavaScript
  + Routes; billing budget alert. Console step.
- [ ] **T-12 Terms / Privacy pages.** Placeholder legal pages before outreach.

---

## P1 — Trial polish (non-blocking)

- [ ] **P-1 LicenseLock hides the whole menu.** Spec wants browsable menu +
  blocked checkout (`HomeClient.tsx:71`, `checkout/page.tsx:39`).
- [ ] **P-2 Delivery fee slabs + hours not editable.** Hardcoded
  `src/lib/pricing.ts`; `open_time/close_time` not exposed
  (`settingsActions.ts:36-75`).
- [ ] **P-3 Online pay hidden with no explanation.** Button disappears when no
  keys (`CheckoutForm.tsx:29`); show "Online pay disabled" in admin + checkout.
- [ ] **P-4 Razorpay webhook config check.** Missing
  `RAZORPAY_WEBHOOK_SECRET` / tenant mismatch → `500`
  (`webhook/razorpay/route.ts:25-36`). Only relevant if online pay is enabled.
- [ ] **P-5 No customer WhatsApp/SMS confirmation.** Success page only
  (`checkout/success/page.tsx:30-45`).
- [ ] **P-6 Rider APK optional.** Browser `/rider/login` works; APK needs
  `google-services.json` + FCM envs. Document it.

---

## P2 — Returns / payout hardening

- [ ] **R-4 Penalty / deduction.** Force-close pays `return_leg_earning` for
  `returned` and `force_closed` (`settlementActions.ts:159-165`). Add "Confirm
  with penalty" (reason required, deduct food cost, forfeit return-leg pay,
  persist in ledger).
- [ ] **R-5 Force-close evidence + escalation.** `forceCloseReturn`
  (`ownerActions.ts:1956-1987`) stores no reason/photo/notes. Require evidence;
  suspend after N force-closes.
- [ ] **R-6 Indefinite rider block.** Pending return blocks offers with no
  SLA/alert. Decide alerting / auto-escalation.
- [ ] **R-8 Payout rule review.** Cancelled-after-pickup pays `rider_earning`
  even if food is never returned; tie return-leg pay to resolved state.

---

## P3 — Security tracker

- [ ] **VC-1.1** Rotate leaked keys + purge git history (UNRUN).
- [ ] **VC-1.2** Verify installer artifact contains no credentials (UNRUN).
- [ ] **VC-1.3** Re-verify `.next/static` secret scan runs in CI (UNRUN).
- [ ] **VC-4.5** Anon-key RLS/RPC probe — `rider_locations` anon read is a known
  exception; verify all privileged RPCs deny anon (UNRUN).
- [ ] **VC-OPEN-1** Apply `20261019000000_harden_dish_ratings.sql` to the live
  DB (deployment step).
- [ ] **VC-OPEN-2** Rider logout offline-marking race
  (`rider/dashboard/page.test.tsx:292`).
- [ ] Verify whether batch **P21** (Redis/Upstash limiter), **P8** (push token
  scoping), **P6** (quoteOrder throttle) are still open.

---

## Closed since last clean

- R-1, R-2, R-3, R-7 — `8ab80ae`.
- V-1..V-6, R-9 — `1190af6`, `3a8bc91`.
- BUG-1..BUG-10 — `c0f5cb0`, `7f7fbd5`.
- `cod-cancel-window.spec.ts` order — `added63`.

---

## Business invariants (must not weaken)

- **Money:** confirmed only with a collectable total; paid only on provider
  capture; refunded only on provider refund; COD paid only at delivery. A failed
  refund stays queued — never close an order as refunded below the entitlement.
- **Dispatch:** `out_for_delivery` requires verified pickup (or an explicit,
  audited owner bypass); `delivered` requires ownership + arrival proof; earnings
  move only with delivery or an owner-approved cancellation/return resolution.
- **Returns:** a rider with a pending handback gets no new work; only an owner
  confirm/penalty resolution clears it; a penalty deducts from payout and is
  persisted.
- **Identity/PII/Tenancy:** role-scoped tokens; no pre-accept customer PII; no
  anon PII/GPS; restaurant-specific values only via env / clone config.
