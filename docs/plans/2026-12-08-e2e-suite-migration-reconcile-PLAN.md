# E2E suite determinism + migration history reconciliation (items 5–9)

Date: 2026-12-08
Status: implemented

## Context

A full local Playwright run reported **109 passed / 40 failed / 14 did not run**, and
`tests/clone-identity.spec.ts` was **2/6 red in isolation**. CI only runs the 6-spec smoke subset,
so nothing gated the full suite.

Three separate classes, verified:

1. **Test bugs** in `clone-identity` (ambiguous locator; asserting the full menu from the
   featured-only Home tab; expecting a `tel:` link the legal pages never rendered).
2. **Shared mutable state under parallel workers** — a process-wide in-memory rate-limit `Map`
   keyed to one `'untrusted'` bucket, plus specs deleting riders by broad phone prefixes.
3. **Migration ledger drift** (schema advanced, history did not) and **lint noise** from
   generated Android output.

## 1. `tests/clone-identity.spec.ts` — three test bugs

- Strict-mode violation: `getByText(/Go4Bite/)` matches two legitimate paragraphs per legal page.
  Scope/`.first()`; do not change legal copy.
- Legal phone was plain text. Product fix: `terms`/`privacy` import `config/restaurant` and render
  `tel:` links when a phone is configured.
- Menu coverage was measured on the featured-only Home tab (DB 7 available, 5 rendered). Navigate
  to the Menu tab and assert (a) no DOM item outside the DB set — the real template-leftover
  check — and (b) no available DB item missing from the DOM.

## 2. Full-suite determinism

- `playwright.config.ts`: `workers: 1`, `fullyParallel: false` (one dev server, one rate-limit
  Map). Matches CI.
- `package.json`: `test:e2e:full = playwright test --workers=1`; `verify:predeploy` uses it.
- Destructive cleanups scoped to each spec's own rows via username prefix
  (`E2E_COD_%`, `E2E_DCODE_%`, `E2E_ORDERINT_%`, `E2E_MONEY_%`, `E2E_LIFECYCLE_%`, `E2E_GPS_%`,
  `E2E_MANUAL_DISPATCH_%`) instead of deleting every rider on a phone prefix.

## 3. E2E rate-limit reset seam

- `src/lib/rateLimit.ts`: store moved to `globalThis` (Next bundles the module into ~74 route
  chunks; a module-scoped Map cannot be reset from one route) and `resetRateLimits()` exported.
- `src/app/api/e2e/rate-limit-reset/route.ts`: POST returns **404** unless
  `E2E_MODE=true && E2E_ALLOWED=true && NODE_ENV !== 'production'` **and** the
  `x-e2e-verification` header equals a non-empty `E2E_VERIFICATION_SECRET`.
- `src/tests/e2e/e2eRateLimit.ts` helper; `src/tests/e2e/rate-limit-reset.setup.ts` runs first
  (`e2e-rate-limit-reset` project) and is a dependency of every other project.
- `e2e-webhook-integrity` resets in `beforeAll`/`afterAll`; `e2e-security-anon` resets after the
  login-bucket saturation; `razorpay-upi-payment` resets before posting the webhook.
- Unit tests: `resetRateLimits()` behaviour and the route's 404 gates.

## 4. Migration history reconciliation

Verified: live DB `xflxiilggdxwikndxnwq`; CLI link is the wrong project
(`aizlscbdtsdhvakkqbqq` / go4bite-demo) → `--db-url` only. Raw inventory: 129 local migrations,
110 ledger rows, 0 extra, 19 unrecorded.

Of the 19, **4 had genuinely never run** and were executed in ascending order inside explicit
transactions, then verified by their markers:

| Migration | Marker before → after |
|---|---|
| `20261111000100_auto_cancel_refund_amount` | no `cancellation_refund_amount` in `auto_reject_expired_orders` → present |
| `20261112000000_rapido_cod_settlement` | `auto_complete_stuck_orders` lacked COD settlement → present |
| `20261112000100_drop_awaiting_pickup_otp_status` | CHECK included `awaiting_pickup_otp` → removed |
| `20261122000000_raise_auto_reject_default` | default `5` → `30`; 30-minute body |

The other 15 were verified present (one, `20260920000003`, deliberately superseded by
`20260923000000_batch_delay_gate.sql`) and recorded.

Then all 19 versions were recorded with `supabase migration repair --status applied ... --db-url`.
Result: 129 local = 129 ledger rows, no missing/extra; `migration list` reports no drift;
`db push --dry-run` → *"Remote database is up to date."* Ledger backed up before writing.

CLI traps recorded in `supabase/CONNECTION-ISSUE.md`: use port 5432 for CLI commands (6543 breaks
prepared statements), and the installed v2.98.2 CLI rejects the repo's v3-only `[local_smtp]`
config key, so maintenance commands run from a scratch dir holding a copy of
`supabase/migrations`.

## 5. Runner hardening

`scripts/apply_migrations.mjs` now:

- creates `supabase_migrations.schema_migrations` if absent and reads recorded versions;
- skips any migration already recorded;
- runs each unrecorded file and inserts its ledger row (`ON CONFLICT DO NOTHING`) in the **same
  transaction**, so a failure cannot leave applied-but-unrecorded history again;
- only drops the legacy `settle_rider_week` signature on the run that executes `20260919000009`
  (an unconditional re-run would have dropped the live function and then skipped its migration);
- seeds `app_settings` coordinates only from `NEXT_PUBLIC_RESTO_LAT`/`LNG` (per-clone data belongs
  in `docs/clone-config.sql`).
- keeps the `const files = [...]` allowlist shape required by `runnerCoverage.test.ts`.

## 6. Lint

`android/**` added to `globalIgnores` (untracked generated bundle was 34/39 warnings); the five
real source warnings fixed. Target 0/0.

## Verification

1. `npm run lint` → 0 errors, 0 warnings.
2. Targeted vitest (rate limiter, reset route, runner coverage).
3. `tests/clone-identity.spec.ts` isolated → 6/6.
4. Webhook integrity spec isolated → green, without the old 60–90 s drain.
5. `npm run test:e2e:full` → triage anything still red; serial removes the concurrency class only.
6. Migration: `migration list` no drift; `db push --dry-run` nothing pending. Done.
7. Milestone tier: `npm run lint && npm run verify:static && npm run test && npm run build`.

## Risks / guardrails

- The reset route is production code, inert without both flags + secret; keep the 404 unit test.
- Full serial runs take ~30–45 min — the price of determinism.
- `getHomeMenuData` caches for 60 s; do not mutate the menu immediately before the clone spec.
- Never `db push --include-all` before repair; never trust `--linked` for live operations.
