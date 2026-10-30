# go4bite — Agent Rules

Restaurant ordering template (clone-per-restaurant): customer menu/checkout, admin dashboard, rider delivery tracking.

## Project Map

- `src/app/actions/` — Server Actions: mutations, auth, business logic (**source of truth**)
- `src/app/` — Next.js App Router: pages, API routes, webhook handler
- `src/components/` — React UI (admin dashboards, checkout, tracking widgets)
- `src/lib/` — Infrastructure glue (supabase, razorpay, distance, pricing)
- `src/types/` — Shared interfaces / generated types
- `supabase/migrations/` — DB schema (**canonical data model**)
- `.planning/` — Reference notes (read-only)

## Commands

| Command | Purpose |
|---------|---------|
| `npm run dev` | Start dev server |
| `npm run build` | Production build |
| `npm run lint` | ESLint + type checking |
| `npm run test` | Unit tests (Vitest, ~2,650 tests / ~5.5 min) |
| `npm run test:integration` | DB integration tests (needs test Supabase; nightly) |
| `npm run test:e2e:smoke` | Critical E2E smoke (6 specs / 15 tests, ~5 min) |
| `npx playwright test` | Full E2E (87 tests / 29 files; nightly/pre-deploy) |
| `npm run verify:static` | Template/safety static gates |
| `npm run verify:predeploy` | Lint + unit + build + full E2E |

## Intelligent Routing (MANDATORY)

**Before ANY code/design work, classify the request and load the right skills.**

### Auto-Route by Task Type

| Task Type | Keywords | Load These Skills |
|-----------|----------|-------------------|
| **Frontend/UI** | component, button, card, layout, style, CSS, Tailwind, React | `frontend-design`, `tailwind-patterns` |
| **Backend/API** | endpoint, route, API, server, action, mutation | `api-patterns` |
| **Database** | schema, migration, query, table, Supabase, RLS | `database-design`, `supabase-postgres-best-practices` |
| **Bug Fix** | error, bug, crash, not working, broken, fix | `systematic-debugging` |
| **Testing** | test, coverage, unit, E2E, Playwright | `testing-patterns`, `tdd` |
| **Performance** | slow, optimize, speed, lag, Core Web Vitals | `next-best-practices` |
| **Animation** | animate, transition, motion, Framer Motion | `framer-motion-animator` |

### Enforcement Protocol

1. **Classify silently** — detect domain from keywords
2. **Load skills** — use `skill` tool to load matching skills
3. **Apply principles** — follow the loaded skill's rules
4. **Verify** — run the matching tier below before claiming done

### Socratic Gate (Complex Work)

Before implementing complex features, **ask first**:
- What exactly needs to happen?
- What are the edge cases?
- What can go wrong?
- What's the simplest approach?

## Code Style

- TypeScript strict mode — no `any` types
- Concise, direct, no over-engineering
- Self-documenting code — minimize comments
- Follow existing patterns in the file you're editing
- Server Actions: always return `{ success, data?, error? }` format
- Error handling: try/catch every async operation

## Safety Rules

- `.planning/` — reference only, do not edit (history of the original build)
- `supabase/migrations/` — no destructive changes without confirmation
- `src/lib/razorpay.ts` and auth code — require approval for changes
- Don't claim "fixed" without running verification
- NEVER delete or move any file or directory of any size in the workspace without obtaining explicit, unambiguous user confirmation and consent.
- Before adding ANY billable external API call: grep the codebase for an
  existing call to the same endpoint (and check recent commits) — reuse it,
  widen its field mask, or cache its result instead of adding a duplicate.
  If a new call is genuinely unavoidable, justify why reuse is impossible.

## Template Rules (go4bite is clone-per-restaurant; multi-tenant comes later)

- **No restaurant-specific values in code, migrations, or tests.** Names,
  coordinates, URLs, package IDs, and storage keys flow through
  `NEXT_PUBLIC_RESTO_*` env vars or the manual `docs/clone-config.sql` step.
- **Migrations stay restaurant-neutral.** Never bake coordinates, names, or
  per-restaurant seeds into a migration — applied migrations can't be edited
  per clone. Per-clone data goes in `docs/clone-config.sql` only.
- **Keep multi-tenant doors open.** Don't remove `restaurant_id`-style keys or
  otherwise assume "exactly one restaurant ever" in new schema/code.
