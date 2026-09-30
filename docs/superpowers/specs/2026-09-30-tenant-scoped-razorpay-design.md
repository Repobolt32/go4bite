# Design: Tenant-Scoped Razorpay Payments (Model A)

Date: 2026-09-30
Status: ready for review — includes verification criteria (§9) + cross-session handoff (§10)
Preceded by: `docs/RAZORPAY-RESEARCH.md` (Razorpay docs research + references)

## 1. Goal & Constraints

Make every payment operation explicitly tenant-scoped so the system supports templatization today and multi-tenant (v2) tomorrow, without any "default single restaurant" assumptions baked into the payment layer.

Binding constraints:

- **Model A money flow**: customer pays → restaurant's own Razorpay account → restaurant's bank. We never hold funds; no PA license needed (see research §6).
- **No default tenant**: credentials are never a module-scope global; every Razorpay call names *whose* money it is.
- **Template rules (AGENTS.md)**: no restaurant-specific values in code/migrations; env supplies *the* tenant's config; multi-tenant doors stay open.
- **Current deployment model**: clone-per-restaurant = one tenant per deploy. Env (`NEXT_PUBLIC_RESTO_ID`) declares that tenant; code never hardcodes it.
- **v2 later**: one DB, many restaurants, per-tenant keys in DB — achieved by swapping one resolver file, no other changes.
- The existing flow's safety properties are preserved: provider-truth capture checks (`src/lib/paymentVerify.ts`), idempotent order claim (BUG-032/038), webhook raw-body verification, amount-mismatch → `requires_refund`.

## 2. Current State (findings from exploration)

| Area | Finding |
|------|---------|
| `src/lib/razorpay.ts` | Module-scope singleton from `RAZORPAY_KEY_ID/SECRET`; throws at import if keys absent (callers lazy-import to work around this). **The core "default resto" smell.** |
| `orders` table | **No `restaurant_id` column.** Orders are implicitly single-tenant. |
| `create_order_with_items` RPC | Explicit column INSERT list — a new column requires an RPC update. |
| Tenant identity | `restaurants.restaurant_id` (TEXT, unique, = `NEXT_PUBLIC_RESTO_ID` env) ↔ `restaurants.id` (UUID FK used by other tables). clone-config.sql step 3 creates the local row. |
| Payment call sites | 12 imports of `@/lib/razorpay`: `orderActions` (×4), `ownerActions` (loadRazorpay), webhook route (×1 + static verify), `cron/reconcile-payments` (loadRazorpay), `cron/recover-refunds` (env gate only). |
| Client key | `CheckoutForm.tsx` reads `NEXT_PUBLIC_RAZORPAY_KEY_ID` directly for the Checkout `key` option. |
| Test coupling | 6 test files `vi.mock('@/lib/razorpay')`; `razorpay.test.ts` asserts module-scope throw. |
| Safety already present | Raw-body webhook verify, provider capture verification, DB-stored order_id lookup before signature check, idempotency + race guards, refund claim/rollback. Research doc confirms these are at/above official-doc baseline. |

## 3. Approach (approved direction: env-backed behind tenant-scoped interface)

**Option 1 from discussion**: keep env as the credential source for template deploys, but behind an interface where tenantId is a required, validated input. v2 replaces the resolver internals with a DB lookup.

Rejected alternatives:

- DB-backed keys now (option 2): premature — one tenant per deploy; adds secret storage/RLS/onboarding surface with zero current benefit.
- Keep singleton (status quo): violates the explicit no-default constraint and guarantees v2 rework.

## 4. Components

### 4.1 `src/lib/razorpayCredentials.ts` (new — pure logic, no SDK import)

```ts
export interface RazorpayCredentials {
  keyId: string;
  keySecret: string;
  webhookSecret: string;   // deployment-level today; per-tenant in v2
}

/** Throws if tenant unresolvable or creds missing. Never returns a default. */
export async function resolveRazorpayCredentials(tenantId: string | null): Promise<RazorpayCredentials>

/** Deployment tenant UUID: NEXT_PUBLIC_RESTO_ID → restaurants.id (cached, TTL like license.ts). */
export async function getDeploymentTenantId(): Promise<string | null>
```

Template impl rules:

