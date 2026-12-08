# TODO — remaining work (updated 2026-12-08)

Priorities and evidence live in
`docs/plans/2026-12-08-e2e-suite-migration-reconcile-PLAN.md`. This file is a live
scratch list only; history stays in git.

## Open

- [ ] **Re-dispatch the full E2E suite** (`workflow_dispatch`) on the new head once this
      batch is pushed. Run 48001954507 (`2ca8cbe`) was red; every failure was triaged and
      fixed locally (see the plan doc's "Triage" section). Never run two full suites at
      once — they share one live database.
- [ ] **Merge PR #65** once `quality` and a green `full-e2e` both hold, then re-check
      `main`.
- [ ] **Historical settlement drift** — `node scripts/reconcile-settlements.js --check`
      reports 4 real mismatches in the live DB (e.g. `de62ddd9`, week 2026-11-09:
      stored 150 vs recomputed 280). Left untouched on purpose: `--fix` rewrites
      historical money rows and needs owner sign-off.
- [ ] License E2E coverage in CI stays off until `NEXT_PUBLIC_LICENSE_URL` +
      `CENTRAL_SUPABASE_SERVICE_ROLE_KEY` are added as repo secrets. The skip is explicit
      and documented, not silent.
- [ ] Optional: `/code-review` on the PR diff before merge (money/auth surface).

## Verified done — 2026-12-08

- Migration ledger reconciled: 129 local = 129 recorded, no missing/extra;
  `supabase db push --dry-run` → "Remote database is up to date."
  (re-verified 2026-12-08 06:36Z against the live DB).
- `quality` CI green on `2ca8cbe` — lint, static gates, unit suite, build.
- Rate-limit reset seam, per-spec cleanup prefixes, shared retrying
  `openCheckout()`, and the payment/refund spec corrections are committed.
- Stale items removed: webhook rate-limit bucket (reset seam), add-to-cart
  hydration race (shared helper), `target!` assertion, migration drift.
- All 20 failures from run 48001954507 triaged: CI env gaps (consumer maps key,
  `CRON_SECRET`), documented env-gated skips (license, perf), test drift against
  real product behaviour (map gate, owner release window, batch dissolution,
  BUG-064 trigger + DB clock, server-action POST counting), and shared-DB
  coupling (reconcile scoped per rider). Each fixed spec re-ran locally, green.
