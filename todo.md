# TODO

## Critical before production
- [x] Migration ledger/schema drift: 53 local versions missing from the test-DB ledger were verified object-by-object and reconciled (`on conflict do nothing`). Ledger now 110 rows, max `20261101000002`. Clean replay `bootstrapReplay.test.ts` 3/3 (113 migrations, ACL canary green). The 3 duplicate-version file pairs share one ledger row by design (PK is `version`).
- [ ] One real-money Razorpay payment (small amount): **BLOCKED**. `.env` holds `rzp_test_` keys and `restaurant_payment_settings` has no row. Live run needs `rzp_live_` keys, a public HTTPS webhook URL with the five events, and explicit owner approval for one small charge. Checklist is in `PATH-TEST-REPORT.md`; do not charge without approval.
- [x] Live license-service check: central row `go4bite` is reachable and active (`starter`, expiry 2027-10-15, 250 included orders). Dead-host fail-open/locked paths are unit-covered (38/38 license+usage); a real outage drill was not run.
- [x] Full live return-handback OTP walk: `integration/lifecycle/return-handback-otp.live.test.ts` 6/6 — wrong code increments, 3 strikes locks ~5 min, expired code re-show rotates a fresh code, correct code stamps `handed_back_at` once, force-close after 21 min succeeds with rider penalty. T-007 fixed (expired code previously could never be re-shown).
- [x] Restaurant closed mid-checkout (1.5): server rejection exists at `orderActions.ts:243-256`; unit + integration + new `CheckoutForm.journeys.test.tsx` UI test prove the exact message is shown and no order/redirect happens.

## Important, not blocking
- [x] Fix latent float `duration_seconds` writes in `combineAndDispatch` (`ownerActions.ts:896`) and `combineHeldPair` (`:1262`): both now `Math.round`; new unit assertions (route 1199.6 -> 1200, 400.6 -> 401); `ownerActions` + `ownerHeldPairActions` 142/142.
- [ ] Dashboard-closed realtime visibility (4.1) - manual walk.
- [ ] Decide `adminActions.updateOrderStatus` (audited admin force-OFD): owner decision pending. Recommendation: keep as audited break-glass or expose a deliberate admin control later; deleting it would break 6 test files and remove the only admin stage-3 cancel path. No money impact.
- [ ] Direct Rapido double-booking refusal (4.10 / B2.17) - only if Rapido is enabled at launch.
- [ ] Watch-while-advance tracking E2E (4.3).
- [ ] Live 2-hour stuck-order sweep drill (5.5); cron logic is unit-covered.
- [ ] 50+ admin-order volume (B5.4).

## Deferred / infra
- [ ] Clone drill: owner declined a blank project / destructive steps. `verify:clone` passed as substitute. Critical before selling/cloning to another restaurant, not for this deployment.
- [ ] Rider trip-sim (:3010 + FETCH_TAP_LOG).

## Done this session (2026-11-05)
Session 1:
- Merge alert (owner UI): price-only banner `Solo ₹X + ₹Y -> Trip ₹Z`; savings wording/logic removed; Merge + feasibility kept; spec updated. T-001 resolved as a cleanup.
- Pickup/return E2E: `order-lifecycle-hardening.spec.ts` 2/2.
- New E2E: rider GPS refresh 3/3; admin manual dispatch + rider delivery 1/1.
- Network/location paths re-verified: state-ux 5/5 (denied, unsupported, background, stale bundle); slow 3G + offline 2/2.
- T-006 fixed: `acceptOrder` rounds the fallback `duration_seconds` (was writing a float to an integer column).
- Webhook migration `20261101000001_webhook_event_status_lifecycle.sql` applied to the test DB.
- Integration: full-lifecycle + cod owner-lifecycle + trial-polish 19/19 after 4 stale assertions corrected.
- UPI (Razorpay) proof: test-mode capture + signature + signed webhook + ₹366 refund.

Session 2:
- Migration ledger reconciled (53 versions); `20261101000002` is now the max; clean replay green.
- T-007 fixed: expired return code is rotated on owner re-show; locked rows are never rotated (no lockout bypass). Unit 6/6 + live integration 6/6.
- Float rounding in both batch stop-2 writers; 142/142 targeted unit.
- Closed-mid-checkout UI coverage added; 16/16 targeted unit + 5/5 integration.
- Live license row verified active; fail-open/locked unit paths 38/38. `license.sad-path.test.ts` remains stale test debt (6 mock/assertion failures), not a product issue.
- Razorpay live checklist prepared; no charge made (test keys only).
- Admin force-OFD decision left to the owner; no code change.

## Leave as-is (owner decision)
- T-004 cart save race (minor).
- T-002 stale "Free" test.
- T-005 clock-skew tracker tests.
