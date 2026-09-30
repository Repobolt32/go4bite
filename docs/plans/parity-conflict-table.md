# Parity Conflict Table (goodrest → go4bite)

- **Base:** `S = 251c04e` (pinned in `2026-09-30-parity-port-goodrest.md`, S1)
- **Merge:** `git merge-tree --write-tree --merge-base=251c04e HEAD refs/goodrest/security/client-priv-lockdown`
  (3-tree equivalent of plan's `git read-tree -m S HEAD goodrest-tip`)
- **Scope paths:** `src/ supabase/ electron/ config/ package.json tsconfig.json eslint.config.mjs`
- **Dual-touched in-scope = 63** (plan expected ~65 ✓). In-scope content conflicts = **27**
  (25 content + 6 add/add + 4 modify/delete across the whole tree; all conflicts ⊆ dual set ✓).
- **Resolution rule:** goodrest wins for delivery/payment/backend logic; go4bite wins for
  branding/env/template/plans/license. File-by-file, never side-by-side.
- **Out-of-scope conflicts (9):** `.env.example`, `.gitignore`, `CLAUDE.md`, `KNOWN-BUGS.md`,
  `todo.md`, `scripts/apply_migrations.mjs`, `.planning/active/IMPL-PLAN.md`,
  `.opencode/goals/...state.json.ledger.jsonl` → **policy: keep OURS (go4bite)** at merge time;
  excluded from V2 row count per plan scope.
- **Status legend:** `resolved` = verdict accepted (auto-merge outcome matches verdict, or single-
  side change); `scheduled-S4x` = manual resolution pending in stage S4a/S4b/S4c. Final state must
  be all `resolved` (V2).
- **Resolution commits (2026-09-30):** S4a = `2bcf850`, S4b = `7a46af0`, S4c = `4115b43`
  (+ carry-over `918e4b9`). All 63 rows `resolved` — V2 met.

## Rows (63)

| # | file | ours Δ (S→HEAD) | theirs Δ (S→tip) | merge | verdict | stage | status | resolver note |
|---|------|-----------------|------------------|-------|---------|-------|--------|---------------|
| 1 | `electron/main.js` | +4/−3 | +11/−9 | auto | manual-merge | S4b | resolved | ours = env-driven tooltip (template); theirs = HUNT-024 sandbox hardening; auto-merge kept both |
| 2 | `eslint.config.mjs` | +2 | +8 | auto | manual-merge | S4b | resolved | union: ours license-test ignores + theirs lint-warning rules; re-checked at V4 |
| 3 | `package.json` | +5/−3 | +7/−4 | auto | manual-merge | S4b | resolved | ours = clone-verify/license scripts; theirs = Next 16.3.3 (HUNT-017) + win-postgres; union retained |
| 4 | `src/app/actions/adminActions.ts` | +43/−12 | +65/−26 | CONFLICT | manual-merge | S4a | resolved | take theirs F23 survivor-propagate + HUNT-001/009/010; keep ours license/payment hooks |
| 5 | `src/app/actions/distanceActions.ts` | −22 | +14 | CONFLICT | goodrest-wins | S4a | resolved | ours only lacks pre-S content; theirs gate fix is the substance |
| 6 | `src/app/actions/orderActions.ts` | +139/−16 | +115/−16 | CONFLICT | manual-merge | S4a | resolved | take theirs F18 snapshot + F4 refund-truth; keep ours license grace-lock (V9) + payment port |
| 7 | `src/app/actions/ownerActions.ts` | +12/−7 | +626/−261 | CONFLICT | manual-merge | S4a | resolved | take theirs F1/F7–F9/F17 batch+payout round; keep ours payment-port additions |
| 8 | `src/app/actions/riderActions.ts` | +2/−7 | +2/−773 | CONFLICT | manual-merge | S4a | resolved | theirs splits logic into `riderActions.server.ts` (clean add); carry ours' edits into new structure |
| 9 | `src/app/actions/settlementActions.ts` | +23/−1 | +55/−43 | CONFLICT | manual-merge | S4a | resolved | take theirs F5 window validation + HUNT-008 atomic RPC; keep ours T-018 fixes |
| 10 | `src/app/api/cron/complete-stuck-orders/route.ts` | +40 | +40 | auto | goodrest-wins | S4a | resolved | ours was verbatim port (08566eb) of theirs; identical → clean |
| 11 | `src/app/api/cron/reconcile-payments/route.ts` | +120 | +106 | CONFLICT (add/add) | manual-merge | S4a | resolved | add/add: theirs F19 verify-write + ours Razorpay skip guard (A2) — hotspot, keep both |
| 12 | `src/app/api/cron/recover-refunds/route.ts` | +41 | +35 | CONFLICT (add/add) | manual-merge | S4a | resolved | add/add: theirs F21 recovery path + ours Razorpay skip guard (A2) — keep both |
| 13 | `src/app/api/webhook/razorpay/route.ts` | +150/−37 | +161/−37 | CONFLICT | manual-merge | S4a | resolved | take theirs F20 mismatch-flag verify; keep ours payment-port structure |
| 14 | `src/app/admin/layout.tsx` | +3/−1 | +67/−14 | auto | manual-merge | S4b | resolved | ours = `/admin/plan` nav (V9); theirs = rapido notif + redacting logger; auto-merge kept both |
| 15 | `src/app/rider/dashboard/page.tsx` | +30/−15 | +23/−37 | CONFLICT | manual-merge | S4b | resolved | keep ours T-018 terminal-race fix; take theirs F13 rollback + per-stop UX + lint |
| 16 | `src/app/track/[phone]/page.tsx` | +1/−2 | +2/−1 | CONFLICT | goodrest-wins | S4b | resolved | theirs tracking hardening; ours diff is snapshot-era, no template semantics |
| 17 | `src/app/track/order/[id]/page.tsx` | +1/−2 | +1/−3 | auto | goodrest-wins | S4b | resolved | theirs = Rapido card + GAP-4 address cache; ours diff trivial |
| 18 | `src/components/CheckoutForm.tsx` | +58/−28 | +232/−103 | CONFLICT | manual-merge | S4b | resolved | take theirs F3 price-consent + GAP-4 cache; keep ours T-018/env tooltip (template) |
| 19 | `src/components/Header.tsx` | +3/−3 | +3/−3 | auto | goodrest-wins | S4b | resolved | theirs pointer-events fix; no semantic competition with ours' snapshot diff |
| 20 | `src/components/LiveOrderBanner.tsx` | +1/−2 | +4/−1 | auto | goodrest-wins | S4b | resolved | theirs customer-cache phone read (b046a6a); requires row 29 restore ✓ |
| 21 | `src/components/OrderTracker.test.tsx` | +38/−1 | +20 | auto | manual-merge | S4c | resolved | ours A1 de-brand + theirs F14 polling; auto kept both; V8 string audit re-verifies |
| 22 | `src/components/OrderTracker.tsx` | +27/−19 | +82/−74 | CONFLICT | manual-merge | S4b | resolved | HOTSPOT: ours A1 de-brand (no hardcoded phone) + theirs F14/Rapido/lint; V8 audit |
| 23 | `src/components/owner/OwnerDashboardClient.tsx` | +4 | +208/−46 | auto | manual-merge | S4b | resolved | HOTSPOT: ours PlanUsageBanner wiring (V9) + theirs F1/Rapido/payouts; auto kept both; V9 re-verifies |
| 24 | `src/components/rider/OrderBroadcast.tsx` | +3/−10 | +49/−20 | auto | manual-merge | S4b | resolved | ours de-brand (caa0938) + theirs Gap2 getOffers + F25; auto kept both |
| 25 | `src/components/rider/TerminalView.tsx` | +7/−7 | +198/−35 | CONFLICT | manual-merge | S4b | resolved | keep ours T-018 rider terminal race fix; take theirs F11 in-order delivery + per-stop UX |
| 26 | `src/hooks/useBackgroundLocation.ts` | +1/−1 | +41/−6 | auto | manual-merge | S4b | resolved | ours env-driven fallback + theirs F12/ad995f2 post-unmount fix; auto kept both |
| 27 | `src/hooks/useCart.ts` | +2/−2 | +23 | auto | manual-merge | S4b | resolved | ours de-brand/WIP + theirs multi-tab cart sync (a77c3c1); auto kept both |
| 28 | `src/hooks/useMenu.ts` | +13/−4 | +5/−1 | CONFLICT | manual-merge | S4b | resolved | small both-side edits; union |
| 29 | `src/lib/customerCache.ts` | (deleted in ours) | +45/−13 | CONFLICT (modify/delete) | goodrest-wins | S4b | resolved | pre-S gap: ours never had the file; theirs version already left in tree — keep it (GAP-4; LiveOrderBanner/CheckoutForm depend) |
| 30 | `src/lib/paymentVerify.ts` | +88 | +88 | auto | goodrest-wins | S4b | resolved | ours was verbatim port of theirs HUNT-012-015; identical → clean |
| 31 | `src/lib/pricing.ts` | +23/−15 | +1/−1 | auto | manual-merge | S4b | resolved | theirs F2 >5km no-cliff + ours env-driven fee/bonus constants (template rule); auto kept both |
| 32 | `src/tests/e2e/batch-posthoc-merge.spec.ts` | +13/−8 | +62/−33 | CONFLICT | manual-merge | S4c | resolved | ours Gaya→Test City neutralization (TEMPLATE-DRIFT) + theirs delay-gate (3ebc524); keep both |
| 33 | `src/tests/e2e/discount-offer.spec.ts` | +1/−5 | +1/−1 | auto | goodrest-wins | S4c | resolved | theirs lint-only cleanup (8fd2621) |
| 34 | `src/tests/e2e/settlement-flow.spec.ts` | +9/−9 | +1/−1 | auto | manual-merge | S4c | resolved | ours T-018 fixes + theirs lint; auto kept both |
| 35 | `src/tests/integration/billing_integration.test.ts` | +8/−5 | +2/−1 | auto | manual-merge | S4c | resolved | ours T-018 + theirs service-role fixtures (c7877a0); auto kept both |
| 36 | `src/tests/integration/cod/create-order.test.ts` | +18/−7 | +2/−7 | auto | manual-merge | S4c | resolved | ours T-018 + theirs service-role fixtures; auto kept both |
| 37 | `src/tests/integration/cod/offline-restaurant.test.ts` | +22/−10 | +2/−7 | auto | manual-merge | S4c | resolved | ours T-018 + theirs fixtures; auto kept both |
| 38 | `src/tests/integration/cod/owner-lifecycle.test.ts` | +18/−5 | +3/−8 | auto | manual-merge | S4c | resolved | ours T-018 + theirs GAP-7 rider-online seed (db6d2fe); auto kept both |
| 39 | `src/tests/integration/db_integration.test.ts` | +1/−1 | +2/−1 | auto | manual-merge | S4c | resolved | ours T-018 + theirs fixtures; auto kept both |
| 40 | `src/tests/integration/lifecycle/full-lifecycle.test.ts` | +5/−2 | +40/−5 | auto | manual-merge | S4c | resolved | ours T-018 + theirs Gap1 dispatch-path asserts (69a71b9); auto kept both |
| 41 | `src/tests/integration/rls/anon.test.ts` | +8/−3 | +36/−25 | CONFLICT | manual-merge | S4c | resolved | ours Gaya→Test City + theirs BUG-039 anon-denial asserts; keep both |
| 42 | `src/tests/integration/rls/rpc-lockdown.test.ts` | +1/−1 | +63 | auto | manual-merge | S4c | resolved | ours neutralization + theirs delay-gate/HUNT-018 asserts; auto kept both |
| 43 | `src/tests/unit/actions/adminActions.test.ts` | +44/−11 | +115/−8 | auto | manual-merge | S4c | resolved | ours port + theirs F23/HUNT regressions; auto kept both |
| 44 | `src/tests/unit/actions/distanceActions.test.ts` | −73 | +20 | CONFLICT | goodrest-wins | S4c | resolved | ours lacks pre-S content; theirs +20 is the substance |
| 45 | `src/tests/unit/actions/failure-path-sweep.test.ts` | +7/−2 | +134/−1 | auto | manual-merge | S4c | resolved | ours neutralization + theirs GAP-5/HUNT sweeps; auto kept both |
| 46 | `src/tests/unit/actions/money-failure-repros.test.ts` | +6 | +6 | auto | goodrest-wins | S4c | resolved | ours verbatim port; identical → clean |
| 47 | `src/tests/unit/actions/orderActions.test.ts` | +95/−27 | +124/−27 | auto | manual-merge | S4c | resolved | ours license tests + theirs F18/F4 tests; auto kept both |
| 48 | `src/tests/unit/actions/orderLifecycle.test.ts` | −34 | +194/−59 | CONFLICT | goodrest-wins | S4c | resolved | ours only lacks pre-S content; theirs F2/C11/Gap1/HUNT round is the substance |
| 49 | `src/tests/unit/actions/ownerActions.test.ts` | +1/−145 | +795/−42 | CONFLICT | goodrest-wins | S4c | resolved | ours never had most of S content; theirs F1/F6–F9/F17 suite (+795) is the substance |
| 50 | `src/tests/unit/actions/paymentCoupling.test.ts` | +163 | +163 | auto | goodrest-wins | S4c | resolved | ours verbatim port; identical → clean |
| 51 | `src/tests/unit/actions/riderActions.test.ts` | −13 | +783/−44 | auto | goodrest-wins | S4c | resolved | ours lacks pre-S content; theirs F11/F17/F22/delay-gate suite auto-applied |
| 52 | `src/tests/unit/api/cron/complete-stuck-orders.test.ts` | +57 | +64 | CONFLICT (add/add) | manual-merge | S4c | resolved | add/add: ours port vs theirs F10 sweep scope (e7dcd72) — take theirs, keep ours' auth tests |
| 53 | `src/tests/unit/api/cron/reconcile-payments.test.ts` | +132 | +160 | CONFLICT (add/add) | manual-merge | S4c | resolved | add/add: ours A2 skip-guard tests vs theirs F19 tests — union |
| 54 | `src/tests/unit/api/cron/recover-refunds.test.ts` | +81 | +53 | CONFLICT (add/add) | manual-merge | S4c | resolved | add/add: ours A2 skip-guard tests vs theirs F21 tests — union |
| 55 | `src/tests/unit/api/webhook/razorpay/route.test.ts` | +153/−13 | +199/−13 | CONFLICT | manual-merge | S4c | resolved | ours payment-port tests + theirs F20/F19 tests — union |
| 56 | `src/tests/unit/hooks/useBackgroundLocation.test.tsx` | +43/−2 | +100/−1 | auto | manual-merge | S4c | resolved | ours env tests + theirs F12 tests; auto kept both |
| 57 | `src/tests/unit/lib/paymentVerify.test.ts` | +97 | +97 | auto | goodrest-wins | S4c | resolved | ours verbatim port; identical → clean |
| 58 | `src/tests/unit/lib/pricing.test.ts` | +58/−1 | +20/−12 | auto | manual-merge | S4c | resolved | ours env-constant tests + theirs F2 >5km tests; auto kept both |
| 59 | `src/tests/unit/lib/securityHeaders.test.ts` | +13/−6 | +1/−1 | auto | manual-merge | S4c | resolved | ours de-brand/WIP + theirs lint; auto kept both |
| 60 | `src/tests/unit/migrations/lockClientPrivileges.test.ts` | +62 | +62 | auto | goodrest-wins | S4c | resolved | ours verbatim port of theirs (21e2b3c); identical → clean |
| 61 | `src/types/database.types.ts` | +16 | +10 | CONFLICT | manual-merge | S4b | resolved | dual-drift hotspot: ours payment/license fields vs theirs rapido_booked_at/auto_completed_at — union (regen check against schema) |
| 62 | `supabase/migrations/20260919000000_fix_app_settings_id_cast.sql` | +342 | +348 | CONFLICT (add/add) | manual-merge | S3 | resolved | add/add: ours T-018 variant vs theirs BUG-033 variant — reconcile union (S3) |
| 63 | `supabase/migrations/20260926000000_lock_client_privileges.sql` | +11 | +11 | auto | goodrest-wins | S3 | resolved | ours was verbatim port of theirs (21e2b3c); identical → clean |

## Stage tally

| stage | rows | conflicts to resolve manually |
|-------|------|-------------------------------|
| S3 (migrations) | 2 | 1 |
| S4a (actions + API routes) | 10 | 9 |
| S4b (pages/components/hooks/libs/types/config) | 21 | 8 |
| S4c (tests) | 30 | 9 |
| **total** | **63** | **27** (+9 out-of-scope → ours-wins) |

## Known hotspots (from plan) — tracked here

1. Razorpay-skip guards (ours A2) vs goodrest F4/F21/F19 refund fixes → rows 11, 12, 53, 54 (and 13/55).
2. OrderTracker de-brand (ours A1) vs F14 tracking fixes → rows 21, 22.
3. PlanUsageBanner wiring in OwnerDashboardClient → row 23 (V9 gate).
4. Dual-drift `database.types.ts` → row 61.
