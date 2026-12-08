# TODO — remaining work (updated 2026-12-08)

Priorities and evidence live in
`docs/plans/2026-12-08-e2e-suite-migration-reconcile-PLAN.md`. This file is a live
scratch list only; history stays in git.

## Open

- [ ] **Full E2E suite green end-to-end** — CI run 48001954507
      (`workflow_dispatch`, 120-minute cap) on `2ca8cbe`. If red:
      `gh run download 48001954507 -n playwright-full-report`, triage each spec,
      fix or quarantine, re-dispatch. Never run two full suites concurrently —
      they share one live database.
- [ ] **Merge PR #65** once `quality` and a green `full-e2e` both hold, then
      re-check `main`.
- [ ] **Name residual failures.** Serial removed the concurrency class only;
      any remaining failure is a real defect or a real flake and must be
      identified, not masked.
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