1. `tenantId` null/empty → throw `PaymentTenantError('Payment tenant not configured...')` with actionable message (set `NEXT_PUBLIC_RESTO_ID` / run `docs/clone-config.sql` step 3).
2. Guard: `tenantId` must equal `getDeploymentTenantId()` — mismatch throws (loud, never silently uses another tenant's keys).
3. `RAZORPAY_KEY_ID`/`KEY_SECRET` missing → throw (same failure mode as today, moved from module-scope to call-time).
4. Reads env only — no DB writes, no hardcoded restaurant strings (template-DRIFT safe).
5. v2: replace this file's internals with `SELECT razorpay_* FROM restaurants WHERE id = $1`. Interface unchanged.

### 4.2 `src/lib/razorpay.ts` (rewritten — client factory)

```ts
export async function getRazorpayClient(tenantId: string | null): Promise<Razorpay>
// resolves credentials → new Razorpay({key_id, key_secret}) → cached per tenantId (Map)
```

- Singleton `razorpay` export **removed**. No module-scope throw → no lazy-import dance needed anymore (call sites can simplify, but lazy imports may stay where they exist to minimize diff).
- SDK instance is cheap; cache keyed by tenantId so webhooks/crons don't churn.

### 4.3 Schema migration (restaurant-neutral)

```sql
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS restaurant_id UUID REFERENCES public.restaurants(id);
CREATE INDEX IF NOT EXISTS idx_orders_restaurant_id ON public.orders(restaurant_id);
-- Backfill only when unambiguous (neutral: no IDs baked in)
UPDATE public.orders o SET restaurant_id = r.id
FROM (SELECT id FROM public.restaurants) r
WHERE o.restaurant_id IS NULL
  AND (SELECT count(*) FROM public.restaurants) = 1;
```

- RPC `create_order_with_items` updated: add `restaurant_id` to the explicit column list, read `p_order->>'restaurant_id'::uuid`.
- `clone-config.sql` gains a per-clone backfill statement (for DBs where the count≠1 guard skipped).

### 4.4 Call-site threading

| Site | Change |
|------|--------|
| `createOrder` | Resolve deployment tenant (cached); stamp `restaurant_id` in `orderData`. If `NEXT_PUBLIC_RESTO_ID` set but no matching restaurants row → **fail order creation** with actionable error (see §7 behavior change). If env unset → stamp `null`. |
| `generateRazorpayOrder` | Order select adds `restaurant_id`; `getRazorpayClient(order.restaurant_id)`; response adds `keyId` (tenant's public key for Checkout). |
| `verifyPaymentSignature` | Order lookup adds `restaurant_id`; validate signature with `resolveRazorpayCredentials(tenant).keySecret` (no client needed). |
| `ownerActions` refunds (3 paths) | Order selects add `restaurant_id`; `loadRazorpay(tenantId)` → `getRazorpayClient(tenantId)`. |
| Webhook route | **Verification order unchanged** (verify FIRST, then act): resolve secret via `resolveRazorpayCredentials(await getDeploymentTenantId()).webhookSecret` → `validateWebhookSignature(rawBody, sig, secret)`. This works because verification needs no order context in template mode (one deployment secret). Provider-capture check then uses `getRazorpayClient(order.restaurant_id)` (order row fetched in handler). Documented v2 path: per-tenant secrets require parse-untrusted → find order → resolve tenant secret → verify → act (no side effects before verify). |
| `cron/reconcile-payments` | Order select adds `restaurant_id`; per-order client (cache makes this cheap). |
| `cron/recover-refunds` | Stays a deployment-level gate: check `RAZORPAY_KEY_ID` env presence only (it's a "is payments configured at all" gate, not a tenant op); the refund execution inside `runRefundRecovery` resolves per-order tenants as above. |
| `CheckoutForm.tsx` | `key: rzpData.keyId ?? process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID`. `ONLINE_PAY_ENABLED` gate stays env-based (deployment config, not tenant data). Test-mode detection unchanged (cosmetic). |

### 4.5 Data flow (after)

```
createOrder          → stamps orders.restaurant_id (from env→restaurants lookup)
generateRazorpayOrder→ order.restaurant_id → getRazorpayClient(tenant) → RP order + keyId
Checkout (browser)   → handler → verifyPaymentSignature
verifyPaymentSignature→ order.restaurant_id → resolveCreds(tenant) → HMAC check (DB-stored order id)
webhook              → raw body + env webhook secret verify → order lookup
                       → getRazorpayClient(order.restaurant_id) → provider capture check
refund/cron          → order.restaurant_id → getRazorpayClient(tenant)
```

Tenant never comes from request payloads — always from the DB order row (research §7).

## 5. Explicit Non-Goals (v2 follow-ups)

- DB-backed per-tenant keys + admin key UI
- Per-tenant webhook secrets end-to-end (design path documented in §4.4, not implemented)
- Model B commission split / Technology Partner
- `payments` table tenant column (derivable via `order_id` join)
- Changing Checkout modal UX or `prefill`

## 6. Testing Strategy

- **New** `razorpayCredentials.test.ts`: throws on null tenant, tenant≠deployment mismatch, missing env creds; `getDeploymentTenantId` caching; no default fallback ever returned.
- **Rewrite** `razorpay.test.ts`: factory returns cached instance per tenant; no module-scope throw.
- **Update** 6 files mocking `@/lib/razorpay` → mock `getRazorpayClient`.
- **Update** `orderActions.test.ts` / `ownerActions.test.ts`: createOrder stamps `restaurant_id` (mock `getDeploymentTenantId`); payment paths pass order tenant.
- **Webhook tests**: verification-first order preserved; provider check uses tenant client.
- **Integration drills** (license happy/sad path, locked-createorder): verify RESTO_ID→local restaurants row assumption holds or adjust seeds (usage-credit.live.test already touches local restaurants rows).
- **TEMPLATE-DRIFT gate**: run and keep green — no restaurant strings introduced.
- Verification: `npm run build && npm run test && npm run lint` all pass.

## 7. Behavior Changes (flagged for review)

1. **Online payment now requires a configured tenant**: `NEXT_PUBLIC_RESTO_ID` + matching local `restaurants` row. Today only Razorpay keys are needed. Rationale: without tenant identity the multi-tenant contract can't be honored; production clones must run clone-config anyway (coords already required for checkout). COD unaffected when env is set; when env is unset, orders stamp `tenant=null` and **online payment fails loudly** at `generateRazorpayOrder` (was: worked with keys alone). — *This is the one user-visible change; confirm acceptable.*
2. `createOrder` fails (actionable error) when `NEXT_PUBLIC_RESTO_ID` is set but no local restaurants row exists — turns silent misconfiguration into a loud, documented one.
3. Module-scope throw in `razorpay.ts` disappears — importing the module without keys no longer throws (behavior moves to first payment call).

## 8. Rollout / Risk

- Migration is additive (nullable column + index + RPC CREATE OR REPLACE) — safe, non-destructive, follows search_path pinning convention of prior RPC migrations.
- Backfill guarded to single-restaurant DBs → no wrong-tenant stamps.
- Failure mode if tenant resolution breaks: payments fail closed with actionable error (never charged-with-wrong-keys) — consistent with `paymentVerify.ts` fail-closed philosophy.
- Rollback: column stays nullable; old code ignores it.

## 9. Verification Criteria (Success Criteria)

Each criterion is binary, independently checkable, and must pass before the work is called done. Automated = runnable with no external secrets. Live = needs Razorpay test-mode keys (cloud instance `.env`).

### Structure & contract

| # | Criterion | How to verify |
|---|-----------|---------------|
| VC-1 | `src/lib/razorpayCredentials.ts` exists and exports `resolveRazorpayCredentials(tenantId)` and `getDeploymentTenantId()`; returns env creds **only after** tenant validation; never returns a default/fallback tenant. | File exists; unit tests (VC-6) pass. |
| VC-2 | `src/lib/razorpay.ts` exports `getRazorpayClient(tenantId)` only — **no module-scope `razorpay` singleton export, no module-scope throw**. Importing it without env keys must not throw. | `grep`/rg: no `export const razorpay` / top-level `new Razorpay(`; a unit test imports the module with keys unset and asserts no throw. |
| VC-3 | Every Razorpay SDK usage derives the client/creds from `getRazorpayClient(order.restaurant_id)` or `resolveRazorpayCredentials(tenantId)` — no call site reads `RAZORPAY_KEY_ID/SECRET` directly except inside `razorpayCredentials.ts`. | `rg "new Razorpay|RAZORPAY_KEY_SECRET" src/` → matches only in `razorpayCredentials.ts` (+ tests). |

### Schema

| # | Criterion | How to verify |
|---|-----------|---------------|
| VC-4a | Migration adds `orders.restaurant_id UUID REFERENCES restaurants(id)` (nullable), an index on it, and is restaurant-neutral (zero restaurant names/IDs/coords in the file). | Migration file inspection; `rg` for literals returns nothing. |
| VC-4b | RPC `create_order_with_items` includes `restaurant_id` in its INSERT column list, sourced from `p_order->>'restaurant_id'`. | Latest migration definition contains the column. |
| VC-4c | After migration applies to a DB with exactly 1 restaurant, pre-existing orders get backfilled to that restaurant; with 0 or ≥2 restaurants, no rows change. | Apply to local Supabase; run before/after counts. |
| VC-4d | `docs/clone-config.sql` contains a per-clone backfill statement for `orders.restaurant_id`. | File inspection. |

### Behavior

| # | Criterion | How to verify |
|---|-----------|---------------|
| VC-5 | `createOrder` stamps `orders.restaurant_id` = deployment tenant when `NEXT_PUBLIC_RESTO_ID` resolves; stamps `null` when env unset; returns an actionable error (not a crash) when env set but no matching restaurants row. | Unit tests in `orderActions.test.ts` covering all three branches. |
| VC-6 | Resolver unit tests: (a) null/empty tenant → throws; (b) tenant ≠ deployment tenant → throws; (c) missing `RAZORPAY_KEY_ID`/`KEY_SECRET` → throws; (d) happy path returns env values; (e) `getDeploymentTenantId` caches. Zero tests assert a default tenant is ever returned. | `npx vitest run src/tests/unit/lib/razorpayCredentials.test.ts`. |
| VC-7 | `generateRazorpayOrder` uses the order row's `restaurant_id` (never request input) and its response includes `keyId`. | Unit tests in `orderActions.test.ts`. |
| VC-8 | `verifyPaymentSignature` validates with the tenant resolved from the **DB-stored order row**; amount-mismatch still yields `requires_refund`; provider capture check unchanged. | Existing + updated `orderActions.test.ts` tests pass. |
| VC-9 | Webhook: signature verified with deployment secret **before** any state change (verification-first preserved); provider capture check uses `getRazorpayClient(order.restaurant_id)`; invalid signature → rejected with no DB writes. | Webhook route tests pass. |
| VC-10 | Refund paths in `ownerActions.ts` and `cron/recover-refunds`/`cron/reconcile-payments` thread tenant from order rows; `recover-refunds` keeps its deployment-level env gate. | `ownerActions.test.ts` + cron tests pass; code inspection. |
| VC-11 | `CheckoutForm.tsx` uses `key: rzpData.keyId ?? process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID`; `ONLINE_PAY_ENABLED` gate unchanged. | Code inspection + checkout component still renders. |
| VC-12 | All 6 files that `vi.mock('@/lib/razorpay')` updated to mock the new factory; no test references the removed singleton. | `rg "vi.mock\('@/lib/razorpay'\)"` + test run. |

### Full gates (all must be green)

| # | Criterion | Command |
|---|-----------|---------|
| VC-13 | Build passes | `npm run build` |
| VC-14 | Test suite passes (incl. new credential tests, updated mocks, license drills) | `npm run test` |
| VC-15 | Lint + type checking passes | `npm run lint` |
| VC-16 | Template-drift gates green — no restaurant-specific strings introduced | included in `npm run test` (TEMPLATE-DRIFT tests) |

### Live (cloud instance, optional but recommended; needs test-mode keys)

| # | Criterion | How to verify |
|---|-----------|---------------|
| VC-17 | End-to-end test-mode payment: order → Checkout opens with `keyId` from server → pay with test card → `verifyPaymentSignature` returns success → order payment_status = paid → webhook `payment.captured` idempotently confirms. | Manual/scripted run in cloud with `RAZORPAY_KEY_ID/SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RESTO_ID` + restaurants row present. |
| VC-18 | Negative: tampered signature rejected; order with `restaurant_id = null` cannot create a Razorpay order (fails loudly with actionable message). | Manual or unit-level. |

**Done = VC-1…VC-16 all green. VC-17/18 required before production deploy.**

## 10. Handoff (separate session — context-saving)

This spec is the single source of truth; the implementation plan is written in a **different session**.

Instructions for the next session:

1. Read this file in full: `docs/superpowers/specs/2026-09-30-tenant-scoped-razorpay-design.md`.
2. Background (only if needed): `docs/RAZORPAY-RESEARCH.md`.
3. Invoke the `writing-plans` skill and produce the implementation plan from §4 (components) + §6 (testing) + §9 (VCs as acceptance criteria per task).
4. Do **not** re-research Razorpay — research is complete and cited in `docs/RAZORPAY-RESEARCH.md`.
5. Pending user confirmation at time of writing: §7 item 1 (online payment requires configured tenant). Treat as approved only after user confirms; otherwise pause.
6. Plan tasks must each map to VCs so the goal session can verify mechanically (VC-13…16 run per task-batch, VC-17/18 at the end).
