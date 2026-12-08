# E2E suite determinism + migration history reconciliation (items 5–9)

Date: 2026-12-08
Status: implemented — full-suite verification in progress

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

## 7. CI carries the full suite

- `ubuntu-latest` resolves to 26.04, which Playwright 1.59 has no Chromium build for
  (`Playwright does not support chromium on ubuntu26.04-x64`). `smoke` and `full-e2e` are pinned to
  `ubuntu-24.04`; `quality` is unaffected (no browser).
- New `full-e2e` job (`workflow_dispatch` only, `timeout-minutes: 120`): 13 secrets + branding at
  job level, a preflight that fails when a required name is missing (Supabase URL + DB URL,
  admin/JWT/E2E secrets, Razorpay keys, tenant slug — the publishable/anon and
  secret/service-role keys are pair fallbacks), `npm ci` → `test:e2e:install` → `test:e2e:full`,
  and `playwright-full-report` (report + traces) uploaded on failure.
- Branding now comes from `NEXT_PUBLIC_RESTO_*` repo variables with **no fake defaults**. The
  `|| 'test-resto'` fallbacks caused the first CI failure: `PaymentTenantError:
  NEXT_PUBLIC_RESTO_ID=test-resto has no matching restaurants row`. A missing slug must fail the
  preflight, never build a ghost tenant.
- Required repo variables (all set): `NEXT_PUBLIC_RESTO_ID` (= `go4bite`, → `restaurants` row
  `03726470-8ba5-452a-9857-736466f77c99`), `_NAME`, `_TAGLINE`, `_PHONE`, `_CITY`, `_LAT`, `_LNG`.
- `CLAUDE.md` and the test-plan docs no longer reference a dedicated test Supabase project: E2E runs
  against the project the repo secrets point at, so every spec must create and clean up only its own
  rows.

## 8. Payment / refund spec corrections

`e2e-payment-edge.spec.ts` and `e2e-refund-paths.spec.ts` asserted behaviour the product does not
have, so they pinned failures instead of catching them:

- payment-edge: shared `openCheckout()` helper; declined card asserted from the visible inline
  error (scraping `frame.textContent('body')` matched hidden bootstrap copy containing "failed");
  bank-result button located via `expect.poll` across popup and frames; Razorpay close dispatched
  as a DOM event because its `div.z-[60]` layout layer intercepts pointer clicks.
- refund-paths: a settled COD cancellation is history, not an action item; an admin-reopened COD
  refund stays `payment_status = 'paid'` (cash, no provider refund); an unconfirmed online capture
  (`payment_status = 'pending'`) is not an actionable refund.
- `OrderTracker.tsx`: removed a stray ` do` that leaked into the delivery-code copy.

Both specs need the Razorpay **test** keys in the environment to exercise the live checkout frame;
the runs above used the configured project's keys.

## Current state (2026-12-08 06:35Z)

Branch `fix/e2e-determinism-migration-ledger`, PR #65 (`MERGEABLE`), five commits:

| Commit | Scope |
|---|---|
| `111f725` | serial runs, rate-limit reset seam, migration ledger reconciliation, runner hardening |
| `ed1fe1b` | CI runs against the configured project; 120-minute cap |
| `b92b6d1` | pin E2E jobs to `ubuntu-24.04` |
| `71260ab` | real tenant slug + branding from repo variables |
| `2ca8cbe` | payment/refund spec corrections, `OrderTracker` copy typo |

Verified done: migration ledger 129 = 129 with clean `db push --dry-run`; `npm run lint` 0/0;
`resetRateLimits()` proven across Next chunks (flood → 429 → reset → clear, bad secret → 404);
CI preflight passes with the new variables.

