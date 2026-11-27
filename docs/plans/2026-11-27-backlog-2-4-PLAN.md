# Backlog Items 2–4 — Implementation Plan

> **Execution note (owner instruction):** This document is a plan only. It deliberately contains **no implementation code**. Every contract is stated as behavior, data shape, or required outcome. The executing agent writes the failing tests named under each task first, then the smallest implementation that satisfies them.
>
> **Goal-mode protocol (`/goal`):** run one phase per `/goal`; the phase's VCs are the completion condition. Execute tasks in order; do not begin a task until the previous task's exit gate in §0.6 is green. One task or logical batch = one commit.

**Goal:** Close the rider delivery-fraud hole (item 4), harden owner/rider sign-in (item 3), and add WhatsApp order confirmation plus a signed cross-device tracking link (item 2) — each with behavior-first verification criteria that survive repeated, context-compressed execution.

**Architecture:** Three independent, additive phases. Phase 1 puts a customer-held 6-digit delivery code behind a database-enforced gate around `deliver_order`. Phase 2 adds durable DB-backed login throttling, a length-first breached-password policy, password-manager autocomplete, and opt-in TOTP with single-use recovery codes. Phase 3 adds a persisted consent flag, an exception-safe outbox trigger, a retrying cron worker, a read-only tracking JWT accepted only by `getOrderTrackingData`, and an explicit "copy tracking link" path for cross-device access.

**Tech Stack:** Next.js 16.4.6 App Router (Server Actions, Route Handlers, `after()`), React 19.2.4, Supabase Postgres (service-role RPCs, `SECURITY DEFINER`, RLS enabled with no policies), `jose` 6.2.2, `otpauth` 9.6.0, HIBP Pwned Passwords range API, WhatsApp Cloud API (Graph v23.0), Vitest, Playwright.

**Verified facts used below (re-verify only if a tool result or file read contradicts them):**

