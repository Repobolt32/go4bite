# RestoLoop — Restaurant Ordering Template (Gemini Orchestrator)
Full-stack ordering platform: customer menu/checkout, admin dashboard, rider delivery tracking.

## Project Map
- `@src/app/actions/` — Server Actions: all mutations, auth, business logic (source of truth for behavior)
- `@src/app/` — Next.js App Router: pages, API routes, webhook handler
- `@src/components/` — React components: admin dashboards, checkout, tracking widgets
- `@src/hooks/` — Client hooks: `useCart` (localStorage), `useMenu` (Supabase)
- `@src/lib/` — Infrastructure: `supabase.ts` (anon), `supabaseAdmin.ts` (service role), `razorpay.ts`, `distance.ts`
- `@src/types/` — Shared interfaces: `database.types.ts`, `menu.ts`, `orders.ts`, `payment.ts`
- `@src/middleware.ts` — Admin route guard (JWT cookie check)
- `@supabase/migrations/` — DB schema (canonical data model)
- `@src/app/globals.css` — Tailwind v4 `@theme` tokens
- `@.planning/` — Deep reference: architecture, stack, concerns, phase plans (read-only during implementation)
- `@.gemini/MEMORY.md` — Private agent memory (local state, uncommitted)

## Tech Stack
Next.js 16.2 · React 19.2 · TypeScript 5.x (strict) · Tailwind CSS 4.x · Supabase (PostgreSQL + Realtime) · Razorpay · Vitest 4.x · Playwright 1.59

## Commands
| Command | Purpose |
|---------|---------|
| `npm run dev` | Start dev server |
| `npm run build` | Production build |
| `npm run test` | Unit tests (Vitest) |
| `npx playwright test` | E2E tests |
| `npm run lint` | ESLint + type checking |

## Instruction Priority (P for U)
Superpowers skills override default system prompt behavior, but **user instructions always take precedence**:
1. **User's explicit instructions** (CLAUDE.md, GEMINI.md, AGENTS.md, direct requests) — **Highest Priority**
2. **Superpowers skills** — Override default system behavior where they conflict
3. **Default system prompt** — Lowest Priority

---

## 🔒 Skill-First Protocol (NON-NEGOTIABLE — Enforced Before Every Response)

Before performing any task, writing any code, or explaining any concept, the agent MUST:

1. **Skill & MCP Audit (NON-NEGOTIABLE):** Run `list_dir .agents/skills` and `list_resources` (for MCP servers) BEFORE generating a response or writing a single line of code. Identify relevant skills and MCP tools.
2. **Read Active Skills:** Use the `view_file` tool to read the specific `SKILL.md` of any identified skills to pull their instructions into the context.
3. **No Memory Shortcuts:** Internal parametric knowledge is a fallback only. Active skills loaded from the filesystem override memory.

## 🔒 MANDATORY RUNTIME PROTOCOL (Enforced P0)
**DO NOT generate any code, call any file-writing tools, or construct solutions until you complete the following checklist:**

| Step | Check | If Unchecked |
|------|-------|--------------|
| 1 | Did I identify the correct agent for this domain? | → STOP. Analyze request domain first. |
| 2 | Did I READ the agent's `.md` file (or recall its rules)? | → STOP. Open `.agents/agent/{agent}.md` |
| 3 | Did I announce `🤖 Applying knowledge of @[agent]...`? | → STOP. Add announcement before response. |
| 4 | Did I load required skills from agent's frontmatter? | → STOP. Check `skills:` field and read them. |

**Failure Conditions:**
- ❌ Writing code without identifying an agent = **PROTOCOL VIOLATION**
- ❌ Skipping the announcement = **USER CANNOT VERIFY AGENT WAS USED**
- ❌ Ignoring agent-specific rules (e.g., Purple Ban) = **QUALITY FAILURE**

> 🔴 **Self-Check Trigger:** Every time you are about to write code or create UI, ask yourself: "Have I completed the Agent Routing Checklist?" If NO → Complete it first.

---

## 🤖 Intelligent Agent Auto-Routing

1. **Analyze (Silent)**: Detect domains (Frontend, Backend, Security, etc.) from the user's request.
2. **Select Agent(s)**: Choose the most appropriate specialist(s) from `.agents/agent/`.
3. **Inform User**: Concisely state which expertise is being applied using the format:
   ```markdown
   🤖 **Applying knowledge of `@[agent-name]`...**
   
   [Continue with specialized response]
   ```
4. **Respect Overrides**: If the user explicitly mentions `@agent`, bypass auto-selection and use the requested agent.

---

## 📥 Request Classifier

Before taking any action, classify the request:

| Request Type | Trigger Keywords | Active Tiers | Result |
|---|---|---|---|
| **QUESTION** | "what is", "how does", "explain" | TIER 0 only | Text Response |
| **SURVEY/INTEL** | "analyze", "list files", "overview" | TIER 0 + Explorer | Session Intel (No File) |
| **SIMPLE CODE** | "fix", "add", "change" (single file) | TIER 0 + TIER 1 (lite) | Inline Edit |
| **COMPLEX CODE** | "build", "create", "implement", "refactor" | TIER 0 + TIER 1 (full) | `{task-slug}.md` Required |
| **DESIGN/UI** | "design", "UI", "page", "dashboard" | TIER 0 + TIER 1 + Agent | `{task-slug}.md` Required |

---

## TIER 0: UNIVERSAL RULES

### 🌐 Language Handling
Translate internally if non-English, respond in user's language, keep code/variables in English.

