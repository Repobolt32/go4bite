# RestoLoop — Agent Rules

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
| `npm run test` | Unit tests (Vitest) |
| `npx playwright test` | E2E tests |
| `npm run lint` | ESLint + type checking |

## Intelligent Routing (MANDATORY)

**Before ANY code/design work, classify the request and load the right skills.**

### Auto-Route by Task Type

| Task Type | Keywords | Load These Skills |
|-----------|----------|-------------------|
| **Frontend/UI** | component, button, card, layout, style, CSS, Tailwind, React | `frontend-design`, `react-best-practices`, `tailwind-patterns` |
| **Backend/API** | endpoint, route, API, server, action, mutation | `api-patterns`, `nodejs-best-practices` |
| **Database** | schema, migration, query, table, Supabase, RLS | `database-design`, `supabase-postgres-best-practices` |
| **Security** | auth, login, JWT, password, token, payment, webhook | `vulnerability-scanner`, `security-review` |
| **Bug Fix** | error, bug, crash, not working, broken, fix | `systematic-debugging`, `verify-changes` |
| **Testing** | test, coverage, unit, E2E, Playwright | `testing-patterns`, `tdd-workflow` |
| **Performance** | slow, optimize, speed, lag, Core Web Vitals | `performance-profiling`, `next-best-practices` |
| **Code Review** | review, audit, check quality | `code-review-checklist` |
| **Animation** | animate, transition, motion, Framer Motion | `framer-motion-animator`, `ui-animation` |

### Enforcement Protocol

1. **Classify silently** — detect domain from keywords
2. **Load skills** — use `skill` tool to load matching skills
3. **Apply principles** — follow the loaded skill's rules
4. **Verify** — run `npm run build && npm run test` before claiming done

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

## Template Rules (RestoLoop is clone-per-restaurant; multi-tenant comes later)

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
| 2 — Component | Logic/behavior change | Tier 1 + `npm run build` | ~2-3 min |
| 3 — Milestone | Pre-commit of a batch, after merging fixes, session end | `npm run lint && npm run test && npm run build` | ~3-5 min |
| 4 — Pre-deploy | Before release / pushing main | `npm run verify:predeploy` (lint + full unit + build + full E2E) or `python .opencode/scripts/checklist.py` | ~15 min |

E2E tier: use `npm run test:e2e:smoke` (6 critical specs / 15 tests — cart,
COD happy+cancel, blocked-order, owner-rider, razorpay CSP) for routine checks;
full `npx playwright test` (62 tests) only at tier 4. Debugging a flake? Re-run
the single spec with `--workers=1`.

**Rule: "Done" means the tier above passed — no regressions. Not "I think it
works." Skipping tiers silently is the only sin; the full suite is not required
for a 5-line change.

## Anti-Patterns (Do NOT Do)

- Don't trust client input — validate server-side
- Don't use `any` type
- Don't skip error handling
- Don't claim "done" without verification
- Don't batch multiple unrelated changes
- Don't skip skill loading for complex tasks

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