- `after()` exists in the installed Next.js 16.4.6 docs at `node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md` — [verified: file read].
- Route Handler dynamic `params` are `Promise`-wrapped in this Next version — [verified: `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md:87`].
- `otpauth@9.6.0` exists, depends on `@noble/hashes@2.4.0`, and exposes `TOTP` with `validate({ token, window, afterCounter })`, `generate()`, `toString()`, and `Secret({ size })` — [verified: `npm view otpauth@9.6.0 dependencies`; https://github.com/hectorm/otpauth].
- HIBP Pwned Passwords range API: `GET https://api.pwnedpasswords.com/range/{first5 SHA-1}`, response lines `SUFFIX:COUNT`, optional `Add-Padding`, free, no key, no rate limit — [verified: HIBP API v3 docs].
- WhatsApp Cloud API: `POST https://graph.facebook.com/{Version}/{Phone-Number-ID}/messages`, `Authorization: Bearer <token>`, JSON body with `messaging_product`, `to`, `type: "template"`, `template.name`, `template.language.code`, and positional `components[0].parameters` — [verified: Meta Cloud API messages/template docs; example uses Graph v23.0]. URL-button component schema was **not** verified; this plan uses a body URL variable instead.
- Vercel cron frequency: Hobby allows once per day; Pro/Enterprise allow once per minute — [verified: https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing, fetched 2026-11-27].

**Codebase anchors (verified by file read):**

- `markOrderAsDeliveredRider` — `src/app/actions/riderActions.server.ts:689`; GPS freshness/distance checks at 725–770; called from `src/app/rider/dashboard/page.tsx:419`.
- `ownerConfirmDelivery` — `src/app/actions/ownerActions.ts:358`; UI at `src/components/owner/OwnerDashboardClient.tsx:299`.
- `getOrderTrackingData` — `src/app/actions/trackActions.ts:401`; tracking page fetch at `src/app/track/order/[id]/page.tsx:64` and `:136`.
- `createOrder` — `src/app/actions/orderActions.ts:432`; call sites in `src/components/CheckoutForm.tsx:907` and `:988`.
- Admin login — `src/app/actions/authActions.ts:69`; page `src/app/admin/login/page.tsx`; password change `src/app/actions/authActions.ts:138`, form `src/components/admin/ChangePasswordForm.tsx`, mounted at `src/app/admin/settings/page.tsx:142`.
- Rider login — `src/app/actions/riderActions.server.ts` (near line 118); page `src/app/rider/login/page.tsx`.
- Canonical order creation RPC — `supabase/migrations/20261122000002_create_order_items_snapshot_guard.sql`.
- Canonical delivery RPC — `supabase/migrations/20261030000001_deliver_order_credits_earning.sql`.
- Customer success page — `src/app/checkout/success/page.tsx` + `src/app/checkout/success/SuccessContent.tsx`.
- Cron route pattern — `src/app/api/cron/reconcile-webhook-events/route.ts`.
- Outbox-adjacent recovery path that can set an order to paid outside checkout — `src/lib/refundRecovery.ts` (lines 61 and 119).

---

## At a glance

| Phase | User-visible outcome | VCs | Exit gate |
|-------|----------------------|-----|-----------|
| 1 — Item 4 | Customer gets a 6-digit handover code; the rider must enter it; the DB refuses delivery without it or an audited owner override | 4 | Unit + integration + one delivery E2E |
| 2 — Item 3 | Login throttling survives multiple instances; weak/breached passwords rejected; owner can enable TOTP with recovery codes; password managers work | 4 | Unit + integration + one TOTP E2E |
| 3 — Item 2 | Opt-in WhatsApp confirmation with a tracking link that works on a new device; failures retry without blocking the order | 3 | Unit + integration + cross-device E2E |

Eleven VCs total for three features. Each VC is a risk boundary, not a task; several tasks share one VC. §4 lists what was deliberately left out.

---

## 0. Verification Contract (read fully before Task 1)

### 0.1 What a VC is

A verification criterion is a behavioral test with four mandatory parts:

1. **Setup** — the exact state (session, DB rows, clock, HTTP mocks). Mocks must be described in the test name or a comment.
2. **Act** — one public entry point (Server Action, RPC, route handler, rendered component, cron worker tick).
3. **Observable assertion** — returned value, serialized payload, cookie mutation, DB call arguments, DOM state, or HTTP request. "Function was called" alone is not an observation for money/auth/isolation.
4. **Failure proof** — for Class A, the mutation that must make the test fail (see §0.4).

A VC is not "run lint". Lint, typecheck, and build are **gates**, not VCs. A VC that cannot fail is not a VC; delete or rewrite it.

**Consolidation rule:** VCs are grouped by user-visible risk, not by task. One VC can cover several tasks and several assertions inside one test file. Do not write a VC per task; a task without a new VC is proven by the phase VC that owns its behavior. The VC lists below are deliberately short — add another VC only when a distinct failure mode would otherwise be unproven.

### 0.2 VC classes

| Class | Scope | Minimum evidence | Mutation proof |
|-------|-------|------------------|----------------|
| **A** | Money, auth/session, tenant/order isolation, secret disclosure, delivery state | Output + exact DB RPC payload or persisted state | Required |
| **B** | Business behavior that is not directly money/auth (message building, retry classification, eligibility, UI flow end-to-end) | Output or HTTP request/DB state | Required for retry/eligibility; otherwise recommended |
| **C** | UI attributes/accessibility | DOM assertion | Not required |

Class A VCs must assert **both** the outcome and the side effect: e.g. `success: false` *and* `deliver_order` never called; `success: true` *and* the exact RPC argument object; `viewer: 'link'` *and* no session cookie set.

### 0.3 Permissive mocks — the core rule

Start every VC from the **ideal intended behavior** — what a correct system must do for the customer, rider, or attacker — and write the assertion for that outcome first. Then design the mock as the attacker's ideal world (the target row always exists, the provider always says yes, the session always looks valid), never the implementation's ideal world. The test proves the production guard produces the ideal result, not that the mock happened to return nothing.

- DB mock: when the action queries `orders`, return the target order **even if the request is for another order, another rider, or a deleted record**. If the guard fails, the test will wrongly succeed — that is the point. The assertion must show the guard refused before using the row (assert the DB was **not** queried when authorization is session-only, or that the RPC was not called).
- HTTP mock: return `200 OK` from WhatsApp/HIBP even on paths where the code must not call them; separately assert `fetch` was not called. A 500 mock can hide a missing guard.
- Auth mock: `verifyAdminSession`/`verifyRiderSession` return success unless the VC is specifically about an invalid session. A VC that passes because the session mock failed proves nothing.
- Clock: fake timers set to a fixed instant; never depend on wall clock. For "fresh location" tests, set `captured_at` relative to the fake now.
- Wrong-order tests: the session contains order A, the action is called with order B, and the DB returns B anyway. Assert refusal **and** that B's row/RPC was untouched.

Every Class A VC description below names the permissive behavior explicitly as **Mock:**.

### 0.4 Mandatory mutation proof (Class A)

After a Class A VC is green:

1. Temporarily remove or invert the guard the VC is meant to prove (e.g. delete the `delivery_code_verified_at` gate, accept any tracking token audience, skip the throttle call).
2. Run only that VC. It **must fail**.
3. Restore the guard; re-run only that VC. It must pass.
4. Record both outputs in the evidence log. If step 2 still passes, the VC is vacuous — rewrite it before proceeding.

This is the only accepted proof that a test is actually protecting the behavior. Do not commit the mutation.

### 0.5 Anti-gaming rules

- No source-text assertions (`readFileSync` + regex over components/migrations). Durable invariants belong in `scripts/check-static-gates.mjs` or ESLint, and only when behavior cannot express them.
- No asserting on another test file, no test-of-test, no bare `test.skip` in unit tests.
- Do not mock the function under test. Mock its boundaries (`supabaseAdmin`, `fetch`, `cookies`, `headers`, `next/cache`, `next/server`).
- For money/auth/refund/order-state, `toHaveBeenCalled` is insufficient; assert the exact payload and the returned user-visible result.
- Assert secrets/PII **absent**: serialize the response, request body, and logger calls and assert the delivery code, phone number, address, tracking token, TOTP secret, and password do not appear where they must not.
- E2E: web-first assertions (`expect(locator).toBeVisible()`, `expect.poll`), no `waitForTimeout`. Seed through the UI or SQL; clean up rows in `afterAll`.
- A test that passes only because a mock returned "not found" is invalid. Change the mock to return the row and prove the guard still refuses.

### 0.6 Goal-mode protocol and gates

`/goal` evaluates after each turn using only the conversation — it does not run commands or read files [verified: https://code.claude.com/docs/en/goal.md]. Therefore: run every check in the turn and let the output appear in the transcript; never rely on a file or the evidence log to prove completion. Finish every turn with the tree shippable: mutation proofs are applied, observed, and restored within the same turn, never left across turns. Use one goal per session/phase — `/goal` allows one active goal per session.

Per task:

1. **Read** the files listed under the task. Follow their existing patterns; do not restructure unrelated code.
2. **Write the failing VCs** listed for that task (unit first, then integration/E2E where specified).
3. **Run only those VCs** — they must fail for the intended reason, not a compile error. Record the first failing output.
4. **Implement** the smallest change that satisfies them.
5. **Run the VCs** — green.
6. **Mutation proof** for each Class A VC; record results; restore.
7. **Tier 1 gate:** `npm run lint` + `npx vitest run <touched test files>`.
8. **Evidence log** rows (one per VC) updated.
9. **Commit** per task or logical batch that shares a VC. Never commit half a VC; do not force a commit for a checklist line that produces no behavior change.

Phase exit gate (after the last task):

- Tier 2 for that phase: `npm run lint && npm run build` plus the phase's integration tests (`npm run test:integration -- <files>` where a test DB is configured) and specified E2E.
- `npm run verify:static` if the phase touched migrations/env/scripts.
- No unchecked task remains; no evidence row has an empty mutation column for Class A.

Stop and surface to the owner — do **not** guess — when:

- a migration would need to drop/rename an existing object or column (AGENTS: destructive change needs confirmation);
- a change touches `src/lib/razorpay.ts` or auth semantics beyond what this plan specifies (AGENTS: approval required);
- a VC cannot be made to fail (vacuous) or the mutation proof does not fail;
- a Meta/Vercel/HIBP external assumption is contradicted by a live response;
- any secret or PII would have to be logged to make a test pass.

### 0.7 Evidence log

Create `docs/plans/2026-11-27-backlog-2-4-EVIDENCE.md` on the first task. One row per VC:

`| VC | Command | First failing output (one line) | Passing output (one line) | Mutation tried | Mutation failed? | Date |`

Rules: paste real command output, not summaries; one line each is enough. Never mark a task done without its rows. The log is working evidence, not a test artifact; do not add assertions about it. The `/goal` evaluator does not read this file — it is a human audit trail. The transcript must still show each command and its result.

### 0.8 Test environment and commands

- Unit: `npx vitest run src/tests/unit/<path>`; full unit is `npm run test` (~5.5 min, tier 3 only).
- Integration: `npm run test:integration` (requires the test Supabase env; DB-gated skips must be explicit and fail CI when a DB is expected).
- E2E smoke config: `playwright.smoke.config.ts`; new delivery/tracking specs are **not** added to smoke until they are stable for two consecutive nightlies.
- E2E serial: `npx playwright test <spec> --workers=1`.
- Fake timers: `vi.useFakeTimers()`; set system time explicitly in `beforeEach`; restore in `afterEach`.
- Env for unit tests that exercise secrets: set `JWT_SECRET`, `PICKUP_OTP_SECRET`, `DELIVERY_CODE_SECRET`, `TOTP_ENCRYPTION_SECRET` to fixture values in `beforeEach`; never read the developer's real `.env`.

### 0.9 Ready-to-paste `/goal` conditions

`/goal` holds one condition per session, max 4,000 characters, and its evaluator judges only the transcript [verified: https://code.claude.com/docs/en/goal.md]. The 11 VCs are therefore **acceptance criteria inside one phase goal**, not 11 separate goals. Paste the matching block before the phase's first task; clear the goal if a §0.6 stop condition triggers.

Each block is a single paragraph so it pastes cleanly. The command output must appear in the transcript — the evaluator cannot run it.

**Phase 1 goal:**

```text
Implement Phase 1 (item 4) of docs/plans/2026-11-27-backlog-2-4-PLAN.md exactly; do not implement Phases 2-3. Met only when the transcript shows: (1) npx vitest run src/tests/unit/lib/sealedSecret.test.ts src/tests/unit/lib/deliveryCode.test.ts src/tests/unit/actions/orderActions.deliveryCode.test.ts src/tests/unit/actions/riderActions.deliveryCode.test.ts src/tests/unit/security/delivery-code-leak.test.ts src/tests/unit/actions/trackActions.deliveryCode.test.ts src/components/OrderTracker.test.tsx exits 0 with 0 skipped tests; (2) npm run test:integration -- src/tests/integration/delivery/delivery-handover.test.ts exits 0 and reports its test count against the configured test DB — if the DB is unavailable, report that and stop instead of claiming this item; (3) npx playwright test src/tests/e2e/delivery-code.spec.ts --workers=1 exits 0; (4) npm run lint and npm run build exit 0; (5) for every Class A VC in Phase 1, the transcript shows the guard removed, the VC failing, the guard restored, and the VC passing, all within one turn, with no mutation left in the final tree; (6) final git status shows only files listed in the plan. Constraints: no any, no test.skip, no source-text tests, no delivery code/hash/ciphertext in rider action responses, logs, or the fetchActiveOrders/getRiderActiveOrder payloads; no destructive migration; do not rebuild ownerConfirmDelivery. Stop after 30 turns.
```

**Phase 2 goal:**

```text
Implement Phase 2 (item 3) of docs/plans/2026-11-27-backlog-2-4-PLAN.md. Do not begin until the transcript contains the owner's explicit approval of the auth changes (section 2.4); if approval is absent, stop and ask. Met only when: (1) npx vitest run src/tests/unit/lib/authThrottle.test.ts src/tests/unit/lib/passwordPolicy.test.ts src/tests/unit/lib/breachedPassword.test.ts src/tests/unit/actions/authHardening.test.ts src/tests/unit/lib/totp.test.ts src/tests/unit/actions/totpActions.test.ts src/tests/unit/components/loginAutocomplete.test.tsx exits 0 with 0 skipped; (2) npm run test:integration -- src/tests/integration/auth/auth-hardening.test.ts exits 0 and reports its test count; if the DB is unavailable, report and stop instead of claiming this item; (3) npx playwright test src/tests/e2e/admin-totp.spec.ts --workers=1 exits 0 and covers enrollment, two-step login, one recovery-code login, and disable; (4) npm run lint and npm run build exit 0; (5) every Class A mutation proof failed then passed after restore within one turn, no mutation remains; (6) the transcript shows assertions that no password, TOTP secret, recovery code, or challenge token appears in responses or logs, and that auth_throttle stores no raw phone; (7) final git status shows only plan-listed files. Constraints: 2FA off by default, fail closed on throttle DB errors, no any, no test.skip, no source-text tests. Stop after 30 turns.
```

**Phase 3 goal:**

```text
Implement Phase 3 (item 2) of docs/plans/2026-11-27-backlog-2-4-PLAN.md, shipping dark with WHATSAPP_ENABLED=false. Met only when: (1) npx vitest run src/tests/unit/lib/whatsapp.test.ts src/tests/unit/lib/whatsappOutbox.test.ts src/tests/unit/api/whatsappOutboxRoute.test.ts src/tests/unit/lib/trackingToken.test.ts src/tests/unit/actions/trackToken.test.ts src/tests/unit/app/trackRoute.test.ts src/tests/unit/actions/orderActions.consent.test.ts exits 0 with 0 skipped; (2) npm run test:integration -- src/tests/integration/whatsapp/outbox.test.ts exits 0 and reports its test count; if the DB is unavailable, report and stop instead of claiming this item; (3) npx playwright test src/tests/e2e/tracking-link.spec.ts --workers=1 exits 0 and opens the tracking link in a fresh cookie-less context; (4) npm run verify:scheduler exits 0 and includes /api/cron/whatsapp-outbox; (5) npm run lint, npm run verify:static, and npm run build exit 0; (6) every Class A mutation proof failed then passed after restore within one turn, no mutation remains; (7) the transcript shows the exact WhatsApp request URL and body and that no delivery code, address, full phone, or tracking token is logged, and that a link viewer cannot mutate; (8) final git status shows only plan-listed files. Constraints: no real WhatsApp send, no test-only endpoint, no destructive migration, no new billable API, no any, no test.skip, no source-text tests. Stop after 30 turns.
```

---

## 1. Phase map and rationale

| Phase | Backlog item | Why this order | Commit boundary |
|-------|--------------|----------------|-----------------|
| **1** | Item 4 — delivery proof | Closes a direct payout hole; self-contained; no external accounts. Phase 3 later reuses the same sealed-secret pattern. | T1.x, one commit each |
| **2** | Item 3 — admin security | Auth-heavy; must be stable before Phase 3 adds a second token audience. Auth changes in this phase need the owner's explicit approval at the phase gate. | T2.x |
| **3** | Item 2 — WhatsApp + tracking link | Largest operational surface (Meta template, env, cron). Benefits from a stable tree and from Phase 1's "delivery code" UI. Ships dark (`WHATSAPP_ENABLED=false`) until the template is approved. | T3.x |

**Correction to the backlog text (item 4):** the ticket says "No customer-side or owner-side delivery confirmation exists anywhere." An owner-side path **does** exist: `ownerConfirmDelivery` at `src/app/actions/ownerActions.ts:358` requires an admin session, a reason (3–500 chars), verified pickup, and stamps `delivery_override_at/reason/by`. Do not rebuild it. What is missing is *customer-side* proof and a gate that applies to the normal rider path. This plan adds that gate and makes the owner override atomic inside `deliver_order`; it does not add a second owner confirmation UI.

**Scope guard:** no multi-tenant migration. Every new table keeps `order_id`/`restaurant_id`-compatible keys where a future tenant split would need them, and no migration hardcodes a restaurant name, coordinate, URL, or brand string.

---

## Phase 1 — Item 4: Customer-held delivery handover proof

### 1.1 Problem, threat model, and outcome

**Current behavior (verified):** `markOrderAsDeliveredRider` (`src/app/actions/riderActions.server.ts:689`) requires a valid rider session, ownership of the order, `out_for_delivery`, a verified pickup code, a location fix ≤ 60 s old and ≤ 200 m from the customer pin, and no open batch stop. The location is self-reported; `recordRiderLocation` only rejects implied speed above 120 km/h. A paced fake track or a mock-location app therefore passes. `deliver_order` then marks the order delivered and credits `riders.total_earnings`.

**Threat model:** an assigned rider with the pickup code (insider) marks delivered without handing over. Anonymous callers cannot reach this path. The loss is the rider payout, plus a refunded prepaid order if the customer never receives it.

**Outcome:** the customer receives a 6-digit delivery code at checkout/confirmation. The rider must obtain it at handover and enter it in the rider dashboard. The code is bound to the order, stored only as an HMAC and a sealed copy, attempt-limited, and revealed in the tracker only when the order is `out_for_delivery`. The database — not the rider action — enforces the gate: `deliver_order` refuses a code-required order with no verified code and no owner override, so a future caller cannot bypass it.

**Non-goals:** customer-side "I received it" confirmation (the code is the proof); GPS attestation (Play Integrity / App Attest is a separate hardening item); a second owner UI (the existing `ownerConfirmDelivery` remains, now atomic).

### 1.2 Data model

New migration: `supabase/migrations/20261127000001_delivery_handover_proof.sql`. Additive only; no column dropped or renamed in this phase.

**New `orders` columns:**

| Column | Type | Default | Purpose |
|--------|------|---------|---------|
| `delivery_code_required` | `BOOLEAN NOT NULL` | `false` | Gate flag. `false` keeps legacy rows, direct E2E inserts, and old app instances working. New app-created orders set `true`. |
| `delivery_code_hash` | `TEXT` | `NULL` | Lowercase hex HMAC-SHA256 of `delivery-code:v1:{order_id}:{code}`. Never plaintext. |
| `delivery_code_encrypted` | `TEXT` | `NULL` | AES-256-GCM sealed copy (`v1.iv.tag.ciphertext`, base64url) for customer display; decrypted only in `getOrderTrackingData`. |
| `delivery_code_verified_at` | `TIMESTAMPTZ` | `NULL` | Set only by `verify_delivery_code` after a correct code. |
| `delivery_code_attempts` | `INTEGER NOT NULL` | `0` | Wrong-code counter for the current lockout window. |
| `delivery_code_locked_until` | `TIMESTAMPTZ` | `NULL` | Set for 15 minutes after 5 wrong attempts. |

**Constraint:** `CHECK (delivery_code_required = false OR (delivery_code_hash IS NOT NULL AND delivery_code_encrypted IS NOT NULL))`. Existing rows satisfy it via the default.

**Privilege hardening:** `REVOKE SELECT (delivery_code_hash, delivery_code_encrypted) ON public.orders FROM anon, authenticated;` as defense in depth. The app reads these columns only through the service-role client. Verify before writing the migration that RLS on `orders` has no policy granting `SELECT` to `anon`/`authenticated`; if a policy exists, record it and stop for owner review — do not guess.

**Constants (not restaurant-specific, so allowed in the migration):** 5 attempts, 15-minute lockout, 6-digit code space. Expose the remaining attempts/lock seconds to the UI through RPC return values, not duplicated app constants.

### 1.3 RPC contracts

**A. `verify_delivery_code(p_order_id UUID, p_rider_id UUID, p_code_hash TEXT)`**

`SECURITY DEFINER`, `SET search_path = public`, revoke from `PUBLIC`/`anon`/`authenticated`, grant to `service_role`. Returns a single row: `status TEXT`, `attempts_remaining INTEGER`, `locked_until TIMESTAMPTZ`.

Behavior, in order:

1. `SELECT` the order `FOR UPDATE` by `p_order_id`.
2. If no row, rider mismatch, or `order_status <> 'out_for_delivery'` → `not_available`; no writes.
3. If `delivery_code_required = false` → `not_required`; no writes.
4. If `delivery_code_verified_at IS NOT NULL` → `already_verified` with `attempts_remaining` unchanged; no writes.
5. If `delivery_code_locked_until > now()` → `locked` with `locked_until`; no writes.
6. If `p_code_hash` equals `delivery_code_hash` (normalize both to lowercase hex) → set `verified_at = now()`, `attempts = 0`, `locked_until = NULL`; return `ok`, remaining 0.
7. Otherwise increment `attempts`. If `attempts >= 5`, set `locked_until = now() + 15 minutes` and return `locked`; else return `invalid` with `attempts_remaining = 5 - attempts`.

Hash comparison in Postgres is not constant-time; the online attempt limit plus lockout makes timing attacks useless here. The RPC is service-role only. Do not return the stored hash in any status.

**B. `deliver_order` — keep the 3-arg signature, add a 5-arg overload**

Existing 3-arg function (`p_order_id UUID, p_rider_id UUID, p_rider_earning NUMERIC`) must keep working for legacy/`delivery_code_required=false` orders and existing integration tests. Replace its body in place so it delegates to the 5-arg overload with `NULL` override arguments. This closes the old ungated body without dropping the function.

New overload: `deliver_order(p_order_id UUID, p_rider_id UUID, p_rider_earning NUMERIC, p_override_reason TEXT, p_override_by TEXT)` — `SECURITY DEFINER`, `SET search_path = public`, service-role only. No default arguments (avoids ambiguity with the 3-arg overload).

Behavior:

1. Lock the order `FOR UPDATE`.
2. Preserve the existing eligibility checks and the exact failure string `Order not found or delivery proof missing`: wrong id/rider, not `out_for_delivery`, or `pickup_otp_verified_at IS NULL`.
3. If `delivery_code_required` and `delivery_code_verified_at IS NULL`:
   - no override, or `btrim(p_override_reason)` shorter than 3 characters → raise `Delivery code required`;
   - otherwise stamp `delivery_override_at = now()`, `delivery_override_reason = btrim(...)`, `delivery_override_by = NULLIF(btrim(p_override_by), '')`.
4. Perform the existing update: `order_status = 'delivered'`, `delivered_at = now()`, `rider_earning = p_rider_earning`, COD `payment_status` transition unchanged.
5. Credit `riders.total_deliveries` and `riders.total_earnings` exactly once, unchanged from the current body.
6. Return `void`.

**C. `create_order_with_items(p_order JSONB, p_items JSONB)` — replace the then-current definition**

Copy the full current definition from `20261122000002_create_order_items_snapshot_guard.sql` (do not retype from memory), then change only:

1. Honor an app-supplied `id`: insert `COALESCE(NULLIF(p_order->>'id','')::UUID, gen_random_uuid())`. The app must send a valid UUID; invalid text raises and is treated as a caller bug. Idempotency fast path still returns the existing id and ignores the supplied one.
2. Insert `delivery_code_required`, `delivery_code_hash`, `delivery_code_encrypted` from `p_order`, with `required` defaulting to `false` when absent. `delivery_code_attempts` stays at its `0` default.
3. Preserve every existing snapshot/length/price guard and the `v_expected` calculation exactly.

Revoke/grant exactly as the current definition does. This RPC is replaced again in Phase 3 for consent columns; Phase 3 must start from this file's latest definition.

### 1.4 Tasks

#### T1.1 — Migration: columns, privileges, RPCs

**Files:** Create `supabase/migrations/20261127000001_delivery_handover_proof.sql`; test `src/tests/integration/delivery/delivery-handover.test.ts`.

Steps:

- [ ] Read `20261030000001_deliver_order_credits_earning.sql` and `20261122000002_create_order_items_snapshot_guard.sql` in full. Copy the existing bodies; change only what §1.3 specifies.
- [ ] Check `orders` RLS policies for any `SELECT` grant to `anon`/`authenticated`. If found, stop and report before adding the column-level revoke.
- [ ] Write the migration: columns, check constraint, column revokes, `verify_delivery_code`, the 5-arg `deliver_order`, the replaced 3-arg `deliver_order`, and the replaced `create_order_with_items`.
- [ ] Apply to the test database with the repo's existing migration workflow (read the README/deploy checklist; do not invent a new command).
- [ ] Write the database half of VC-4.1 below (creation binding, verify transitions, deliver gate, override, double-credit). Run it; it must fail before the app-side tasks, then pass when the migration is applied. Do not add a separate VC per RPC.
- [ ] `npm run lint`; commit only the migration and integration test.

**Exit:** integration file green against the test DB; no destructive statement (no `DROP TABLE`, no dropped column). A `CREATE OR REPLACE` of a function and the addition of an overload are allowed.

#### T1.2 — Shared sealed-secret helper (DRY with pickup OTP)

**Files:** Create `src/lib/sealedSecret.ts`; modify `src/lib/pickupOtp.ts` to call it; test `src/tests/unit/lib/sealedSecret.test.ts`.

Behavior: derive a 32-byte key from the app secret plus a caller-supplied purpose string using SHA-256 (same construction as `pickupOtp.ts`'s `encryptionKey`); AES-256-GCM; output `v1.{iv}.{tag}.{ciphertext}` base64url; decrypt rejects wrong purpose, wrong secret, tampered components, and malformed versions without throwing raw crypto errors.

Steps:

- [ ] Write the failing unit tests: round-trip; unique ciphertext for identical plaintext; tamper each component; wrong purpose; wrong secret; malformed string.
- [ ] Extract the existing private helpers from `pickupOtp.ts` into `sealedSecret.ts` without changing their output format or key derivation for the pickup purpose.
- [ ] Point `pickupOtp.ts` at the helper; run its existing unit tests unchanged.
- [ ] Tier 1 gate; commit.

**Exit:** existing pickup OTP tests pass unchanged; new helper tests pass.

#### T1.3 — Delivery-code library

**Files:** Create `src/lib/deliveryCode.ts`; modify `.env.example`; test `src/tests/unit/lib/deliveryCode.test.ts`.

Exports (behavioral contract):

- `generateDeliveryCode()` → exactly 6 ASCII digits, including leading zeros, uniformly random (`crypto.randomInt`, not `Math.random`).
- `hashDeliveryCode(code, orderId)` → lowercase hex HMAC-SHA256 over `delivery-code:v1:{orderId}:{trimmed code}`. Key source: `DELIVERY_CODE_SECRET`, else `PICKUP_OTP_SECRET`, else `JWT_SECRET`; if none, throw a configuration error (fail closed).
- `buildDeliveryCode(orderId)` → `{ code, hash, encrypted }`, using the shared sealed-secret helper with purpose `delivery-code`.
- `decryptDeliveryCode(encrypted)` → the 6-digit code or `null` on any failure (never throw to the tracker).
- `isDeliveryCodeFormat(value)` → true only for a trimmed 6-digit string.

Steps:

- [ ] Write the failing tests: format over 1,000 generations (all match `/^\d{6}$/`, at least one leading-zero case is not required — do not flake on randomness; instead assert the generator pads a forced low value only if the implementation exposes an injectable RNG; otherwise assert format and uniqueness across 1,000 draws); hash differs for a different order id and a different code; decrypt round-trip; decrypt returns `null` for wrong purpose, tamper, and garbage; missing all three secrets throws.
- [ ] Implement; add `DELIVERY_CODE_SECRET=` to `.env.example` with a comment that it falls back to `PICKUP_OTP_SECRET`/`JWT_SECRET`.
- [ ] Tier 1; commit.

**Exit:** tests green; no secret value appears in any thrown error or log.

#### T1.4 — Order creation carries a bound code

**Files:** Modify `src/app/actions/orderActions.ts` (`createOrder`, around line 432), `src/app/actions/orderActions.ts` `OrderInput` if a server-only field is needed (do not accept an id or code from the client); test `src/tests/unit/actions/orderActions.deliveryCode.test.ts`.

Behavior:

- `createOrder` generates `orderId = crypto.randomUUID()` server-side and `{ code, hash, encrypted } = buildDeliveryCode(orderId)` **before** the RPC.
- `p_order` includes `id`, `delivery_code_required: true`, `delivery_code_hash`, `delivery_code_encrypted`.
- The RPC's returned id is used for the session, response, and any later write. On idempotency replay, the returned existing id wins; the generated code is discarded and no new code is written.
- If `buildDeliveryCode` throws (no secret), return `{ success: false, error: 'Server configuration error' }` before any DB call.

Steps:

- [ ] Read `createOrder`'s current `p_order` construction and the `create_order_with_items` call; list every existing field so none is dropped.
- [ ] Write the failing test: mock `supabaseAdmin.rpc`, capture args, assert `p_order.id` is a UUID, `delivery_code_required === true`, the hash equals `hashDeliveryCode(extractedCodeFromSealedCopy, p_order.id)`, and the RPC was called once. Also test missing-secret failure with no RPC call.
- [ ] Implement; run Tier 1; commit.

**Exit:** unit green; the creation-binding assertions in VC-4.1 pass (stored row matches).

#### T1.5 — Rider action enforces the code

**Files:** Modify `src/app/actions/riderActions.server.ts` (`markOrderAsDeliveredRider`, line 689; `fetchActiveOrders` ~992; `getRiderActiveOrder` ~1128); test `src/tests/unit/actions/riderActions.deliveryCode.test.ts` and `src/tests/unit/security/delivery-code-leak.test.ts`.

Behavior:

- Signature becomes `markOrderAsDeliveredRider(sessionToken, orderId, riderId, deliveryCode?)`. Existing 3-arg callers keep working.
- Order of checks is fixed: session/ownership → order state → pickup proof → fresh location/distance → **then** code. A rider who is not at the address must not consume a code attempt.
- If `delivery_code_required` and no validly formatted code → `{ success: false, error: 'Enter the 6-digit delivery code from the customer.' }`; no RPCs.
- Call `verify_delivery_code(orderId, riderId, hashDeliveryCode(code, orderId))`. Map: `ok`/`already_verified`/`not_required` → proceed; `invalid` → error with attempts remaining; `locked` → error with lock minutes; `not_available` → generic retry error. On non-`ok`, do not call `deliver_order`.
- On `ok`, call the 3-arg `deliver_order` exactly as today (the DB gate is a second line of defense).
- Replace every `.from('orders').select('*')` in this file with an explicit column allowlist plus a mapper that returns only the fields the existing UI consumes. Sensitive fields (`delivery_code_hash`, `delivery_code_encrypted`, `delivery_code_attempts`, `delivery_code_locked_until`, `delivery_code_verified_at`, `pickup_otp_hash` or equivalent) must never reach the response. Build the allowlist by reading the current consumers; do not guess.

Steps:

- [ ] Write failing VCs VC-4.2 and VC-4.3 (rider-path and leak assertions only; do not duplicate the database VC).
- [ ] Implement the action changes and the RPC call.
- [ ] Run Tier 1; mutation-prove VC-4.1; commit.

**Exit:** VC-4.2/4.3 green with mutation evidence.

#### T1.6 — Rider dashboard handover dialog

**Files:** Modify `src/app/rider/dashboard/page.tsx` (`handleDelivered`, line 400; the delivery button area); test add to `src/app/rider/dashboard/page.test.tsx` (existing test file).

Behavior:

- Tapping "Delivered" on an order that requires a code opens an accessible dialog with a label, a numeric 6-digit input (`inputMode="numeric"`, `autoComplete="one-time-code"`, max length 6), Cancel, and Confirm.
- Confirm calls `markOrderAsDeliveredRider(token, orderId, rider.id, code)`.
- On failure, the dialog stays open and shows the server message (including attempts remaining or lock time); on success, it closes and refreshes as today.
- The existing GPS refresh before delivery stays. For code-required orders, the GPS refresh happens before the dialog is submitted (or on confirm); do not remove it.
- No code is stored in `localStorage`/`sessionStorage`; it lives in component state and is cleared on close.

Steps:

- [ ] Read the existing delivery button and test harness; preserve current selectors.
- [ ] Write failing DOM VCs: dialog opens; numeric input attributes; wrong-code error rendered from a mocked failure; success calls the action with the 4th argument; storage is untouched.
- [ ] Implement; Tier 1; commit.

**Exit:** new DOM tests green; existing rider dashboard tests green.

#### T1.7 — Customer reveal in the tracker

**Files:** Modify `src/app/actions/trackActions.ts` (`getOrderTrackingData`, line 401), `src/app/track/order/[id]/page.tsx`, `src/components/OrderTracker.tsx`; test `src/tests/unit/actions/trackActions.deliveryCode.test.ts`, add cases to `src/components/OrderTracker.test.tsx`.

Behavior:

- `getOrderTrackingData` returns `deliveryCode: string | null` in addition to its current fields.
- It decrypts/reveals **only** when: the caller is authorized by the existing session check, `delivery_code_required` is true, `order_status === 'out_for_delivery'`, and `delivery_code_verified_at` is null. Otherwise `null` (including terminal statuses and `confirmed`/`preparing`).
- The decrypted code must never be included in the `order` object; only the top-level `deliveryCode`.
- `OrderTracker` accepts a separate `initialDeliveryCode` prop; when present it renders a card titled like "Share this code with your rider at handover", with the code as six large digits and a short instruction. No copy button is needed in this phase.
- The tracker page passes the value; it never reads it from a cookie or URL.

Steps:

- [ ] Write the reveal/authorization assertions of VC-4.3 plus the component case (code shown only when present).
- [ ] Implement; Tier 1; mutation-prove the reveal guard in VC-4.3; commit.

**Exit:** VC-4.3 green with mutation evidence; no existing tracker test regression.

#### T1.8 — E2E: end-to-end handover

**Files:** Create `src/tests/e2e/delivery-code.spec.ts` (not added to `playwright.smoke.config.ts` yet).

Flow (serial, `--workers=1`):

- [ ] Seed/fixture a ready order with a known customer pin and a rider, following `admin-manual-dispatch-delivery.spec.ts`'s seeding pattern.
- [ ] Admin dispatches/assigns; rider logs in, grants geolocation near the pin (`context.grantPermissions(['geolocation'])`, `setGeolocation`), starts riding.
- [ ] Customer tracker (same browser context or a second context with the session) shows the 6-digit code only after the status becomes `out_for_delivery`; assert it is absent before.
- [ ] Rider clicks Delivered, enters a wrong code, sees the attempts message; enters the correct code, sees success and the order disappears from active orders.
- [ ] SQL assertion: `order_status='delivered'`, `delivery_code_verified_at` not null, rider earnings incremented once.
- [ ] `afterAll` cleanup deletes the created orders/outbox/riders/throttle rows; documented as irreversible test rows.

**Exit:** spec passes twice consecutively locally; not in smoke yet.

#### T1.9 — Ops documentation

**Files:** Create `docs/DELIVERY-CODE.md`; update `.env.example`; update the deployment checklist file found by reading `.opencode/scripts/` and `docs/` (do not invent a path).

Content: what the customer sees, what the rider must do, the 5-attempt/15-minute lockout, how the owner overrides with a reason, how to rotate `DELIVERY_CODE_SECRET` (note: rotation invalidates outstanding unverified codes; verified/delivered orders are unaffected), and the fact that legacy/direct-insert orders default to no code.

**Exit:** doc links to the migration and VC-4.1; `npm run verify:static` green.

### 1.5 Verification criteria (4 VCs — grouped by risk, not by task)

Each VC is one test file (unit or integration) plus, where noted, DOM/E2E cases. Multiple `it` cases inside a VC are expected; additional VC files are not.

#### VC-4.1 — Code creation and database handover gate (Class A — unit + integration)

Files: `src/tests/unit/actions/orderActions.deliveryCode.test.ts`, `src/tests/integration/delivery/delivery-handover.test.ts`.

Unit cases (permissive RPC mock returns success):

- `createOrder` sends a valid UUID as `p_order.id`, `delivery_code_required: true`, a hash, and a sealed copy; decrypting the sealed copy and recomputing the hash with `p_order.id` matches exactly; the RPC is called once; no plaintext code appears in the returned value.
- With `DELIVERY_CODE_SECRET`, `PICKUP_OTP_SECRET`, and `JWT_SECRET` all unset, `createOrder` returns failure and makes **no** RPC call.

Integration cases (real test DB; no mocks):

- `create_order_with_items` honors the supplied id and stores `required=true`, hash, encrypted; a call without an id generates one; an idempotency-key replay returns the original id and does not rewrite the code.
- `verify_delivery_code`: wrong hash → `invalid` with decreasing `attempts_remaining`; the 5th wrong → `locked`; a correct hash while locked → `locked` and `delivery_code_verified_at` stays null; after SQL sets `locked_until` in the past, the correct hash → `ok` and `verified_at` is set; repeating → `already_verified`.
- `deliver_order` 3-arg on a required, unverified order → raises; 5-arg with null and whitespace-only reasons → raises; 5-arg with a valid reason → delivered, override columns stamped; on a `required=false` order → 3-arg succeeds; after verification → 3-arg succeeds; rider earnings increase exactly once and a second delivery call raises without crediting again.

**Mock doctrine:** the unit mock never returns "not found"; the integration test attacks the real gate with a direct RPC bypass. A passing result must come from the gate, not from missing data.

**Mutation:** remove the `delivery_code_required AND verified_at IS NULL` condition (and the override check) from `deliver_order`; the integration gate cases must fail. Restore.

#### VC-4.2 — Rider path cannot bypass handover (Class A — unit + one integration)

File: `src/tests/unit/actions/riderActions.deliveryCode.test.ts`; one real-RPC case may live in `delivery-handover.test.ts`.

Cases (session/order/location/pickup all valid and permissive):

- Required order, no code → refusal, `verify_delivery_code` and `deliver_order` never called.
- Wrong code → `verify_delivery_code` called with the hash bound to the order id; `deliver_order` not called; the error exposes attempts remaining.
- Locked / not-available → `deliver_order` not called.
- Correct code → `deliver_order` called exactly once with `{ p_order_id, p_rider_id, p_rider_earning }` and the returned success is passed through.
- Stale or far location with a **correct** code → refusal and `verify_delivery_code` never called (no attempt consumed).
- `delivery_code_required=false` → delivery proceeds without verification (legacy).
- Integration: the action + real RPC produce a delivered order with `delivery_code_verified_at` set.

**Mock doctrine:** the DB/RPC mocks always return the target order and success; only the code outcome changes.

**Mutation:** delete the code branch from the action; the "no code" and "wrong code" cases must fail. Restore.

#### VC-4.3 — Code never leaks; reveal only during handover (Class A — unit + DOM)

Files: `src/tests/unit/security/delivery-code-leak.test.ts`, `src/tests/unit/actions/trackActions.deliveryCode.test.ts`, add cases to `src/components/OrderTracker.test.tsx`.

Cases:

- Rider `fetchActiveOrders` and `getRiderActiveOrder` with a permissive row containing `delivery_code_hash`, `delivery_code_encrypted`, `delivery_code_attempts`, `delivery_code_locked_until`, `delivery_code_verified_at`, and a plaintext code: `JSON.stringify` of each response contains none of those names or values; `delivery_code_required` may remain.
- Tracker, authorized session, `out_for_delivery`, required, unverified → `deliveryCode` is six digits; the nested `order` object contains no hash/ciphertext.
- `confirmed` / `preparing` → `deliveryCode: null`; `delivered` / `cancelled` → null.
- No session, or a session for another order (while the DB mock returns the requested order anyway) → refusal and the orders query is never executed.
- The tracker action sets no cookie.
- DOM: the code card renders only when the prop is present; it is absent before handover.

**Mutation:** revert one rider query to `select('*')` and pass rows straight through → the leak case must fail. Move the reveal condition to `confirmed` → the timing case must fail. Restore.

#### VC-4.4 — End-to-end handover (Class B — Playwright)

File: `src/tests/e2e/delivery-code.spec.ts`. One spec, serial.

- Code absent in the tracker before `out_for_delivery`; present after.
- Wrong code shows attempts; correct code delivers; the order leaves the active list.
- SQL confirms delivered, `verified_at` set, earnings credited once.
- Cleanup in `afterAll`; documented irreversible rows.

**Run:** `npx playwright test src/tests/e2e/delivery-code.spec.ts --workers=1`.

### 1.6 Phase exit gate and rollback

- All four VCs green; Class A mutation evidence recorded.
- `npm run lint && npm run verify:static && npm run build`.
- Integration file green against the test DB (or explicitly skipped with a documented reason and a red CI when DB is expected).
- Rollback: the migration is additive, so reverting the app code leaves the columns/functions harmless. Do **not** drop the columns in a rollback without owner confirmation. Dropping the 5-arg overload and restoring the old 3-arg body is acceptable only if a release must be rolled back before any rider uses a code.

---

## Phase 2 — Item 3: Admin and rider sign-in hardening

### 2.1 Problem and outcome

**Current behavior (verified):** `login` (`src/app/actions/authActions.ts:69`) and `loginRider` (`src/app/actions/riderActions.server.ts`, near line 118) use the in-memory `rateLimit` helper — 5 attempts per IP (admin) or per phone (rider) per minute, **per process**. Serverless instances multiply the allowance, and a distributed attacker is not slowed. Password changes and rider creation/reset enforce only a minimum of 8 characters (`authActions.ts:138`, `riderManagementActions.ts`), with no breached-password screening. There is no second factor. The admin login form's input has a visible label but no `name`/`autocomplete`; the rider form likewise.

**Outcome:**

- Durable, cross-instance login throttling for admin password, rider password, and TOTP, with a fail-closed posture on DB errors and no raw phone numbers stored.
- A length-first password policy (12–128, no composition rules), rejection of the current password/identity tokens, and a k-anonymity HIBP check that fails open only on provider outage with a loud, password-free warning.
- Opt-in TOTP for the owner with 8 single-use recovery codes, replay protection across instances, password re-authentication for enrollment/disable/regeneration, and epoch rotation so enabling or disabling invalidates other sessions.
- Password-manager-correct `name`/`autocomplete`/label wiring on both login forms and the TOTP step, with existing placeholders and button text preserved.

**Non-goals:** Google/social login; SMS-based 2FA; WebAuthn (a future item); changing the admin session lifetime; per-rider 2FA.

### 2.2 Data model

New migration: `supabase/migrations/20261127000002_auth_hardening.sql`. New tables and functions only; no existing column or table is altered.

**`auth_throttle`** (durable counters; one row per key):

| Column | Type | Notes |
|--------|------|-------|
| `key` | `TEXT PRIMARY KEY` | Namespaced key, e.g. `admin:login:ip:{ip}`; phone keys are HMACs, never raw numbers. |
| `failures` | `INTEGER NOT NULL DEFAULT 0` | Failures in the current window. |
| `window_started_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | Window anchor. |
| `locked_until` | `TIMESTAMPTZ` | Null when not locked. |
| `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | Housekeeping. |

RLS enabled, no policies; revoke all from `anon`/`authenticated`; service role only. No cron cleanup needed — each key resets in place; a periodic `DELETE ... WHERE updated_at < now() - interval '24 hours'` is optional and must not be required for correctness.

**`owner_totp`** (singleton, mirrors the existing settings-row pattern):

| Column | Type | Notes |
|--------|------|-------|
| `id` | `SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1)` | Single owner; a future tenant split adds `restaurant_id` and replaces the PK. |
| `secret_encrypted` | `TEXT NOT NULL` | Sealed with the shared helper, purpose `totp`. Never returned after enrollment. |
| `confirmed_at` | `TIMESTAMPTZ` | Null while enrollment is pending; 2FA is off unless non-null. |
| `last_used_step` | `BIGINT NOT NULL DEFAULT -1` | RFC 6238 time step of the last accepted code; anti-replay. |
| `created_at` / `updated_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | |

**`owner_recovery_codes`**: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `code_hash TEXT NOT NULL UNIQUE`, `used_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`. Eight rows per generation; regeneration deletes and replaces them.

**RPC `consume_auth_attempt(p_key TEXT, p_limit INTEGER, p_window_seconds INTEGER, p_lock_seconds INTEGER)`** returns `allowed BOOLEAN`, `remaining INTEGER`, `retry_after_seconds INTEGER`. `SECURITY DEFINER`, pinned `search_path`, service role only. Semantics: insert-if-missing, lock the row `FOR UPDATE`; an active `locked_until` denies; an expired window resets; the attempt that reaches `p_limit` sets `locked_until = now() + p_lock_seconds` and denies; otherwise increment and allow. The attempt is consumed **before** password/TOTP verification.

**RPC `clear_auth_attempts(p_key TEXT)`** deletes the row. Called only after a successful password/TOTP verification, for the IP and identity keys — never for the global key.

**RPC `consume_totp_step(p_step BIGINT)`** returns `BOOLEAN`: atomically updates `last_used_step = p_step` only when `confirmed_at IS NOT NULL AND last_used_step < p_step`; true means the step was fresh. This is the cross-instance replay guard.

Recovery-code consumption is an atomic conditional `UPDATE ... SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL RETURNING id` through the service-role client.

### 2.3 Design decisions

**Throttle policies (server-side constants, restaurant-neutral):**

| Surface | Keys | Limit / window | Lock | On success clear |
|---------|------|----------------|------|------------------|
| Admin password | `admin:login:ip:{ip}`, `admin:login:global` | 5 / 15 min; 50 / 15 min | 15 min; 5 min | IP key |
| Rider password | `rider:login:phone:{hmac}`, `rider:login:ip:{ip}`, `rider:login:global` | 5 / 15 min; 10 / 15 min; 50 / 15 min | 15 min each | phone + IP |
| Admin TOTP | `admin:totp:ip:{ip}`, `admin:totp:global` | 5 / 15 min; 50 / 15 min | 15 min; 5 min | IP |
| Enrollment/recovery | `admin:totp-enroll:ip:{ip}` | 5 / 15 min | 15 min | IP |

The existing in-memory `rateLimit` stays as layer 1 (fast, per-process); the durable RPC is layer 2 and is authoritative. If the RPC errors, the action refuses with a generic "try again shortly" message and logs the error without credentials (fail closed). Phone keys use HMAC-SHA256 over the normalized phone with `AUTH_THROTTLE_SECRET` (fallback `JWT_SECRET`), so the table never contains a raw number.

**Password policy** (`src/lib/passwordPolicy.ts`): 12–128 characters counted by code points; must not equal the current password; must not contain the username, name, or phone (case-insensitive, tokens of 3+ characters) when supplied; reject a static set of common passwords and all-one-character strings. No forced character classes. The policy returns a reason code plus user-safe message; it never logs or echoes the password.

**Breach screening** (`src/lib/breachedPassword.ts`): SHA-1 the password, send only the first 5 uppercase hex characters to `https://api.pwnedpasswords.com/range/{prefix}` with `Add-Padding: true` and a generic `User-Agent` (`resto-password-policy`), compare the remaining suffix against the response, and treat a count > 0 as breached. Timeout 2.5 s via `AbortSignal.timeout`. Free, no key, no request body, no password/prefix in logs. On non-200/network/timeout, return `unavailable`; the caller **allows** the password (fail open) and logs one warning with the status only. `PASSWORD_BREACH_CHECK=off` is an explicit test/dev escape hatch (default `on`); E2E sets it to `off` so the suite does not depend on the public API. No new billable API: grep for `pwnedpasswords` / `api.pwnedpasswords.com` first and reuse if a helper already exists.

**TOTP** (`src/lib/totp.ts`, using `otpauth@9.6.0`): 20-byte random secret; 6 digits, 30 s period, SHA-1 (authenticator-compatible); issuer `process.env.NEXT_PUBLIC_RESTO_NAME || 'Restaurant'`, account label `owner`. Enroll by showing the base32 secret and the `otpauth://` URI as text for manual entry — no QR image service, so the secret never leaves the server to a third party. Verification uses `validate({ token, window: 1, afterCounter: last_used_step })` and then `consume_totp_step(candidateStep)`; a valid code whose CAS fails is rejected. Secret sealed with the shared helper, purpose `totp`, key from `TOTP_ENCRYPTION_SECRET` → `PICKUP_OTP_SECRET` → `JWT_SECRET`; if none, enrollment fails closed and the owner is told to fix configuration.

**Challenge token** (`src/lib/totpChallenge.ts`): JWT signed with the admin role secret, audience `go4bite:admin-totp` (distinct from `go4bite:admin`), issuer unchanged, 5-minute expiry, claims `{ role: 'admin', stage: 'totp', pv: true }`. `verifyAdminSession` therefore rejects it. The token lives only in React state on the login page; never in cookies/localStorage. A stolen token alone is useless because the code/recovery step still consumes a throttled, replay-protected secret.

**Recovery codes:** 8 codes, each 16 base32 characters from 10 random bytes, displayed once as `XXXX-XXXX-XXXX-XXXX`; normalization uppercases and strips non-alphanumerics; stored as HMAC-SHA256 with purpose `recovery-code:v1`; single-use via the conditional update. Regeneration requires the password and a current TOTP code.

**Epoch and cookie rotation:** enabling, disabling, or regenerating recovery codes bumps the admin session epoch and immediately sets a fresh `__Host-admin_session` cookie for the requesting client, so the owner is not logged out by their own action while other sessions are invalidated. Login with 2FA sets the cookie only after the second factor succeeds.

**Password re-authentication:** enrollment start, confirmation, disable, and recovery regeneration each require the current password inside the same server action; a wrong password consumes the durable throttle key.

### 2.4 Approval gate

This phase changes auth semantics. Before writing T2.1, present the exact files and behavior changes to the owner and obtain explicit approval (AGENTS: "auth — approval required"). The request for item 3 is the requirement, not the code approval. Files that will change: `src/app/actions/authActions.ts`, `src/app/actions/riderActions.server.ts`, `src/app/actions/riderManagementActions.ts`, `src/lib/jwtSecrets.ts` (Phase 3 only), `src/app/admin/login/page.tsx`, `src/app/rider/login/page.tsx`, `src/components/admin/ChangePasswordForm.tsx`, `src/app/admin/settings/page.tsx`.

### 2.5 Tasks

#### T2.1 — Auth-hardening migration

**Files:** Create `supabase/migrations/20261127000002_auth_hardening.sql`; test `src/tests/integration/auth/auth-hardening.test.ts`.

- [ ] Read the existing settings-table migration for the singleton pattern; read `bump_admin_session_version` before relying on it.
- [ ] Add the three tables, RLS/revokes, and the three RPCs in §2.2.
- [ ] Integration: concurrent `consume_auth_attempt` calls never exceed the limit (simulate with parallel RPC calls); lock expires; clear deletes; `consume_totp_step` accepts a higher step once and rejects an equal/lower step; recovery-code conditional update is single-use.
- [ ] Apply to the test DB; Tier 1; commit.

#### T2.2 — Throttle, password-policy, and breach libs

**Files:** Create `src/lib/authThrottle.ts`, `src/lib/passwordPolicy.ts`, `src/lib/breachedPassword.ts`; tests `src/tests/unit/lib/authThrottle.test.ts`, `passwordPolicy.test.ts`, `breachedPassword.test.ts`.

- [ ] `authThrottle`: wraps the RPCs; `consume(key, policy)` returns `{ allowed, retryAfterSeconds }`; on RPC error returns a fail-closed result flagged `unavailable`; `clear(keys)` best-effort (a clear failure must not log the user out, but must be logged without credentials).
- [ ] `passwordPolicy`: rules in §2.3; deterministic; no I/O.
- [ ] `breachedPassword`: exact URL/headers/timeout; never includes the password in an error; returns `breached | safe | unavailable`.
- [ ] Unit VCs cover VC-3.1 (lib half) and VC-3.2 (policy/HIBP half).
- [ ] Tier 1; commit.

#### T2.3 — Wire throttle and policy into the actions

**Files:** Modify `src/app/actions/authActions.ts` (`login`, `changePassword`), `src/app/actions/riderActions.server.ts` (`loginRider`), `src/app/actions/riderManagementActions.ts` (`createRider`, `resetRiderPassword`); test `src/tests/unit/actions/authHardening.test.ts`.

- [ ] Admin login: in-memory → durable IP/global → password verify → license → 2FA branch (T2.4) or session. Clear IP on success. Failure increments both layers.
- [ ] Rider login: in-memory → durable phone/IP/global → rider lookup → active → bcrypt. Clear phone/IP on success; identical error for unknown phone and wrong password.
- [ ] `changePassword`: verify current → reject same → local policy → breach check → bcrypt → epoch bump. A rejection writes nothing and does not bump the epoch.
- [ ] `createRider` / `resetRiderPassword`: local policy with rider identifiers → breach check → bcrypt/insert/update. Rejection makes no DB write.
- [ ] Unit VCs VC-3.1 and VC-3.2 (action halves). Tier 1; commit.

**Exit:** VC-3.1 and VC-3.2 green with mutation evidence.

#### T2.4 — TOTP core and server actions

**Files:** Create `src/lib/totp.ts`, `src/lib/totpChallenge.ts`, `src/app/actions/totpActions.ts`; modify `src/app/actions/authActions.ts`; tests `src/tests/unit/lib/totp.test.ts`, `src/tests/unit/actions/totpActions.test.ts`.

- [ ] Add `otpauth@9.6.0` (`npm install otpauth@9.6.0`); confirm `npm view otpauth@9.6.0 dependencies` still shows `@noble/hashes@2.4.0`; commit the lockfile.
- [ ] Implement generate/seal/verify/recovery helpers and the challenge sign/verify.
- [ ] Actions: `startTotpEnrollment`, `confirmTotpEnrollment`, `disableTotp`, `regenerateRecoveryCodes`, `verifyAdminSecondFactor`. All re-authenticate the password, throttle, and return `{ success, data?, error? }`.
- [ ] `login` returns `{ success: true, data: { requiresTotp: true, challengeToken } }` and sets no cookie when 2FA is confirmed; otherwise unchanged.
- [ ] Unit VCs: VC-3.3 (unit half). Tier 1; commit.

#### T2.5 — TOTP UI

**Files:** Create `src/components/admin/TotpSettings.tsx`; modify `src/app/admin/login/page.tsx`, `src/app/admin/settings/page.tsx`; tests add to `src/app/admin/login/page.test.tsx` (create if absent) and a new `src/components/admin/TotpSettings.test.tsx`.

- [ ] Login page: after `requiresTotp`, render a second step with a 6-digit input (`autocomplete="one-time-code"`) and a "use a recovery code" toggle; the challenge token stays in state; success routes to `/admin/orders`; expiry shows a restart message.
- [ ] Settings "Security" tab: status, enroll wizard (password → secret/URI text → confirm → recovery codes shown once with copy), disable, regenerate.
- [ ] Show recovery codes only in the action response; never fetch them again.
- [ ] Tier 1; commit.

**Exit:** VC-3.3 (unit half) green.

#### T2.6 — Autocomplete and labels

**Files:** Modify `src/app/admin/login/page.tsx`, `src/app/rider/login/page.tsx`, `src/components/admin/ChangePasswordForm.tsx`; test `src/tests/unit/components/loginAutocomplete.test.tsx`.

- [ ] Admin password: `name="password"`, `autoComplete="current-password"`, `id` + `htmlFor` label; add a visually hidden `name="username" autoComplete="username"` field with value `owner` (not `display:none`).
- [ ] Rider phone: `name="phone"`, `autoComplete="username"`, `inputMode="tel"`, `id` + label; password: `name="password"`, `autoComplete="current-password"`.
- [ ] TOTP: `name="totp"`, `autoComplete="one-time-code"`, `inputMode="numeric"`, `maxLength=6`; recovery mode `autoComplete="off"`.
- [ ] Change password: current `autoComplete="current-password"`, new `autoComplete="new-password"`, names and labels.
- [ ] Preserve every existing placeholder and button string used by E2E.
- [ ] DOM VCs VC-3.4; Tier 1; commit.

#### T2.7 — TOTP end-to-end

**File:** `src/tests/e2e/admin-totp.spec.ts`.

- [ ] Enroll through the real UI; read the displayed base32 secret; compute a code with `otpauth` in the test; confirm; save the recovery codes from the page.
- [ ] Log out, log in with password → second step → TOTP code → admin dashboard.
- [ ] Log out, log in again, use a recovery code once → success; second use → rejected.
- [ ] Disable 2FA → single-step login restored.
- [ ] Cleanup: delete `owner_totp`, `owner_recovery_codes`, and throttle rows in `afterAll`; restore the password if changed.

#### T2.8 — Docs and env

**Files:** Create `docs/ADMIN-2FA.md`; update `.env.example` (`AUTH_THROTTLE_SECRET`, `TOTP_ENCRYPTION_SECRET`, `PASSWORD_BREACH_CHECK`); update the deployment checklist.

Content: recovery-code storage guidance, lost-authenticator escape hatch (`DELETE FROM owner_totp; DELETE FROM owner_recovery_codes;` at the DB, then log in with the password), secret rotation consequences, HIBP fail-open behavior, and how to disable breach checking only outside production.

### 2.6 Verification criteria (4 VCs — grouped by risk)

#### VC-3.1 — Durable throttling holds across instances (Class A — unit + integration)

Files: unit cases in `src/tests/unit/actions/authHardening.test.ts` and `src/tests/unit/lib/authThrottle.test.ts`; integration in `auth-hardening.test.ts`.

- In-memory limiter allows and the password is correct, but the durable RPC returns `locked` → login refuses, no session cookie is set, no admin token is signed. Assert the RPC keys are exactly `admin:login:ip:{ip}` and `admin:login:global`.
- A successful login clears the IP key and **not** the global key; a failed login does not clear anything.
- Rider: the phone key is an HMAC (not the raw phone); success clears phone + IP, not global.
- RPC error → login refuses with a generic error (fail closed) and logs no credentials.
- Integration: five failed attempts lock the key; a correct password is still refused while locked; after SQL moves `locked_until` into the past, the correct password succeeds; a simulated second instance (new module state / cleared in-memory limiter) is still blocked by the same row.

**Mock doctrine:** the in-memory limiter always allows and the password verifier always succeeds; only the durable row denies. A test that passes because bcrypt failed proves nothing.

**Mutation:** skip the durable consume call; the locked-login case must fail. Restore.

#### VC-3.2 — Password policy and breach screening (Class A — unit)

File: `src/tests/unit/actions/authHardening.test.ts` (plus lib tests).

- 11 characters rejected, 12 accepted; same-as-current rejected; identifier-containing rejected; common/all-same rejected.
- A breached password returns a user-safe rejection; `changePassword` does not update `owner_credentials` and does not bump the epoch; `createRider` does not insert; `resetRiderPassword` does not update.
- HIBP request: exactly `https://api.pwnedpasswords.com/range/{first5}`, uppercase prefix, `Add-Padding: true`, no request body; the password never appears in the URL, response, or logger calls.
- Timeout/non-200 → password accepted (fail open), one warning with status only, DB write proceeds.
- `PASSWORD_BREACH_CHECK=off` → no fetch is made.
- Applies identically to all three entry points.

**Mutation:** force the breach result to `safe`; the breached-password case must fail. Restore.

#### VC-3.3 — TOTP lifecycle (Class A — unit + integration + E2E)

Files: `src/tests/unit/actions/totpActions.test.ts`, `src/tests/unit/lib/totp.test.ts`, integration cases, `src/tests/e2e/admin-totp.spec.ts`.

Unit/integration cases:

- No confirmed `owner_totp` row → `login` is single-step, sets the admin cookie (default-off regression).
- Confirmed row + correct password → `requiresTotp: true`, **no** admin cookie; the challenge token is rejected by `verifyAdminSession` (wrong audience) and by every admin-only action.
- Correct TOTP from the sealed secret → session cookie; the same step again → rejected; the next step accepted; a code outside the window rejected.
- Recovery code succeeds once, fails the second time; TOTP remains usable afterward.
- Five wrong TOTP codes lock the IP; a correct code while locked is still refused; expiry restores.
- Enrollment: wrong password → no row; correct password → unconfirmed row, secret returned once, stored value is not the base32 plaintext; confirmation marks it; 8 recovery codes are returned once.
- Disable and regeneration require password + current code; on success the rows change, the epoch bumps, and the current client receives a fresh cookie.
- No response or logger call contains the base32 secret, a recovery code, or a password.

E2E: enroll through the UI, logout, two-step login with a code computed in the test, one recovery-code login, then disable and single-step login.

**Mutation:** drop `afterCounter`/the CAS step call; the replay case must fail. Accept a token regardless of audience; the challenge-rejection case must fail. Restore.

#### VC-3.4 — Password-manager autocomplete and labels (Class C — DOM)

File: `src/tests/unit/components/loginAutocomplete.test.tsx`.

- Admin password has `name`, `autocomplete="current-password"`, and an associated label; a `username` field with `autocomplete="username"` exists and is visually hidden but not `display:none`.
- Rider phone has `autocomplete="username"` and `inputmode="tel"`; password has `autocomplete="current-password"`; both have associated labels.
- TOTP input has `autocomplete="one-time-code"`; recovery input has `autocomplete="off"`.
- Existing placeholders and button labels are unchanged (assert them, so E2E selectors keep working).

### 2.7 Phase exit gate and rollback

- All four VCs green; VC-3.1/3.2/3.3 mutation evidence recorded.
- `npm run lint && npm run verify:static && npm run build`; TOTP E2E passes twice consecutively.
- Owner approval recorded before the first auth commit (see §2.4).
- Rollback: disable 2FA by deleting the `owner_totp` row (ops escape hatch) and revert the app code. The new tables/RPCs are additive; do not drop them without owner confirmation. Reverting the password policy restores the old minimum immediately; existing passwords are unaffected.

---

## Phase 3 — Item 2: WhatsApp confirmation and cross-device tracking

### 3.1 Problem and outcome

**Current behavior (verified):** orders store no WhatsApp consent; there is no confirmation message. `getOrderTrackingData` (`src/app/actions/trackActions.ts:401`) authorizes only when `session.orderIds` contains the order, so a tracking link opened on another device fails. Order creation goes through `create_order_with_items`; online paid transitions happen in `verifyPaymentSignature` and `refundRecovery` can set paid outside checkout. There is no outbox, so any future inline send would couple order success to Meta availability.

**Outcome:** an explicit, unchecked-by-default checkout opt-in is stored; an exception-safe DB trigger enqueues exactly one confirmation per order when it becomes eligible (COD confirmed or online paid+confirmed); a cron/after-response worker sends the approved template with an order summary and a 30-day read-only tracking link, retries transient failures, and never blocks or fails the order. The link works in a fresh browser with no customer session, and exposes only read-only tracking.

**Non-goals:** inbound WhatsApp replies/webhooks, marketing messages, delivery-code delivery via WhatsApp, SMS fallback, per-message analytics beyond the outbox row.

### 3.2 Data model

New migration: `supabase/migrations/20261127000003_whatsapp_outbox.sql`.

**`orders` additions:**

| Column | Type | Notes |
|--------|------|-------|
| `whatsapp_opt_in` | `BOOLEAN NOT NULL DEFAULT false` | Only an explicit `true` from checkout is accepted server-side. |
| `whatsapp_opt_in_at` | `TIMESTAMPTZ` | Server time when consent was recorded; null otherwise. |

**`whatsapp_outbox`:**

| Column | Type | Notes |
|--------|------|-------|
| `id` | `UUID PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `order_id` | `UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE` | |
| `event_type` | `TEXT NOT NULL DEFAULT 'order_confirmation'` | Unique with `order_id`. |
| `status` | `TEXT NOT NULL DEFAULT 'pending'` | `pending`, `sending`, `sent`, `failed`, `skipped`. |
| `attempts` | `INTEGER NOT NULL DEFAULT 0` | Incremented at claim; max 5. |
| `next_attempt_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | Backoff schedule. |
| `last_error` | `TEXT` | Provider status/error code only; no PII. |
| `provider_message_id` | `TEXT` | WhatsApp `wamid`. |
| `created_at` / `updated_at` / `sent_at` | `TIMESTAMPTZ` | |

Unique `(order_id, event_type)`; partial index on `(next_attempt_at)` where `status = 'pending'`. RLS on, no policies; revoke `anon`/`authenticated`; service role only.

**`enqueue_whatsapp_confirmation(p_order_id UUID, p_event_type TEXT DEFAULT 'order_confirmation')`** — `SECURITY DEFINER`, pinned `search_path`. All eligibility checks live here; `INSERT ... ON CONFLICT (order_id, event_type) DO NOTHING`. It returns `VOID` and catches every exception, emitting at most a `RAISE WARNING` with the order id (no phone/name/address), so an enqueue failure can never fail an order insert.

Eligibility: `whatsapp_opt_in = true`; `created_at > now() - interval '24 hours'`; `order_status IN ('confirmed','preparing','out_for_delivery')`; and either `payment_method = 'cod'` or `payment_status = 'paid'`. Cancelled/delivered orders are excluded at enqueue and re-checked at send.

**Triggers:** one `AFTER INSERT OR UPDATE OF order_status, payment_status ON orders` trigger calls the enqueue function. The trigger fires on checkout insert, on the COD confirm transition, and on the online paid transition. It must not fire a second row on repeated updates (unique constraint).

**`claim_whatsapp_outbox(p_limit INTEGER DEFAULT 5)`** — `SECURITY DEFINER`, service role only. Atomically selects claimable rows (`pending` and due, plus `sending` older than 10 minutes to recover stuck rows) with `FOR UPDATE SKIP LOCKED`, sets `status='sending'`, increments `attempts`, updates `updated_at`, returns the claimed rows.

**`finish_whatsapp_outbox(p_id UUID, p_status TEXT, p_error TEXT DEFAULT NULL, p_provider_message_id TEXT DEFAULT NULL, p_next_attempt_at TIMESTAMPTZ DEFAULT NULL)`** — updates only a row currently in `sending`; sets `sent_at` when `sent`.

**`create_order_with_items` replacement:** start from the Phase 1 version and add `whatsapp_opt_in` and `whatsapp_opt_in_at` (set to `now()` only when true). Do not retype the function; copy the latest file and re-run its pricing/snapshot/idempotency tests.

### 3.3 Design decisions

**Consent:** `CheckoutForm` adds an unchecked checkbox whose label names the phone number and says a WhatsApp confirmation + tracking link will be sent; it is not required. The client sends a boolean; the server accepts only `=== true` (strings/truthy values become false) and records `whatsapp_opt_in_at` server-side. No consent → no enqueue.

**Tracking token:** extend `src/lib/jwtSecrets.ts` with a fourth role `tracking` (`ROLE_AUDIENCE.tracking = 'go4bite:tracking'`, `ROLE_SECRET_ENV.tracking = 'JWT_TRACKING_SECRET'`). New `src/lib/trackingToken.ts`: `signTrackingToken(orderId)` issues a 30-day JWT with `{ role: 'tracking', order_id, scope: 'track' }`; `verifyTrackingToken(token)` returns the order id only when role, scope, audience, and expiry are valid. It is read-only by construction: no mutating action accepts it.

**Tracking URL:** `buildTrackingUrl(orderId)` uses `NEXT_PUBLIC_RESTO_APP_URL` (absolute), falling back to the first `https://` origin in `NEXT_PUBLIC_ALLOWED_ORIGINS`; the worker treats absence as "not configured" and skips without claiming. The URL is `/t/{jwt}`. A GET route `src/app/t/[token]/route.ts` verifies and 307-redirects to `/track/order/{id}?t={token}` with `Cache-Control: no-store`; invalid → 410 plain text. It never logs the token.

**Tracker authorization:** `getOrderTrackingData(orderId, trackingToken?)` authorizes session **or** a valid token bound to that order, and returns `viewer: 'session' | 'link'`. No DB query happens before authorization; a token for another order is rejected before any read. Link viewers receive `deliveryCode` (Phase 1) because the link is the customer's read-only capability, but see no cancel/help/rating controls and set no cookie. All other tracking/order actions remain session-only.

**Cross-device affordance:** `SuccessContent` adds a "Copy tracking link" button backed by a session-only `getTrackingLink(orderId)` action. This is a small deliberate addition: it gives the customer a working link even if WhatsApp fails, and it lets the E2E prove cross-device access without a test-only endpoint.

**Worker:** `src/lib/whatsappOutbox.ts` runs `runWhatsAppOutbox(limit)`. If `WHATSAPP_ENABLED` is not `true` or phone id/token/template are missing → return `{ skipped: 'not_configured' }` without claiming. Otherwise claim, re-read the order, and skip (not send) when opt-in was withdrawn, the order is cancelled/delivered, it is older than 24 hours, or the phone is invalid. Build the token/params at send time (retries may mint a fresh token; no stored payload needed), send, then finish. A row with `attempts > 5` finishes `failed`.

**Message contract:** 5 positional body parameters — first name (fallback `there`), order reference (`friendly_id`, else last 6 of the UUID uppercase), item summary (`name x qty`, comma-joined, 200-char cap, fallback `your order`), total via the shared `formatINR`, and the tracking URL. The body contains no delivery code, address, full phone, or payment details. Recommended template (operator creates it in WhatsApp Manager; param order is a contract): `Hi {{1}}, your order {{2}} is confirmed. Items: {{3}}. Total: {{4}}. Track live here: {{5}}. Thank you!` Ending with static text avoids the common variable-at-end rejection; confirm the current rule in the template editor during approval.

**Phone normalization:** strip spaces/dashes/parens; accept `+E.164`; otherwise strip leading zeros and prepend `NEXT_PUBLIC_RESTO_COUNTRY_CODE`. Invalid → `skipped` (never retried). The full number is never logged.

**Retry classification:** 429, 5xx, timeout, and network → `pending` with backoff 1, 5, 15, 30, 60 minutes; other 4xx → `failed`; 401/403 → `failed` plus an error heartbeat; 2xx with a `wamid` → `sent`; 2xx without an id → retry, then fail at the cap. Timeout 8 s per request.

**Scheduling:** an `after()` kick runs one worker tick after `createOrder` (COD) and after `verifyPaymentSignature` (online) — never awaited in the response path; failures are logged and left to the cron. `vercel.json` adds `/api/cron/whatsapp-outbox` at a Hobby-safe daily time (`0 4 * * *`). Document that Pro should use `*/2 * * * *`; on Hobby, the daily cron is the safety net, not the primary delivery path. The route uses `checkCronAuth`, `recordCronHeartbeat('whatsapp-outbox', ...)`, and a JSON summary. Extend `scripts/verify-scheduler.mjs` with the new path and heartbeat.

### 3.4 Tasks

#### T3.1 — Outbox migration and integration proof

**Files:** Create `supabase/migrations/20261127000003_whatsapp_outbox.sql`; test `src/tests/integration/whatsapp/outbox.test.ts`.

- [ ] Add the columns, table, enqueue function, trigger, claim/finish RPCs. Copy the Phase 1 `create_order_with_items` and add only the consent columns.
- [ ] Integration: consenting COD confirmed order → one row; repeated status updates → still one; non-consenting/cancelled → none; online unpaid → none; paid+confirmed → one; invalid order id passed to the enqueue function → no exception; a forced enqueue failure does not roll back the order insert; claim is atomic under two concurrent claims.
- [ ] Apply to the test DB; Tier 1; commit.

#### T3.2 — Consent at checkout

**Files:** Modify `src/app/actions/orderActions.ts` (`OrderInput`, `p_order`), `src/components/CheckoutForm.tsx`; test `src/tests/unit/actions/orderActions.consent.test.ts` and add a DOM case to `src/components/CheckoutForm.test.tsx` if it exists (otherwise `src/tests/unit/components/checkoutConsent.test.tsx`).

- [ ] Add the unchecked checkbox and label; include the phone number in the label text; preserve the existing submit flow, placeholders, and button labels.
- [ ] Server: accept only `=== true`; set `whatsapp_opt_in_at` server-side; false/absent/string → false, no timestamp.
- [ ] Unit: checked → `p_order.whatsapp_opt_in: true`; untouched → false; `"true"` string → false; no extra RPC.
- [ ] Tier 1; commit.

#### T3.3 — WhatsApp library, worker, cron, and kick

**Files:** Create `src/lib/money.ts`, `src/lib/whatsapp.ts`, `src/lib/whatsappOutbox.ts`, `src/app/api/cron/whatsapp-outbox/route.ts`; modify `src/components/OrderTracker.tsx` (use shared `formatINR`), `src/app/actions/orderActions.ts` (after-response kick), `vercel.json`, `scripts/verify-scheduler.mjs`; tests `src/tests/unit/lib/whatsapp.test.ts`, `src/tests/unit/lib/whatsappOutbox.test.ts`, `src/tests/unit/api/whatsappOutboxRoute.test.ts`.

- [ ] Extract `formatINR` to `src/lib/money.ts` with a unit test that matches the current tracker output (`₹`, 2dp, strip `.00`); update the tracker import.
- [ ] Add phone normalization, param building, and the API client with the exact URL/headers/body/timeout. Reuse/grep for any existing `graph.facebook.com` call first; none is expected.
- [ ] Worker: config check, claim, eligibility re-check, send, finish, heartbeat counts; backoff and cap in §3.3.
- [ ] Cron route following `reconcile-webhook-events/route.ts`; `after()` kick with limit 1 from `createOrder` and `verifyPaymentSignature`; swallow and log kick errors.
- [ ] Add the daily `vercel.json` entry; extend `verify-scheduler.mjs`.
- [ ] Unit VCs VC-2.2; Tier 1; `npm run verify:scheduler`; commit.

#### T3.4 — Tracking token, route, and link viewer

**Files:** Modify `src/lib/jwtSecrets.ts`, `src/app/actions/trackActions.ts`, `src/app/track/order/[id]/page.tsx`, `src/components/OrderTracker.tsx`, `src/app/checkout/success/SuccessContent.tsx`; create `src/lib/trackingToken.ts`, `src/app/t/[token]/route.ts`; tests `src/tests/unit/lib/trackingToken.test.ts`, `src/tests/unit/actions/trackToken.test.ts`, `src/tests/unit/app/trackRoute.test.ts`.

- [ ] Add the `tracking` role and its secret override; confirm the type map forces both entries.
- [ ] `getOrderTrackingData(orderId, trackingToken?)`: authorize session or token-for-this-order before any DB read; return `viewer`; no cookie; keep the existing rate limit; link viewers keep the delivery-code reveal.
- [ ] Track page reads `?t=` in a mount effect (no Suspense boundary), passes it to both initial and poll fetches; hides cancel/help/rating when `viewer === 'link'`. Verify no other session-gated call is needed for the link view; if one is, add the data to the tracking response instead of loosening that action.
- [ ] `/t/[token]` route: 307/410, no-store, no token logging.
- [ ] `getTrackingLink(orderId)` session-only + copy button on the success page; verify E2E can read the copied URL.
- [ ] Unit VCs VC-2.3 (unit half); Tier 1; commit.

#### T3.5 — Cross-device E2E and operations doc

**Files:** Create `src/tests/e2e/tracking-link.spec.ts`, `docs/WHATSAPP-SETUP.md`; update the deployment checklist.

- [ ] Place a COD order with opt-in through the UI; copy the tracking link from the success page.
- [ ] Open it in a **new browser context with no cookies**; assert the tracker loads, shows status, and shows no cancel/help/rating controls.
- [ ] Assert the token is not in any cookie; assert an invalid token shows the 410 page.
- [ ] Cleanup orders/outbox rows in `afterAll`.
- [ ] Doc: Meta app/system-user token, template creation with the exact body and samples, webhook not required, env values, daily-vs-Pro cron, how to test with a real phone, and the fact that Phase 3 ships dark until the template is approved.
- [ ] Run E2E with `--workers=1`; commit.

### 3.5 Verification criteria (3 VCs — grouped by risk)

#### VC-2.1 — Consent and durable outbox (Class A — unit + integration)

Files: `src/tests/unit/actions/orderActions.consent.test.ts`, `src/tests/integration/whatsapp/outbox.test.ts`.

- Checked → `whatsapp_opt_in: true` reaches the RPC; untouched → false; string/null → false. No consent → no outbox row.
- Integration: one row for a consenting COD confirmed order, even after repeated status updates; one row for an online paid+confirmed order; none for online unpaid, cancelled, or non-consenting orders.
- Direct enqueue with a random UUID, with `NULL`, and with a non-consenting order returns without raising and inserts nothing; the order insert still commits when enqueue raises internally (simulate by passing an event type that violates a constraint inside the function, or by temporarily revoking insert — document the method).
- Claim returns each row to exactly one caller; `finish` only affects `sending`.

**Mock doctrine:** unit DB mocks return success for every enqueue; the integration test uses the real trigger and constraint. A pass caused by a missing order row is invalid.

**Mutation:** remove the `whatsapp_opt_in` guard from the enqueue function; the non-consenting case must fail. Remove `ON CONFLICT DO NOTHING`; the repeated-update case must fail. Restore.

#### VC-2.2 — Worker message, retries, eligibility, and privacy (Class A — unit + route)

Files: `src/tests/unit/lib/whatsappOutbox.test.ts`, `src/tests/unit/lib/whatsapp.test.ts`, `src/tests/unit/api/whatsappOutboxRoute.test.ts`.

- Exact request: URL `{base}/{version}/{phoneId}/messages`, Bearer token, JSON body with `messaging_product: 'whatsapp'`, normalized E.164 `to`, `type: 'template'`, template name/lang, 5 body parameters in the documented order. Parameter 5 is absolute; verifying it yields the order id.
- Message text contains no delivery code, address, full phone, or payment details, even when the permissive order mock includes them; logger calls contain none of them.
- Retry: 429/500/timeout/network → `pending` with the backoff; 400 → `failed`; 401 → `failed` + error heartbeat; 2xx with `wamid` → `sent`; 2xx without id → retry; attempts over 5 → `failed`; a second tick does not resend a `sent` row.
- Skip: withdrawn opt-in, cancelled/delivered, older than 24 h, invalid phone → `skipped`, no fetch.
- Config absent → no claim, no fetch, route returns `skipped: 'not_configured'`, heartbeat `skipped`.
- Route: missing/wrong `CRON_SECRET` refused; correct → 200 summary; `npm run verify:scheduler` includes the path.

**Mock doctrine:** HIBP/WhatsApp mocks always return 200 unless the case is about a specific failure; the eligibility cases still assert `fetch` was not called.

**Mutation:** remove the opt-out/cancelled re-check; the skip case must fail. Treat 400 as retryable; the terminal case must fail. Restore.

#### VC-2.3 — Tracking token isolation and cross-device access (Class A/B — unit + E2E)

Files: `src/tests/unit/lib/trackingToken.test.ts`, `src/tests/unit/actions/trackToken.test.ts`, `src/tests/unit/app/trackRoute.test.ts`, `src/tests/e2e/tracking-link.spec.ts`.

- Valid token for order X → `getOrderTrackingData(X, token)` succeeds with `viewer: 'link'`, returns the delivery code only under the Phase 1 conditions, sets no cookie, and queries the DB only after verification.
- Token for X + order Y (permissive DB returns Y) → refusal and no orders query for Y.
- Tampered, expired (fake timers at 30 days + 1 s), wrong-audience, and customer-session tokens used as tracking tokens → refusal.
- `getOrderById`, `getCancelPreview`, `cancelOrder`, help, and rating remain session-only; calling them with no session and a permissive DB performs no writes.
- Route: valid → 307 to `/track/order/{id}?t=...` with no-store; invalid → 410; no token in logs.
- `getTrackingLink` is session-only; a link viewer cannot mint links.
- E2E: new cookie-less context loads the link and sees no cancel/help/rating controls.

**Mutation:** remove the `order_id` binding in token verification; the X-token/Y-order case must fail. Remove the audience check; the customer-token case must fail. Restore.

### 3.6 Phase exit gate and rollback

- VC-2.1/2.2/2.3 green with mutation evidence; E2E passes twice.
- `npm run lint && npm run verify:static && npm run test && npm run build` (tier 3) before merge.
- Phase 3 ships with `WHATSAPP_ENABLED=false`; enabling is an ops step after template approval.
- Rollback: set `WHATSAPP_ENABLED=false` (worker stops claiming, orders unaffected) and revert app code. The outbox table and consent columns are inert if left in place; do not drop them without owner confirmation. Tracking tokens can be invalidated by rotating `JWT_TRACKING_SECRET`.

---

## 4. Deliberate non-complexity (what this plan leaves out)

The goal is the smallest design that closes each hole, not a platform:

- No queue service, worker framework, or new runtime. The outbox is one table plus two RPCs; the worker is one function and one route.
- No payload/token storage in the outbox. Retries may mint a fresh tracking token; the token is stateless.
- No QR image service. The TOTP secret and `otpauth://` URI are shown as text for manual entry, so the secret never goes to a third party.
- No Google/WebAuthn/SMS 2FA, no per-rider 2FA, no password composition rules.
- No per-task VCs. There are 11 VCs for three features, grouped by risk; several tasks share one VC.
- No test-only endpoints. The success-page tracking link is a real customer affordance and doubles as the E2E seam.
- No new billable API. HIBP and WhatsApp are required by the item; HIBP is free, and the existing WhatsApp click-to-chat env is unrelated (grep before adding the Cloud API call).
- No dropped columns or destructive migration. Functions are replaced in place or added as overloads; the 3-arg `deliver_order` stays gated for compatibility.

## 5. Environment additions

| Phase | Variable | Required | Default / fallback | Notes |
|-------|----------|----------|--------------------|-------|
| 1 | `DELIVERY_CODE_SECRET` | No | `PICKUP_OTP_SECRET`, then `JWT_SECRET` | Missing all three → order creation fails closed. Rotation invalidates unverified codes only. |
| 2 | `AUTH_THROTTLE_SECRET` | No | `JWT_SECRET` | HMAC key for hashed phone throttle keys. |
| 2 | `TOTP_ENCRYPTION_SECRET` | No | `PICKUP_OTP_SECRET`, then `JWT_SECRET` | Seals the TOTP secret. Missing → enrollment fails closed. |
| 2 | `PASSWORD_BREACH_CHECK` | No | `on` | `off` only for E2E/local; document it. |
| 3 | `WHATSAPP_ENABLED` | No | `false` | Ship dark; enabling is an ops step. |
| 3 | `WHATSAPP_PHONE_NUMBER_ID` | When enabled | — | Meta Cloud API phone number id. |
| 3 | `WHATSAPP_ACCESS_TOKEN` | When enabled | — | System-user token; never log. |
| 3 | `WHATSAPP_TEMPLATE_NAME` | When enabled | — | Approved utility template. |
| 3 | `WHATSAPP_TEMPLATE_LANG` | When enabled | — | e.g. `en`; must match the approved template. |
| 3 | `WHATSAPP_GRAPH_VERSION` | No | `v23.0` | Verify against the Meta app dashboard before enabling. |
| 3 | `WHATSAPP_API_BASE_URL` | No | `https://graph.facebook.com` | Test seam; do not point production elsewhere. |
| 3 | `NEXT_PUBLIC_RESTO_APP_URL` | When enabled | first `https://` origin in `NEXT_PUBLIC_ALLOWED_ORIGINS` | Absolute base for `/t/{token}`; absence → worker skips. |
| 3 | `NEXT_PUBLIC_RESTO_COUNTRY_CODE` | When enabled | — | Used to normalize local phone numbers to E.164. |
| 3 | `JWT_TRACKING_SECRET` | No | HKDF-derived from `JWT_SECRET` | Rotating invalidates all tracking links. |

No secret is `NEXT_PUBLIC_*`. Add every key to `.env.example` with empty values and a comment; `verify:static`/env-audit tests enforce that referenced keys exist.

## 6. New files (index)

| Phase | File | Responsibility |
|-------|------|----------------|
| 1 | `supabase/migrations/20261127000001_delivery_handover_proof.sql` | Columns, privileges, `verify_delivery_code`, `deliver_order` overloads, creation RPC |
| 1 | `src/lib/sealedSecret.ts` | Shared AES-GCM seal/unseal, purpose-bound keys |
| 1 | `src/lib/deliveryCode.ts` | Code generation, HMAC, sealed copy |
| 1 | `docs/DELIVERY-CODE.md` | Operator/customer/rider behavior |
| 2 | `supabase/migrations/20261127000002_auth_hardening.sql` | Throttle table/RPCs, TOTP tables, step CAS |
| 2 | `src/lib/authThrottle.ts` | Durable throttle wrapper (fail closed) |
| 2 | `src/lib/passwordPolicy.ts` | Length-first local policy |
| 2 | `src/lib/breachedPassword.ts` | HIBP k-anonymity client |
| 2 | `src/lib/totp.ts`, `src/lib/totpChallenge.ts` | TOTP + second-factor challenge |
| 2 | `src/app/actions/totpActions.ts` | Enroll/confirm/disable/regenerate/verify |
| 2 | `src/components/admin/TotpSettings.tsx` | Settings UI |
| 2 | `docs/ADMIN-2FA.md` | Recovery and escape hatch |
| 3 | `supabase/migrations/20261127000003_whatsapp_outbox.sql` | Consent, outbox, trigger, claim/finish, creation RPC |
| 3 | `src/lib/money.ts` | Shared `formatINR` |
| 3 | `src/lib/whatsapp.ts` | Phone, params, API client |
| 3 | `src/lib/whatsappOutbox.ts` | Worker tick |
| 3 | `src/app/api/cron/whatsapp-outbox/route.ts` | Authenticated cron entry |
| 3 | `src/lib/trackingToken.ts` | Sign/verify read-only tracking JWT |
| 3 | `src/app/t/[token]/route.ts` | Verify + redirect |
| 3 | `docs/WHATSAPP-SETUP.md` | Meta app, template, env, scheduling |

## 7. Open decisions (owner input needed before the relevant phase)

1. **Auth approval (blocks Phase 2 T2.1):** AGENTS requires explicit approval for auth changes. Approve §2.3 as written, or name the changes you want.
2. **Vercel plan (blocks Phase 3 production enablement):** the default is a Hobby-safe daily cron plus the after-response kick. If confirmations must retry faster, use Pro with `*/2 * * * *` or an external scheduler.
3. **Meta template (blocks real sends, not the code):** create the utility template with the 5-parameter body in §3.3 and a permanent system-user token. The code ships dark until this exists.
4. **Copy tracking link (recommended):** adds a small success-page button; remove it only if the UI must not change, accepting that cross-device proof then needs a test-only seam.
5. **Password rollout:** existing passwords shorter than 12 characters keep working at login; only new password sets are blocked. Confirm this is acceptable (it is the standard rollout).
6. **Owner override identity:** the atomic override will stamp `delivery_override_by = 'owner'` because the admin session has no user id. Confirm that string is acceptable for audit.

## 8. Manual acceptance (cannot be fully automated)

- **WhatsApp:** with a real test number and approved template, place a COD order with opt-in; receive the message; open the link on a second device with no cookies; confirm status and no mutation controls. Repeat with the template param order unchanged.
- **TOTP:** enroll a real authenticator, log out/in, use one recovery code, then disable. Deliberately lose the authenticator in a test environment and confirm the documented DB escape hatch works.
- **Delivery code:** place an order, become the rider at the pin, enter the code from the customer tracker; confirm the customer sees it only after `out_for_delivery`.

## 9. Execution handoff

This document was produced under the owner's "only plan, no code" instruction; no repository file was modified beyond this plan (and the evidence log is created only when execution starts).

When execution is approved, use one phase per session/goal:

1. **`/goal` mode (matches §0.9):** paste that phase's block as the goal, then execute T*.1 → T*.n inline in this session. Keep each turn shippable and surface every required command's output in the transcript; the evaluator reads only the conversation.
2. **Subagent-driven (only without `/goal`):** one fresh subagent per task or task batch, with the phase VC as the review gate. A subagent's tool output is not in the parent transcript, so if `/goal` is active the parent must relay each command and result itself — otherwise the evaluator sees nothing to judge.
3. **Inline without `/goal`:** execute the tasks, batching those that share files, and run the phase gate once at the end.

In every case: the VC list is the contract; the task list is a checklist. If a task does not help a VC pass or reduce risk, skip it rather than manufacture work. A phase whose required external resource (test DB, dev server, owner approval) is unavailable is reported as blocked — never claimed as met.