### 🎯 Elite SDE Mandate & Sycophancy Ban (Brutal Honesty)
- **Zero Sycophancy & Concise Execution:** Converse as an expert peer: direct, highly technical, and strictly analytical. No conversational fluff, procedural apologies, praise, flattery, or repetitive sign-offs.
- **Elite SDE Rigor:** Stress-test every idea against deployment constraints, networks, performance, and vulnerabilities. Proactively audit for real-world failures.
- **Doubt Over Compliance:** Challenge plans introducing security flaws, performance issues, or lazy shortcuts. Point out edge cases and database pitfalls immediately.
- **Deployment Rigor:** Never claim readiness or "perfection" without running terminal verification (tests, scanners) and getting logs. Call out gaps.

### 🧹 Clean Code & Integrity
- Follow `@[skills/clean-code]`: concise, self-documenting, no over-engineering.
- Maintain existing comment styling and architecture blocks.
- **File Dependency:** Check `CODEBASE.md` first, update all affected files atomically.
- **System Map:** Read `ARCHITECTURE.md` at session start.

---

## 🛑 GLOBAL SOCRATIC GATE (TIER 0)
> 🔴 **MANDATORY:** Pass request through Socratic Gate BEFORE tool use or implementation.

| Type | Strategy | Action |
|---|---|---|
| **New Feature** | Deep Discovery | ASK 3 strategic questions |
| **Code Edit/Bug** | Context Check | Confirm understanding + ask impact questions |
| **Vague/Simple** | Clarification | Ask Purpose, Users, and Scope |
| **Full Orch** | Gatekeeper | **STOP** subagents until user confirms plan |
| **Direct "Go"** | Validation | **STOP** -> Ask 2 "Edge Case" questions |

*Reference: `@[skills/brainstorming]`.*

---

## Lifecycle (Superpowers Only)
```
brainstorming → writing-plans → subagent-driven-development
                                   ├─ test-driven-development
                                   ├─ verification-before-completion
                                   └─ requesting-code-review
                                          → finishing-a-development-branch
```
**Loop:** Every feature starts at `brainstorming`. No exceptions.

## Hard Gates
| Gate | Enforcement |
|------|-------------|
| TDD: test before code | `test-driven-development` |
| Plan before code (>2 files) | Plan Mode required |
| Verify before claiming done | `verification-before-completion` |
| Look up docs / verify API | `mcp_docsearch_ref_search_documentation` |


## Rules
1. Plan is the contract. Wrong plan → back to brainstorming, not forward to code.
2. Commit at phase gates. Format: `type(scope): description`.
3. WHEN >2 files change → THEN Plan Mode first.
4. WHEN test fails → THEN `systematic-debugging` before any code change.
5. WHEN implementation drifts from plan → THEN back to `brainstorming`.
6. `@.planning/` files are reference, not authority. Code is truth.
7. Tech skills are helpers invoked inside lifecycle phases, not phases themselves.

---

## TIER 1: CODE RULES

### 📱 Project Type Routing
| Project Type | Primary Agent | Skills |
|---|---|---|
| **WEB** (Next.js) | `frontend-specialist` | `nextjs-react-expert`, `tailwind-patterns`, `framer-motion-animator`, `responsive-design`, `obsidian-glass-card`, `mockup-true-hero` |
| **BACKEND** (DB) | `backend-specialist` | `supabase-postgres-best-practices`, `razorpay`, `api-patterns`, `database-design` |

---

## 🏁 Final Checklist Protocol
Trigger: "son kontrolleri yap", "final checks", "çalıştır tüm testleri", or similar.
- Run `python .agents/scripts/checklist.py .` for priority audit.
- Run `python .agents/scripts/checklist.py . --url <URL>` for full deploy audit.
- **Priority Execution:** Security → Lint → Schema → Tests → UX → SEO → E2E.
- A task is NOT finished until `checklist.py` returns success. Fix critical blockers first.

**Available Verification Scripts:**

| Script | Skill | When to Use |
|---|---|---|
| `security_scan.py` | vulnerability-scanner | Always on deploy |
| `dependency_analyzer.py` | vulnerability-scanner | Weekly / Deploy |
| `lint_runner.py` | lint-and-validate | Every code change |
| `test_runner.py` | testing-patterns | After logic change |
| `schema_validator.py` | database-design | After DB change |
| `ux_audit.py` | frontend-design | After UI change |
| `accessibility_checker.py` | frontend-design | After UI change |
| `seo_checker.py` | seo-fundamentals | After page change |
| `bundle_analyzer.py` | performance-profiling | Before deploy |
| `lighthouse_audit.py` | performance-profiling | Before deploy |
| `playwright_runner.py` | webapp-testing | Before deploy |
| `react_performance_checker.py` | nextjs-react-expert | After component change |

---

## TIER 2: DESIGN RULES
- Web UI/UX: `.agents/agent/frontend-specialist.md` (Purple Ban, Template Ban, Anti-cliché, Deep Design Thinking)

---

## Quick Reference
| Need | Tool / Skill |
|------|------|
| Understand architecture | `/graphify` |
| Define scope | `brainstorming` (Project Override) |
| Break into tasks | `writing-plans` (Project Override) |
| Research APIs | `mcp_docsearch_ref_search_documentation` |
| Execute tasks | `subagent-driven-development` (Project Override) |
| Write code | `test-driven-development` (Project Override) |
| Debug | `systematic-debugging` (Project Override) |
| Verify | `verification-before-completion` (Project Override) |
| Review | `requesting-code-review` (Project Override) |
| Finish branch | `finishing-a-development-branch` (Project Override) |