**Open:** the full suite has not yet run green end-to-end. Run
[48001954507](https://github.com/Repobolt32/go4bite/actions/runs/48001954507) is executing
`npm run test:e2e:full` on `2ca8cbe` (120-minute cap). Until it finishes, the 109/40/14 baseline
stands as the last known result.

## Remaining work

1. **Triage the full-suite result.** Download `playwright-full-report` on failure
   (`gh run download <id> -n playwright-full-report`), fix or quarantine per spec, re-dispatch.
   Two concurrent full suites must never run — they share one live database.
2. **Local milestone tier** once the suite is green:
   `npm run lint && npm run verify:static && npm run test && npm run build`.
3. **E2E flake budget.** Serial removed the concurrency class only; any residual failure is a real
   defect or a real flake and must be named, not masked.
4. **`todo.md`** still carries uncommitted working notes; decide whether it stays a scratch file.
5. **PR #65** merge once `quality` + a green `full-e2e` both hold, then re-check `main`.

## Risks / guardrails

- The reset route is production code, inert without both flags + secret; keep the 404 unit test.
- Full serial runs take ~30–45 min — the price of determinism.
- `getHomeMenuData` caches for 60 s; do not mutate the menu immediately before the clone spec.
- Never `db push --include-all` before repair; never trust `--linked` for live operations.
- Never leave `NEXT_PUBLIC_RESTO_ID` unset in a job that boots the app: it throws
  `PaymentTenantError` at payment time instead of failing fast. Preflight covers it.

## Triage of run 48001954507 (2026-12-08)

Every failure sorted into one of four buckets. Nothing was masked; each fix asserts the
behaviour the product actually has.

**CI configuration gaps** — fixed in `.github/workflows/ci.yml`:

- The browser map needs `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`; the server-side
  `GOOGLE_MAPS_API_KEY` is a different key and cannot stand in. Added as a repo secret
  and to the preflight list.
- `CRON_SECRET` absent made `/api/health` report `cron.degraded` (503), failing specs
  that assert a clean console. Jobs now pass an inert E2E-only value.

**Environment-gated, documented skips** — no silent skips:

- License specs (`admin-plan-page`, `login-during-grace`, `checkout-blocked-order`) skip
  with `LICENSE_ENV_MISSING` unless both `NEXT_PUBLIC_LICENSE_URL` and
  `CENTRAL_SUPABASE_SERVICE_ROLE_KEY` are present. The skip is describe-level so the
  seeding `beforeAll` never runs. Verified locally with both vars emptied: 4 skipped,
  no throw.
- `perf-navigation-prod.spec.ts` measures production prerender/cache behaviour and is
  meaningless against `next dev`; it now requires `E2E_PERF_PROD=true`.

**Product behaviour the old specs denied** (test drift):

- Map is gated behind "Show Live Map" since `6f6c83d`; four older specs never tapped it.
- Owner release window (`CANCEL_FREE_WINDOW_SECONDS`, default 30) hides freshly
  `confirmed` orders, so two lifecycle seeds were backdated 120 s.
- Login bucket is 5/60 s across one server; `owner-rider-smoke` resets it in
  `beforeEach` instead of mining the auth path.
- C5/M2/D9 had unreachable "defect" assertions (`offered = true; expect(false)`).
  Rewritten to the post-fix behaviour: no merge chip at the 2-active cap, no banner for
  an offline rider, and a dissolved batch after one stop is cancelled. D9 *proves* the
  dissolution: `stop 1`'s `batch_id` becomes null and no `Stop n of 2` survives.
- D9's poll used `?? 'pending'`, which made a legitimately-null `batch_id`
  indistinguishable from a missing row — it could never pass. Removed.
- `tracker-staleness-vc` VC4 backdated `location_updated_at` in the same UPDATE that
  moved `current_location`; the BUG-064 trigger overwrites the stamp with `now()` on any
  pin change, and the stamps were PC-clock values ~20 s off the DB. Now two statements
  on the `db_now()` clock. VC6 counted every server-action POST to the page URL
  (`getCancelPreview` + React's double mount); it now counts only unified-reader
  payloads (the ones carrying `serverNow`).
- `live-rider-movement` raced `waitForResponse` with a body predicate; it accumulates
  poll bodies and uses `expect.poll`.
- `rider-gps-refresh` wrote its "fresh" fix through a DB update the dashboard never sees;
  it now POSTs the real writer endpoint.

**Shared live database coupling:**

- `reconcile-settlements.js` gained `--rider=<uuid>`; `acceptance-payout` checks only the
  rider it seeded. A global `--check` reports **4 real historical mismatches** in the live
  DB (e.g. `de62ddd9 week=2026-11-09 stored 150 vs recomputed 280`). That is a data
  finding, not a test failure; it is left untouched — `--fix` would rewrite historical
  money rows and needs owner sign-off.

Local verification of every spec above: batch `C1/C5/D9/M2` (23 passed), the three license
specs (with and without env), owner-rider-smoke, lifecycle/integrity, admin-plan,
acceptance-payout (25 passed), and the four map/GPS specs plus VC2/VC4/VC6
(live-rider-movement 24 s, tracker VC2/VC4/VC6 green). `eslint` and `tsc --noEmit` clean.