- **`TEMPLATE-DRIFT` tests are gates, not suggestions.** If a change needs a
  hardcoded brand string, the design is wrong — make it env-driven instead.

## Verification Protocol (MANDATORY, TIERED)

**Every task must end with proof, not claims — but match the tier to the change.
Running the full suite on every small edit wastes time; run the smallest tier
that proves the change.**

| Tier | When | Run This | Cost |
|------|------|----------|------|
| 1 — Targeted | Any code change | `npm run lint` + `npx vitest run <touched test files>` | seconds |
| 2 — Component | Logic/behavior change | Tier 1 + `npm run build` | ~3 min |
| 3 — Milestone | Pre-commit of a batch, after merging fixes, session end | `npm run lint && npm run verify:static && npm run test && npm run build` | ~7 min |
| 4 — Pre-deploy | Before release / pushing main | `npm run verify:static && npm run verify:predeploy` (+ `npm run test:integration` when a test DB is configured) or `python .opencode/scripts/checklist.py` | ~30 min |

E2E tier: `npm run test:e2e:smoke` runs 6 critical specs / 15 tests (~5 min) —
cart, COD happy+cancel, blocked-order, owner-rider, Razorpay CSP — and is the
PR gate. Full `npx playwright test` is 87 tests / 29 files and runs nightly or
pre-deploy; it keeps the `e2e-serial-global` dependency because those specs
mutate shared DB state. Debugging a flake? Re-run the single spec with
`--workers=1`.

**Rule: "Done" means the tier above passed — no regressions. Not "I think it
works." Skipping tiers silently is the only sin; the full suite is not required
for a 5-line change.

## Fact Discipline (hard rule)

For ANY checkable claim — versions, CLIs, APIs, repos, prices, benchmarks,
doc contents — verify with a tool (Tavily search/extract, `gh`, `--version`,
file read) BEFORE stating it. Append `[verified: <source or command>]` to the
claim. If you did not verify it, write `[unverified]` — never state it as fact.
Long sessions, compressed context, and "I remember" are exactly when this
matters most. Verify with the right tool: `gh`/file reads for GitHub and local
facts, Tavily for the open web. If a tool result contradicts a prior claim,
correct the claim explicitly in the next message.

## CI Gates

`.github/workflows/ci.yml` is the enforcement layer:

- `quality` on every PR/push — `npm ci`, lint, `verify:static`, unit, build
  (placeholder env). Make this a required check in branch protection.
- `smoke` on PR when `vars.E2E_ENABLED=true` — dedicated test Supabase only,
  never production.
- `integration` nightly when `vars.INTEGRATION_ENABLED=true` — fails if the
  suite silently skipped because the DB was not configured.

A green local run is not a gate unless CI enforces it. Do not merge with a red
`quality` or `smoke` job.

## Test Integrity

- Test behavior, not source text. Do not add tests that `readFileSync` a
  component or migration and regex it; durable invariants belong in
  `scripts/check-static-gates.mjs` or ESLint.
- No test-of-test assertions and no meta-tests that break on normal product
  changes.
- No bare `test.skip` in unit tests. DB-gated skips must be explicit and must
  fail CI when the DB is expected; irreversible integration rows stay documented.
- Mock-only assertions (`toHaveBeenCalled`) are not sufficient for money, auth,
  refund, or order-state paths; assert outputs and DB payloads.
- Tests must be deterministic: fake timers, no arbitrary `waitForTimeout` in
  E2E; use web-first assertions/`expect.poll`.
- Keep the pyramid: many fast unit tests, fewer integration, few E2E. Add E2E
  only for critical user flows with no lower-level coverage.

## Anti-Patterns (Do NOT Do)

- Don't trust client input — validate server-side
- Don't use `any` type
- Don't skip error handling
- Don't claim "done" without verification
- Don't batch multiple unrelated changes
- Don't skip skill loading for complex tasks
- Don't add source-string/meta tests or assert on another test file
- Don't leave skipped tests without a documented, tracked reason
- Don't make E2E the only coverage for business logic

## Workflow

For non-trivial work:
1. **Classify** — what domain is this? Load matching skills
2. **Plan** — understand scope before coding
3. **Implement** — with loaded skill principles
4. **Verify** — build + test + lint
5. **Review** — check for security, performance, edge cases

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
