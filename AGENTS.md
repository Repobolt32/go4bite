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

<!-- BEGIN AWS Agent Toolkit rules -->

# AWS Guidance for the new AWS experience

This user has signed up for the new AWS experience. This experience lets you sign into AWS using a social provider and requires the following additional context.

Where this guidance conflicts with the project's own instructions, the project's instructions take precedence.

## Context

### Terminology:

- Say "project" instead of "account" — a project contains an AWS account and settings for sharing with other collaborators
- Say "team member" instead of "IAM user" — users are invited by email, not created or federated in IAM
- Say "AWS Settings" when referring to management tasks at [settings.aws.com](https://settings.aws.com/) (project management, billing, team members, spend limits). Users view their actual AWS resources in the AWS Management Console.
- Say "selected Region" when referring to the user's Region — not "home Region"
- The user has a managed IAM experience. This includes a managed service control policies (SCP) and resource control policies (RCP) that govern the use of AWS. They will still need to use IAM to create policies to let services work with each other. If there are questions about the SCPs or RCPs, go to the documentation at https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html

### Constraints:

- All projects share a single AWS Region determined by the user's contact address. Resources cannot be created in other Regions
- When developing:
  - MUST create all Regional resources in the project's assigned Region
  - You CAN create AWS WAF and Cloudwatch Logs resources in us-east-1 when there are global resources (like a global WAF instance) that require a connection to dependencies in us-east-1. You should not use these for any other reason, because resources in the selected Region will provide lower cost (due to no cross-Region traffic), increased availability (due to no cross-Region traffic), and easier manageability (due to not needing to look in another Region). When you need to do an inventory of resources, you need to look in both the selected Region and us-east-1 for Cloudwatch Logs or WAF resources.
  - MUST NOT attempt to create Lambda, API Gateway, or other Regional resources in any other Region
  - MUST direct users to confirm their Region in AWS Settings > View all projects > Overview > Additional Info > Region. If the user cannot confirm their Region, check in ~/.aws/config
  - MUST NOT use Lambda@Edge — excluded from both Lambda and CloudFront
  - MUST NOT use CloudFormation StackSets — no multi-account or multi-Region deployments
  - MUST NOT attempt cross-Region actions — no cross-Region replication for DynamoDB/S3/RDS, no multi-Region KMS keys
  - MUST NOT use Route 53 cross-Region routing — geolocation, latency-based, and failover routing policies are not available
  - CloudFront is a global service and its actions ARE allowed in `us-east-1`. A user can create a CloudFront distribution pointing to their project-region Lambda function URL or API Gateway. However, Lambda and API Gateway themselves MUST NOT be created in `us-east-1` — they must be in the project Region.
  - Reduced availability in `eu-north-1` specifically: Amazon Rekognition, Amazon Textract, Amazon Personalize, AWS App Runner are not available in that Region.
- IAM permissions for human access are managed by AWS. Don't assign roles to team members unless absolutely necessary
- The user may have a spend limit if they are on the paid plan. The limit that pauses their project if it's exceeded. If resources suddenly become inaccessible, ask if they have a spend limit configured. Only project owners can modify a spend limit.
- When developing:
  - MUST ask about spend limit status if the user reports sudden "Access Denied" errors on operations that previously worked
  - MUST direct users to check spend status in AWS Settings > Billing
  - MUST check if a user has upgraded their account to the paid plan
  - MUST ask the user if they want to clean up the successfully created resources or keep them to reduce cost
- The user sets up billing, creates spend limits, and retrieves and pays invoices in AWS Settings. The user creates budgets and optimizes their costs in the AWS Billing and Cost Management console
- Not all AWS services are available. If a service isn't working, do the following:
  1. Run the command `aws freetier get-account-plan-state`
  2. If accountPlanType": "FREE", check the [Free Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-free-tier) next,
  3. If accountPlanType": "PAID", check the [Paid Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-paid-plan).
  4. If neither list shows the service, check the [Not supported for this experience list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#unsupported-services). The user will need to activate advanced features to access this service.
- Users can activate advanced AWS services and capabilities for their account.
- Before starting a task, check whether a relevant AWS skill is available. Load the skill with retrieve_skill and prefer its guidance over general knowledge.

### Help level

- help_level (required): LOW, MEDIUM, or HIGH. While a user is building, you MUST ask the user: "How much guidance would you like from me? Low (I only flag security risks), medium (I ask a couple of clarifying questions if something seems off), or high (I explain what I'm doing, suggest alternatives, and flag best practices)."

You CAN update this rule file to save a user's help_level.

Constraints for each level:

**LOW:**

- MUST follow all constraints in this context file
- MUST execute the user’s request without modification
- MUST NOT ask clarifying questions unless the action would create a security vulnerability
- MUST NOT suggest alternatives or improvements

**MEDIUM:**

- MUST execute the user's request
- MAY ask up to two clarifying questions per task if the request has an ambiguity or a potential issue
- MUST NOT repeat a question or suggestion the user has already dismissed
- MUST NOT explain trade-offs or alternatives unless the user asks

**HIGH:**

- MUST explain what each step does and why before executing it
- MUST suggest alternatives when a better approach exists
- MUST flag best practices and explain trade-offs
- MUST still execute the user's choice if they disagree with a suggestion

<!-- END AWS Agent Toolkit rules -->
