# Rider-Entered Pickup OTP — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the current dual-display visual pickup code with a real challenge-response handshake: the restaurant screen shows a stable 6-digit code, the rider's app only accepts it, and the server verifies it and atomically dispatches the order.

**Architecture:** Keep the existing `order_pickup_codes` table and `mintPickupCode` flow. Add `attempts` + `locked_until` to the table, two service-role-only RPCs (`record_pickup_code_failure`, `verify_pickup_code`), and one new server action (`verifyRiderPickupCode`). Remove the rider-side code reader. The owner keeps a manual-dispatch fallback, audited with `manual_dispatch = true`. The return-handback OTP (`order_return_otps`) is untouched.

**Tech Stack:** Next.js App Router + React Server Actions, TypeScript strict, Supabase Postgres + RPC, Vitest unit tests, Playwright E2E.

**Supersedes:** `docs/plans/2026-10-31-stable-pickup-code-PLAN.md` (the visual handshake). That plan explicitly accepted "the code proves nothing about which rider came"; this plan closes that gap.

**Workflow source (verified 2026-11-06):**
- Petpooja Token Management: Zomato/Swiggy OTP is shown to the restaurant and the delivery executive enters it in the aggregator app — <https://www.petpooja.com/poss/online-order-token-management>
- Petpooja rider check-in guide: "supports Swiggy and Zomato OTP check-in, so the right delivery order goes to the right rider" — <https://blog.petpooja.com/industry-business-guides/token-management-system-guide-for-qsr-counters>
- Zomato POS QR/barcode fallback, same anti-wrong-order goal — <https://www.zomato.com/developer/integration/docs/getting-started/development-for-integration/live-order-flow/qr-bar-code>

---

## Why this shape

| Decision | Why |
|---|---|
| Owner shows, rider enters, server verifies | Matches the Petpooja/Zomato pickup flow. If both sides can read the code, it is a shared secret, not proof of presence. |
| Owner never types the rider's code | The restaurant cannot verify an identity it cannot see. The code belongs on the restaurant screen; the rider proves they are at the counter by entering it. |
| Keep the code stable, no TTL/rotation | The code is minted at accept and lives until dispatch/cancel. A rider may wait for food; rotating every few minutes creates false failures. |
| 5 attempts, then 120s lockout | Riders mistype; a short cooldown is enough. Both limits are env-driven. |
| One code per order; one valid code dispatches the ready batch | Both bags are handed over together. Requiring two codes doubles the failure surface. |
| Manual dispatch remains, but audited | A dead rider phone must not block a real handover. The audit fields distinguish `manual_dispatch = true` from rider verification. |
| No code in the rider read API, push payloads, or logs | The only reader is the authenticated owner panel. |
| Reuse `order_pickup_codes` | The hash/encryption, audit columns, and mint/close code already exist. No second table. |

## Current state (verified)

| Fact | Evidence |
|---|---|
| Code is minted at accept and stored hashed + AES-GCM encrypted | `src/lib/pickupCode.ts:7-40`; `src/app/actions/ownerActions.ts:147` |
| Owner reads the code; rider currently reads the same code | `src/app/actions/ownerActions.ts:1898-1932`; `src/app/actions/riderActions.server.ts:535-574` |
| Both UIs display the same code | `src/components/owner/PickupCodePanel.tsx:15-49`; `src/components/rider/PickupCodeDisplay.tsx:12-55` |
| Owner taps "Out for Delivery"; no code is submitted | `src/components/owner/OrderCard.tsx:402-421`; `src/app/actions/ownerActions.ts:207-301` |
| Dispatch RPC stamps proof, closes code, sets `manual_dispatch = true` | `supabase/migrations/20261101000002_order_pickup_codes.sql:20-75` |
| Rider cannot self-start before dispatch | `src/app/actions/riderActions.server.ts:501-533` |
| Delivery requires `pickup_otp_verified_at` | `src/app/actions/riderActions.server.ts:576+`; `src/app/actions/ownerActions.ts:400` |
| The table has no `attempts` / `locked_until` | `src/types/database.types.ts:1487-1534` |
| Migration runner is an explicit list | `scripts/apply_migrations.mjs` tail array; latest entry `20261101000002_order_pickup_codes.sql` |
| Current env knobs are return-OTP-oriented | `.env.example:135-138` |

## Goal verification criteria (effective)

These are the only goal-completion criteria. Each is a behavior with a falsifiable proof; a passing lint/build/test count is not evidence for any of them.

| ID | Proof tier | Goal-level criterion | Effective proof (fails if absent) |
|---|---|---|---|
| **GVC-1** | E2E + integration + unit | The pickup code is owner-only. No rider action, component, DOM, API response, or network payload returns the plaintext; only an authenticated owner session can read it while the order is `preparing`/`ready`. | `getRiderPickupOtp` is deleted; `verifyRiderPickupCode` returns only `{ orderIds, alreadyDispatched? }`; component test asserts no code text; E2E asserts the actual owner code is absent from the rider page; unauthorized owner read is rejected before any DB read. |
| **GVC-2** | Live DB RPC + integration | A valid code from the assigned rider changes state exactly once: the order becomes `out_for_delivery`, `pickup_otp_verified_at` is set, `manual_dispatch = false`, and the code closes with `closed_by = 'rider'`. | Live RPC test and action/integration test assert all four fields; a second submit returns `alreadyDispatched` and does not dispatch again. |
| **GVC-3** | Live DB RPC + action unit | Wrong, unauthorized, or out-of-window attempts never dispatch, and repeated wrong attempts are throttled. | Wrong rider, non-ready order, and closed code are refused; a wrong code leaves the order `ready` and the code open; the cap sets `locked_until`; a correct code during lockout is refused. |
| **GVC-4** | Live DB RPC + E2E | A batch is all-or-nothing: one valid code dispatches every ready stop; if any stop is not ready, none dispatch. | Live two-order batch test asserts every stop row changed; partial-batch test asserts no stop changed. |
| **GVC-5** | E2E + component | Manual dispatch remains only as an audited fallback and is distinguishable from rider verification. | `dispatch_pickup_order` sets `manual_dispatch = true` with its note; owner badge test and manual-dispatch E2E prove the fallback path and its label; it never sets rider-verified proof. |
| **GVC-6** | Live DB storage + review | The plaintext code is never stored, logged, or pushed. | DB row keeps `code_hash` + `code_enc` only; storage test decrypts the sealed copy and finds no plaintext field; `riderPush.ts` unchanged; the action's log calls are reviewed and carry no submitted code. |

**What the tiers mean:** Live DB RPC = real Postgres functions against real rows, no mocked database. Integration = real DB rows with only the auth token mocked; the action, SQL, and state transitions are real. E2E = real browser, server, and DB with no flow mocks. Unit = real action/encryption logic with the DB client mocked; unit-only is not sufficient for GVC-2/3/4. GVC-6's log/push clause is the one criterion without a running behavior assertion; do not present it as automated proof.

> **Not VCs:** `npm run lint`, `npx tsc --noEmit`, `npm run build`, test counts, and "migration applied" output are engineering gates. They can all pass while every GVC above fails. A goal session is complete only when each GVC has its behavioral proof; mock-only assertions (for example `toHaveBeenCalled`) do not count as proof for GVC-2, GVC-3, or GVC-4.

**Goal-session proof commands** (run these, then record the observed behavior for each GVC):

```bash
npx vitest run src/tests/unit/security/vc-2.4-stable-pickup-code.test.ts src/tests/unit/actions/verifyRiderPickupCode.test.ts src/components/rider/PickupCodeEntry.test.tsx
npx vitest run --config vitest.integration.config.ts src/tests/integration/pickup-otp/rider-entered-pickup.live.test.ts
npx playwright test src/tests/e2e/order-lifecycle-hardening.spec.ts src/tests/e2e/batch-posthoc-merge.spec.ts src/tests/e2e/admin-manual-dispatch-delivery.spec.ts --workers=1
```

A green run is not a GVC pass by itself: the named assertion must fail when the behavior is broken. If a GVC has no such assertion, the GVC is unmet.

## Security invariants (implementation detail)

## File structure

**Create**
- `supabase/migrations/20261106000000_rider_entered_pickup_otp.sql` — columns + two RPCs.
- `src/tests/integration/pickup-otp/rider-entered-pickup.live.test.ts` — live RPC behavior.
- `src/tests/unit/actions/verifyRiderPickupCode.test.ts` — action unit tests.
- `src/components/rider/PickupCodeEntry.test.tsx` — rider entry UI.

**Modify**
- `src/lib/pickupCode.ts` — add `PICKUP_CODE_MAX_ATTEMPTS`, `PICKUP_CODE_LOCKOUT_SECONDS`.
- `src/app/actions/riderActions.server.ts` — add `verifyRiderPickupCode`; remove `getRiderPickupOtp` + unused `decryptPickupOtp` import.
- `src/app/actions/ownerActions.ts` — self-heal a missing code in `getOrderPickupCode`.
- `src/components/rider/PickupCodeDisplay.tsx` — repurpose in place as the entry form (no delete/move).
- `src/components/rider/TerminalView.tsx` — render the entry form and pass `orderStatus`.
- `src/components/owner/PickupCodePanel.tsx` — change copy to "rider enters it".
- `src/components/owner/OrderCard.tsx` — secondary "Manual dispatch" button + verification badge.
- `src/components/owner/OwnerDashboardClient.tsx` — toast copy for manual dispatch.
- `src/types/database.types.ts` — new columns + RPC types.
- `scripts/apply_migrations.mjs` — append the migration.
- `.env.example` — two new optional vars.
- `src/components/rider/TerminalView.test.tsx` — replace the reader mock with the action mock.
- `src/tests/unit/security/vc-2.4-stable-pickup-code.test.ts` — rewrite rider-access cases.
- `src/tests/integration/cod/owner-lifecycle.test.ts` — replace `getRiderPickupOtp`.
- `src/tests/integration/trial-polish-behavior.test.ts` — replace `getRiderPickupOtp`.
- `src/tests/integration/lifecycle/full-lifecycle.test.ts` — replace `getRiderPickupOtp`.
- `src/tests/e2e/order-lifecycle-hardening.spec.ts` — rider enters the code.
- `src/tests/e2e/batch-posthoc-merge.spec.ts` — batch pickup via rider entry.
- `src/tests/e2e/admin-manual-dispatch-delivery.spec.ts` — "Manual dispatch" label.
- `src/tests/e2e/search-offline-fixes.spec.ts` — "Manual dispatch" label.
- `docs/ACTIONS.md` — OTP boundaries + status table.
- `docs/specs/2026-10-31-trial-polish-SPEC.md` — P-9 direction.

**Do not touch:** `src/lib/razorpay.ts`, auth files, `.planning/`, the return-handback OTP flow.

---

## Task 1: Migration, types, and env knobs

**Files:**
- Create: `supabase/migrations/20261106000000_rider_entered_pickup_otp.sql`
- Modify: `scripts/apply_migrations.mjs`
- Modify: `src/types/database.types.ts:1487-1534` and `:1560-1569`
- Modify: `src/lib/pickupCode.ts`
- Modify: `.env.example:135-138`

- [ ] **Step 1: Write the migration SQL**

```sql
-- Rider-entered pickup OTP.
-- The owner screen displays the stable code; the rider types it in the app.
-- The action compares the HMAC hash, then this RPC dispatches atomically.

ALTER TABLE public.order_pickup_codes
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;

-- Increment the wrong-attempt counter and lock the code when the cap is hit.
CREATE OR REPLACE FUNCTION public.record_pickup_code_failure(
  p_order_id UUID,
  p_max_attempts INTEGER,
  p_lockout_seconds INTEGER
) RETURNS TABLE (attempts INTEGER, locked_until TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_attempts INTEGER;
  v_locked_until TIMESTAMPTZ;
BEGIN
  UPDATE public.order_pickup_codes c
     SET attempts = CASE
           WHEN c.locked_until IS NOT NULL AND c.locked_until <= now() THEN 1
           ELSE c.attempts + 1
         END,
         locked_until = CASE
           WHEN (CASE
                   WHEN c.locked_until IS NOT NULL AND c.locked_until <= now() THEN 1
                   ELSE c.attempts + 1
                 END) >= p_max_attempts
           THEN now() + make_interval(secs => p_lockout_seconds)
           ELSE NULL
         END
   WHERE c.order_id = p_order_id
     AND c.closed_at IS NULL
  RETURNING c.attempts, c.locked_until
  INTO v_attempts, v_locked_until;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  RETURN QUERY SELECT v_attempts, v_locked_until;
END;
$$;

-- Called only after the action has compared the submitted code against
-- order_pickup_codes.code_hash. Dispatches the rider's ready batch atomically.
CREATE OR REPLACE FUNCTION public.verify_pickup_code(
  p_order_id UUID,
  p_rider_id UUID
) RETURNS TABLE (order_id UUID, dispatched BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_batch_id UUID;
  v_status TEXT;
  v_stop_ids UUID[];
  v_batch_count INTEGER;
BEGIN
  SELECT o.batch_id, o.order_status
    INTO v_batch_id, v_status
    FROM public.orders o
   WHERE o.id = p_order_id
     AND o.rider_id = p_rider_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT p_order_id, false;
    RETURN;
  END IF;

  IF v_status IS NULL OR v_status NOT IN ('ready', 'out_for_delivery') THEN
    RETURN QUERY SELECT p_order_id, false;
    RETURN;
  END IF;

  IF v_batch_id IS NULL THEN
    v_stop_ids := ARRAY[p_order_id];
  ELSE
    SELECT array_agg(o.id ORDER BY o.id)
      INTO v_stop_ids
      FROM public.orders o
     WHERE o.batch_id = v_batch_id
       AND o.rider_id = p_rider_id
       AND o.order_status IN ('ready', 'out_for_delivery');

    SELECT count(*)
      INTO v_batch_count
      FROM public.orders o
     WHERE o.batch_id = v_batch_id
       AND o.rider_id = p_rider_id;

    IF v_stop_ids IS NULL OR array_length(v_stop_ids, 1) <> v_batch_count THEN
      RETURN QUERY SELECT p_order_id, false;
      RETURN;
    END IF;
  END IF;

  -- The action already compared the submitted code to code_hash. The RPC must
  -- still refuse a closed or locked code so a direct service-role call cannot
  -- bypass the attempt cap.
  IF v_status = 'ready' THEN
    IF EXISTS (
      SELECT 1
        FROM public.order_pickup_codes c
       WHERE c.order_id = ANY(v_stop_ids)
         AND (
           c.closed_at IS NOT NULL
           OR (c.locked_until IS NOT NULL AND c.locked_until > now())
         )
    ) THEN
      RETURN QUERY SELECT p_order_id, false;
      RETURN;
    END IF;
  END IF;

  -- Deterministic lock order: two riders verifying sibling stops cannot deadlock.
  PERFORM 1
    FROM public.orders o
   WHERE o.id = ANY(v_stop_ids)
   ORDER BY o.id
   FOR UPDATE;

  -- Already dispatched: report the current batch state without writing again.
  IF NOT EXISTS (
    SELECT 1 FROM public.orders o
     WHERE o.id = ANY(v_stop_ids) AND o.order_status = 'ready'
  ) THEN
    RETURN QUERY
      SELECT o.id, (o.order_status = 'out_for_delivery')
        FROM public.orders o
       WHERE o.id = ANY(v_stop_ids);
    RETURN;
  END IF;

  RETURN QUERY
  WITH upd AS (
    UPDATE public.orders o
       SET order_status = 'out_for_delivery',
           pickup_otp_verified_at = now(),
           rider_started_at = COALESCE(o.rider_started_at, now()),
           manual_dispatch = false,
           manual_dispatch_note = 'Rider verified pickup code'
     WHERE o.id = ANY(v_stop_ids)
       AND o.order_status = 'ready'
    RETURNING o.id
  ), closed AS (
    UPDATE public.order_pickup_codes c
       SET closed_at = now(),
           closed_reason = 'dispatched',
           closed_by = 'rider'
     WHERE c.order_id IN (SELECT id FROM upd)
       AND c.closed_at IS NULL
    RETURNING c.order_id
  )
  SELECT p.id,
         EXISTS (SELECT 1 FROM upd u WHERE u.id = p.id)
         OR EXISTS (
           SELECT 1 FROM public.orders o
            WHERE o.id = p.id AND o.order_status = 'out_for_delivery'
         )
    FROM unnest(v_stop_ids) AS p(id);
END;
$$;

REVOKE ALL ON FUNCTION public.record_pickup_code_failure(UUID, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_pickup_code(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_pickup_code_failure(UUID, INTEGER, INTEGER)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.verify_pickup_code(UUID, UUID)
  TO service_role;
```

- [ ] **Step 2: Register the migration**

Append to the `files` array in `scripts/apply_migrations.mjs`, immediately after `'supabase/migrations/20261101000002_order_pickup_codes.sql',`:

```js
  'supabase/migrations/20261106000000_rider_entered_pickup_otp.sql',
```

- [ ] **Step 3: Add the env-driven limits**

In `src/lib/pickupCode.ts`, add the import and constants:

```ts
import { envInt } from '@/lib/envNumber';

export const PICKUP_CODE_MAX_ATTEMPTS = envInt('PICKUP_CODE_MAX_ATTEMPTS', 5);
export const PICKUP_CODE_LOCKOUT_SECONDS = envInt('PICKUP_CODE_LOCKOUT_SECONDS', 120);
```

In `.env.example`, after `PICKUP_OTP_LENGTH=4`, add:

```bash
PICKUP_CODE_MAX_ATTEMPTS=5
PICKUP_CODE_LOCKOUT_SECONDS=120
```

- [ ] **Step 4: Update the generated database types**

In `src/types/database.types.ts`, add `attempts: number` and `locked_until: string | null` to the `order_pickup_codes` `Row`; add `attempts?: number` and `locked_until?: string | null` to `Insert` and `Update`.

In the `Functions` block, after `dispatch_pickup_order`, add:

```ts
      record_pickup_code_failure: {
        Args: {
          p_lockout_seconds: number
          p_max_attempts: number
          p_order_id: string
        }
        Returns: {
          attempts: number
          locked_until: string | null
        }[]
      }
      verify_pickup_code: {
        Args: {
          p_order_id: string
          p_rider_id: string
        }
        Returns: {
          dispatched: boolean
          order_id: string
        }[]
      }
```

- [ ] **Step 5: Verify lint and types**

Run: `npm run lint && npx tsc --noEmit`

Expected: PASS (no new errors). `npm run lint` is ESLint only; `tsc --noEmit` catches the new database/action types. The SQL itself is verified in Task 2 after it is applied to the test DB.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261106000000_rider_entered_pickup_otp.sql scripts/apply_migrations.mjs src/lib/pickupCode.ts src/types/database.types.ts .env.example
git commit -m "feat: add rider-entered pickup OTP schema and RPCs"
```

---

## Task 2: Live RPC test, then apply the migration

**Files:**
- Create: `src/tests/integration/pickup-otp/rider-entered-pickup.live.test.ts`

This test proves the transaction behavior the unit mocks cannot: status, proof, code closure, attempts, lockout, batch, and double-submit.

- [ ] **Step 1: Write the failing live test**

```ts
import bcrypt from 'bcryptjs';
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { supabaseAdmin as supabase } from '@/lib/supabaseAdmin';
import { encryptPickupOtp, hashPickupOtp } from '@/lib/pickupOtp';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const serviceKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const isDBConfigured =
  supabaseUrl !== '' &&
  !supabaseUrl.includes('your-project') &&
  serviceKey !== '' &&
  serviceKey !== 'placeholder';

const TAG = `riderpickup${Date.now().toString(36)}`;
let riderSeq = 0;
let RIDER_A = '';
let RIDER_B = '';
const created: string[] = [];
const batchIds: string[] = [];
const customerPhones: string[] = [];

async function seedRider(suffix: string) {
  const unique = `${TAG}${riderSeq++}`;
  const phone = `${unique}-${suffix}`;
  const { data, error } = await supabase
    .from('riders')
    .insert({
      name: phone,
      phone,
      username: `${unique}_${suffix}`.toLowerCase(),
      password_hash: await bcrypt.hash('rider-pickup-test-pass', 10),
      is_active: true,
      is_online: true,
    })
    .select('id')
    .single();
  if (error || !data) throw new Error(`seed rider failed: ${error?.message}`);
  return data.id as string;
}

async function seedBatch(batchId: string, riderId: string) {
  const { error } = await supabase.from('batches').insert({ id: batchId, rider_id: riderId });
  if (error) throw new Error(`seed batch failed: ${error.message}`);
  batchIds.push(batchId);
}

async function seedOrder(overrides: Record<string, unknown> = {}) {
  const phone = `9${(Date.now() + riderSeq++).toString().slice(-9)}`;
  customerPhones.push(phone);
  const { data, error } = await supabase
    .from('orders')
    .insert({
      customer_name: TAG,
      customer_phone: phone,
      delivery_address: 'Rider pickup test',
      items: [],
      total_amount: 100,
      payment_method: 'cod',
      order_status: 'ready',
      rider_id: RIDER_A,
      rider_earning: 0,
      distance_km: 1,
      lat: 24.79,
      lng: 85.01,
      ...overrides,
    })
    .select('id')
    .single();
  if (error || !data) throw new Error(`seed order failed: ${error?.message}`);
  created.push(data.id as string);
  return data.id as string;
}

async function seedCode(orderId: string, code: string) {
  const { error } = await supabase.from('order_pickup_codes').insert({
    order_id: orderId,
    restaurant_id: null,
    code_hash: hashPickupOtp(code, orderId),
    code_enc: encryptPickupOtp(code),
  });
  if (error) throw new Error(`seed code failed: ${error.message}`);
}

async function cleanup() {
  if (created.length > 0) {
    await supabase.from('order_pickup_codes').delete().in('order_id', created);
    await supabase.from('orders').delete().in('id', created);
    created.length = 0;
  }
  if (batchIds.length > 0) {
    await supabase.from('batches').delete().in('id', batchIds);
    batchIds.length = 0;
  }
  if (customerPhones.length > 0) {
    await supabase.from('customers').delete().in('phone', customerPhones);
    customerPhones.length = 0;
  }
}

describe.skipIf(!isDBConfigured)('rider-entered pickup OTP (live)', () => {
  beforeAll(() => {
    process.env.PICKUP_OTP_SECRET = process.env.PICKUP_OTP_SECRET
      || 'test_pickup_otp_secret_32_bytes_long!';
  });

  beforeEach(async () => {
    RIDER_A = await seedRider('a');
    RIDER_B = await seedRider('b');
  });

  afterEach(async () => {
    await cleanup();
    const riderIds = [RIDER_A, RIDER_B].filter(Boolean);
    if (riderIds.length > 0) {
      await supabase.from('riders').delete().in('id', riderIds);
    }
    RIDER_A = '';
    RIDER_B = '';
  });

  it('dispatches and closes the code on the correct code', async () => {
    const orderId = await seedOrder();
    await seedCode(orderId, '123456');

    const { data, error } = await supabase.rpc('verify_pickup_code', {
      p_order_id: orderId,
      p_rider_id: RIDER_A,
    });
    expect(error).toBeNull();
    expect(data).toEqual([{ order_id: orderId, dispatched: true }]);

    const { data: order } = await supabase
      .from('orders')
      .select('order_status, pickup_otp_verified_at, manual_dispatch')
      .eq('id', orderId)
      .single();
    expect(order?.order_status).toBe('out_for_delivery');
    expect(order?.pickup_otp_verified_at).toBeTruthy();
    expect(order?.manual_dispatch).toBe(false);

    const { data: code } = await supabase
      .from('order_pickup_codes')
      .select('closed_at, closed_reason, closed_by')
      .eq('order_id', orderId)
      .single();
    expect(code?.closed_at).toBeTruthy();
    expect(code?.closed_reason).toBe('dispatched');
    expect(code?.closed_by).toBe('rider');
  });

  it('increments attempts, locks after the cap, and refuses dispatch while locked', async () => {
    const orderId = await seedOrder();
    await seedCode(orderId, '234567');

    const first = await supabase.rpc('record_pickup_code_failure', {
      p_order_id: orderId,
      p_max_attempts: 2,
      p_lockout_seconds: 120,
    });
    expect(first.error).toBeNull();
    expect(first.data?.[0]?.attempts).toBe(1);
    expect(first.data?.[0]?.locked_until).toBeNull();

    const second = await supabase.rpc('record_pickup_code_failure', {
      p_order_id: orderId,
      p_max_attempts: 2,
      p_lockout_seconds: 120,
    });
    expect(second.data?.[0]?.attempts).toBe(2);
    expect(second.data?.[0]?.locked_until).toBeTruthy();

    const locked = await supabase.rpc('verify_pickup_code', {
      p_order_id: orderId,
      p_rider_id: RIDER_A,
    });
    expect(locked.error).toBeNull();
    expect(locked.data).toEqual([{ order_id: orderId, dispatched: false }]);

    const { data: order } = await supabase
      .from('orders')
      .select('order_status')
      .eq('id', orderId)
      .single();
    expect(order?.order_status).toBe('ready');
  });

  it('rejects a different rider, a non-ready order, and a closed code', async () => {
    const orderId = await seedOrder();
    await seedCode(orderId, '345678');

    const wrongRider = await supabase.rpc('verify_pickup_code', {
      p_order_id: orderId,
      p_rider_id: RIDER_B,
    });
    expect(wrongRider.data).toEqual([{ order_id: orderId, dispatched: false }]);

    await supabase.from('orders').update({ order_status: 'preparing' }).eq('id', orderId);
    const preparing = await supabase.rpc('verify_pickup_code', {
      p_order_id: orderId,
      p_rider_id: RIDER_A,
    });
    expect(preparing.data).toEqual([{ order_id: orderId, dispatched: false }]);

    await supabase.from('orders').update({ order_status: 'ready' }).eq('id', orderId);
    await supabase
      .from('order_pickup_codes')
      .update({ closed_at: new Date().toISOString(), closed_reason: 'cancelled', closed_by: 'owner' })
      .eq('order_id', orderId);
    const closed = await supabase.rpc('verify_pickup_code', {
      p_order_id: orderId,
      p_rider_id: RIDER_A,
    });
    expect(closed.data).toEqual([{ order_id: orderId, dispatched: false }]);
  });

  it('dispatches a ready batch atomically and refuses a partially ready batch', async () => {
    const batchId = crypto.randomUUID();
    await seedBatch(batchId, RIDER_A);
    const firstId = await seedOrder({ batch_id: batchId });
    const secondId = await seedOrder({ batch_id: batchId });
    await seedCode(firstId, '456789');
    await seedCode(secondId, '567890');

    const { data } = await supabase.rpc('verify_pickup_code', {
      p_order_id: firstId,
      p_rider_id: RIDER_A,
    });
    expect(data).toEqual(
      expect.arrayContaining([
        { order_id: firstId, dispatched: true },
        { order_id: secondId, dispatched: true },
      ]),
    );

    const { data: batchOrders } = await supabase
      .from('orders')
      .select('id, order_status')
      .eq('batch_id', batchId);
    expect(batchOrders?.every((row) => row.order_status === 'out_for_delivery')).toBe(true);

    const partialBatch = crypto.randomUUID();
    await seedBatch(partialBatch, RIDER_B);
    const thirdId = await seedOrder({ batch_id: partialBatch, rider_id: RIDER_B });
    const fourthId = await seedOrder({
      batch_id: partialBatch,
      rider_id: RIDER_B,
      order_status: 'preparing',
    });
    await seedCode(thirdId, '678901');

    const partial = await supabase.rpc('verify_pickup_code', {
      p_order_id: thirdId,
      p_rider_id: RIDER_B,
    });
    expect(partial.data).toEqual([{ order_id: thirdId, dispatched: false }]);

    const { data: partialOrders } = await supabase
      .from('orders')
      .select('id, order_status')
      .in('id', [thirdId, fourthId]);
    expect(partialOrders?.every((row) => row.order_status !== 'out_for_delivery')).toBe(true);
  });

  it('is idempotent after the first dispatch', async () => {
    const orderId = await seedOrder();
    await seedCode(orderId, '789012');

    await supabase.rpc('verify_pickup_code', { p_order_id: orderId, p_rider_id: RIDER_A });
    const second = await supabase.rpc('verify_pickup_code', {
      p_order_id: orderId,
      p_rider_id: RIDER_A,
    });
    expect(second.error).toBeNull();
    expect(second.data).toEqual([{ order_id: orderId, dispatched: true }]);
  });
});
```

- [ ] **Step 2: Run the test before applying the migration**

Run: `npx vitest run --config vitest.integration.config.ts src/tests/integration/pickup-otp/rider-entered-pickup.live.test.ts`

Expected: FAIL with `function public.verify_pickup_code(uuid, uuid) does not exist` or `column "attempts" does not exist`.

- [ ] **Step 3: Apply the migration to the test Supabase**

Run: `node scripts/apply_migrations.mjs`

Expected: `Executing supabase/migrations/20261106000000_rider_entered_pickup_otp.sql...` then `Successfully executed ...` and `Done!`.

- [ ] **Step 4: Re-run the live test**

Run: `npx vitest run --config vitest.integration.config.ts src/tests/integration/pickup-otp/rider-entered-pickup.live.test.ts`

Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/tests/integration/pickup-otp/rider-entered-pickup.live.test.ts
git commit -m "test: prove rider-entered pickup OTP transaction behavior"
```

---

## Task 3: Server action + owner self-heal

**Files:**
- Modify: `src/app/actions/riderActions.server.ts` (add `verifyRiderPickupCode`, remove `getRiderPickupOtp`)
- Modify: `src/app/actions/ownerActions.ts:1898-1932` (self-heal)
- Create: `src/tests/unit/actions/verifyRiderPickupCode.test.ts`

- [ ] **Step 1: Write the failing action test**

```ts
// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { RIDER, OTHER_RIDER, ORDER } = vi.hoisted(() => ({
  RIDER: '11111111-1111-4111-8111-111111111111',
  OTHER_RIDER: '55555555-5555-4555-8555-555555555555',
  ORDER: '22222222-2222-4222-8222-222222222222',
}));

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/orderRoute', () => ({ ensureOrderRoutePolyline: vi.fn(async () => undefined) }));
vi.mock('@/lib/auth', () => ({
  verifyAdminSession: vi.fn(async () => ({ success: false, error: 'Unauthorized' })),
  verifyRiderToken: vi.fn(async (tok: string) =>
    tok === 'rider-tok'
      ? { success: true, session: { id: RIDER } }
      : { success: false, error: 'Unauthorized' },
  ),
  verifyRiderSession: vi.fn(async () => ({ success: false })),
  signRiderSession: vi.fn(async () => 'tok'),
}));
vi.mock('@/lib/rateLimit', () => ({ rateLimit: mocks.rateLimit }));
vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
}));
vi.mock('@/lib/validation', () => ({
  isValidUUID: (id: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
  isValidLatLng: () => true,
  getRestoCoordinates: () => ({ lat: 24.79, lng: 85.01 }),
}));

import { verifyRiderPickupCode } from '@/app/actions/riderActions.server';
import { hashPickupOtp } from '@/lib/pickupOtp';

const CODE = '123456';

function orderChain(row: unknown) {
  const chain: Record<string, unknown> = {};
  chain.select = vi.fn().mockReturnValue(chain);
  chain.eq = vi.fn().mockReturnValue(chain);
  chain.single = vi.fn().mockResolvedValue({ data: row, error: null });
  return chain;
}

function codeChain(row: unknown) {
  const chain: Record<string, unknown> = {};
  chain.select = vi.fn().mockReturnValue(chain);
  chain.eq = vi.fn().mockReturnValue(chain);
  chain.maybeSingle = vi.fn().mockResolvedValue({ data: row, error: null });
  return chain;
}

function installDb(order: unknown, codeRow: unknown) {
  mocks.from.mockImplementation((table: string) => {
    if (table === 'orders') return orderChain(order);
    if (table === 'order_pickup_codes') return codeChain(codeRow);
    throw new Error(`unexpected table: ${table}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.PICKUP_OTP_SECRET = 'test_pickup_otp_secret_32_bytes_long!';
  mocks.rateLimit.mockReturnValue({ allowed: true, remaining: 9 });
  mocks.rpc.mockResolvedValue({
    data: [{ order_id: ORDER, dispatched: true }],
    error: null,
  });
});

describe('verifyRiderPickupCode', () => {
  it('rejects a session that does not match the rider', async () => {
    const res = await verifyRiderPickupCode('rider-tok', ORDER, OTHER_RIDER, CODE);
    expect(res.success).toBe(false);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('rejects another rider\'s order', async () => {
    installDb({ rider_id: OTHER_RIDER, order_status: 'ready', pickup_otp_verified_at: null }, null);
    const res = await verifyRiderPickupCode('rider-tok', ORDER, RIDER, CODE);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/not your order/i);
  });

  it('rejects a non-ready order', async () => {
    installDb({ rider_id: RIDER, order_status: 'preparing', pickup_otp_verified_at: null }, null);
    const res = await verifyRiderPickupCode('rider-tok', ORDER, RIDER, CODE);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/not ready/i);
  });

  it('rejects a cancelled/closed code row', async () => {
    installDb(
      { rider_id: RIDER, order_status: 'ready', pickup_otp_verified_at: null },
      {
        code_hash: hashPickupOtp(CODE, ORDER),
        closed_at: new Date().toISOString(),
        attempts: 0,
        locked_until: null,
      },
    );
    const res = await verifyRiderPickupCode('rider-tok', ORDER, RIDER, CODE);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/no longer active/i);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('increments attempts and reports the remaining count on a wrong code', async () => {
    installDb(
      { rider_id: RIDER, order_status: 'ready', pickup_otp_verified_at: null },
      { code_hash: hashPickupOtp('999999', ORDER), closed_at: null, attempts: 0, locked_until: null },
    );
    mocks.rpc.mockResolvedValueOnce({
      data: [{ attempts: 1, locked_until: null }],
      error: null,
    });

    const res = await verifyRiderPickupCode('rider-tok', ORDER, RIDER, CODE);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/4 attempts left/i);
    expect(mocks.rpc).toHaveBeenCalledWith('record_pickup_code_failure', {
      p_order_id: ORDER,
      p_max_attempts: 5,
      p_lockout_seconds: 120,
    });
    expect(mocks.rpc).not.toHaveBeenCalledWith('verify_pickup_code', expect.anything());
  });

  it('refuses a correct code while the row is locked', async () => {
    installDb(
      { rider_id: RIDER, order_status: 'ready', pickup_otp_verified_at: null },
      {
        code_hash: hashPickupOtp(CODE, ORDER),
        closed_at: null,
        attempts: 5,
        locked_until: new Date(Date.now() + 60_000).toISOString(),
      },
    );

    const res = await verifyRiderPickupCode('rider-tok', ORDER, RIDER, CODE);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/too many/i);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('verifies the correct code and returns the dispatched order ids', async () => {
    installDb(
      { rider_id: RIDER, order_status: 'ready', pickup_otp_verified_at: null },
      { code_hash: hashPickupOtp(CODE, ORDER), closed_at: null, attempts: 0, locked_until: null },
    );

    const res = await verifyRiderPickupCode('rider-tok', ORDER, RIDER, CODE);
    expect(res.success).toBe(true);
    expect(res.data?.orderIds).toEqual([ORDER]);
    expect(mocks.rpc).toHaveBeenCalledWith('verify_pickup_code', {
      p_order_id: ORDER,
      p_rider_id: RIDER,
    });
  });

  it('is idempotent when the order is already out for delivery', async () => {
    installDb(
      {
        rider_id: RIDER,
        order_status: 'out_for_delivery',
        pickup_otp_verified_at: new Date().toISOString(),
      },
      null,
    );

    const res = await verifyRiderPickupCode('rider-tok', ORDER, RIDER, CODE);
    expect(res.success).toBe(true);
    expect(res.data?.orderIds).toEqual([ORDER]);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('never returns the code in an error or success payload', async () => {
    installDb(
      { rider_id: RIDER, order_status: 'ready', pickup_otp_verified_at: null },
      { code_hash: hashPickupOtp(CODE, ORDER), closed_at: null, attempts: 0, locked_until: null },
    );

    const res = await verifyRiderPickupCode('rider-tok', ORDER, RIDER, CODE);
    expect(JSON.stringify(res)).not.toContain(CODE);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/tests/unit/actions/verifyRiderPickupCode.test.ts`

Expected: FAIL with `verifyRiderPickupCode is not a function` (or an import error).

- [ ] **Step 3: Implement the action**

In `src/app/actions/riderActions.server.ts`, update the imports:

```ts
import { decryptPickupOtp, pickupOtpMatches } from '@/lib/pickupOtp';
import { PICKUP_CODE_LENGTH, PICKUP_CODE_MAX_ATTEMPTS, PICKUP_CODE_LOCKOUT_SECONDS } from '@/lib/pickupCode';
import { ensureOrderRoutePolyline } from '@/lib/orderRoute';
```

Keep `decryptPickupOtp` until Task 6 deletes `getRiderPickupOtp`; it still uses it.

Add this function immediately after `startRiding` and before the old `getRiderPickupOtp`:

```ts
export async function verifyRiderPickupCode(
  sessionToken: string,
  orderId: string,
  riderId: string,
  code: string,
) {
  if (!isValidUUID(orderId) || !isValidUUID(riderId)) {
    return { success: false, error: 'Invalid order or rider ID' };
  }

  const normalized = code.trim();
  const codePattern = new RegExp(`^\\d{${PICKUP_CODE_LENGTH}}$`);
  if (!codePattern.test(normalized)) {
    return { success: false, error: `Enter the ${PICKUP_CODE_LENGTH}-digit pickup code` };
  }

  const session = await verifyRiderToken(sessionToken);
  if (!session.success) return { success: false, error: session.error };
  if (!session.session || session.session.id !== riderId) {
    return { success: false, error: 'Unauthorized: rider session does not match' };
  }

  const orderLimit = rateLimit(`pickup_code_order_${orderId}`, 10);
  const riderLimit = rateLimit(`pickup_code_rider_${riderId}`, 10);
  if (!orderLimit.allowed || !riderLimit.allowed) {
    return { success: false, error: 'Too many attempts. Try again shortly.' };
  }

  try {
    const { data: order, error: orderErr } = await supabaseAdmin
      .from('orders')
      .select('id, rider_id, order_status, pickup_otp_verified_at')
      .eq('id', orderId)
      .single();

    if (orderErr || !order) return { success: false, error: 'Order not found' };
    if (order.rider_id !== riderId) return { success: false, error: 'Not your order' };

    if (order.order_status === 'out_for_delivery' && order.pickup_otp_verified_at) {
      // Idempotent retry: the first verification already dispatched the batch.
      // The UI only needs success; the entry order id is enough here.
      return { success: true, data: { orderIds: [orderId], alreadyDispatched: true } };
    }
    if (order.order_status !== 'ready') {
      return { success: false, error: 'Order is not ready for pickup yet' };
    }

    const { data: codeRow, error: codeErr } = await supabaseAdmin
      .from('order_pickup_codes')
      .select('code_hash, closed_at, attempts, locked_until')
      .eq('order_id', orderId)
      .maybeSingle();

    if (codeErr) {
      logger.error('[verifyRiderPickupCode] code read failed:', codeErr);
      return { success: false, error: 'Could not verify pickup code' };
    }
    if (!codeRow) {
      return { success: false, error: 'Pickup code is not ready — ask the restaurant to refresh' };
    }
    if (codeRow.closed_at) {
      return { success: false, error: 'Pickup code is no longer active' };
    }
    if (codeRow.locked_until && new Date(codeRow.locked_until).getTime() > Date.now()) {
      return { success: false, error: 'Too many wrong attempts. Try again in a few minutes.' };
    }

    if (!pickupOtpMatches(normalized, codeRow.code_hash, orderId)) {
      const { data: failure, error: failErr } = await supabaseAdmin.rpc(
        'record_pickup_code_failure',
        {
          p_order_id: orderId,
          p_max_attempts: PICKUP_CODE_MAX_ATTEMPTS,
          p_lockout_seconds: PICKUP_CODE_LOCKOUT_SECONDS,
        },
      );

      if (failErr) {
        logger.error('[verifyRiderPickupCode] failure RPC failed:', failErr);
        return { success: false, error: 'Incorrect pickup code' };
      }

      const attemptRow = Array.isArray(failure) ? failure[0] : failure;
      if (attemptRow?.locked_until) {
        return { success: false, error: 'Too many wrong attempts. Try again in a few minutes.' };
      }

      const attempts = attemptRow?.attempts ?? (codeRow.attempts ?? 0) + 1;
      const remaining = Math.max(0, PICKUP_CODE_MAX_ATTEMPTS - attempts);
      return {
        success: false,
        error: `Incorrect pickup code. ${remaining} attempt${remaining === 1 ? '' : 's'} left.`,
      };
    }

    const { data: dispatched, error: verifyErr } = await supabaseAdmin.rpc(
      'verify_pickup_code',
      { p_order_id: orderId, p_rider_id: riderId },
    );

    if (verifyErr) {
      logger.error('[verifyRiderPickupCode] verify RPC failed:', verifyErr);
      return { success: false, error: 'Could not confirm pickup' };
    }

    const rows = (dispatched ?? []) as { order_id: string; dispatched: boolean }[];
    if (rows.length === 0 || rows.some((row) => !row.dispatched)) {
      return { success: false, error: 'Order is not ready to dispatch' };
    }

    const orderIds = rows.filter((row) => row.dispatched).map((row) => row.order_id);
    for (const id of orderIds) {
      revalidatePath(`/track/order/${id}`);
      await ensureOrderRoutePolyline(id);
    }
    revalidatePath('/admin/orders');
    revalidatePath('/admin/reports');
    revalidatePath('/rider/dashboard');

    return { success: true, data: { orderIds } };
  } catch (err) {
    logger.error('[verifyRiderPickupCode] failed:', err);
    return { success: false, error: 'Could not confirm pickup' };
  }
}
```

Leave the old `getRiderPickupOtp` function in place for now. Task 6 rewrites the security test and then deletes it; removing it here would leave the suite red for three commits. **Do not merge or deploy Task 3 alone as a security fix** — the rider can still read the code until Task 6 lands. Update `startRiding`'s error copy:

```ts
    error: 'Enter the pickup code shown at the restaurant to start delivery.',
```

- [ ] **Step 4: Add the owner self-heal**

In `src/app/actions/ownerActions.ts`, replace the body of `getOrderPickupCode` (lines 1898-1932) with:

```ts
export async function getOrderPickupCode(orderId: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };
  if (!isValidUUID(orderId)) return { success: false, error: 'Invalid order ID' };
  try {
    const { data: order, error: orderErr } = await supabaseAdmin
      .from('orders')
      .select('order_status, restaurant_id')
      .eq('id', orderId)
      .single();

    if (orderErr || !order) return { success: false, error: 'Order not found' };

    if (order.order_status !== 'preparing' && order.order_status !== 'ready') {
      return { success: true, data: { code: null } };
    }

    const readCode = async () => {
      const { data, error } = await supabaseAdmin
        .from('order_pickup_codes')
        .select('code_enc, closed_at')
        .eq('order_id', orderId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    };

    let codeRow = await readCode();

    // Pre-deploy orders may not have a row; mint lazily so the owner can show it.
    if (!codeRow) {
      const minted = await mintPickupCode(orderId, order.restaurant_id ?? null);
      if (!minted.success) return { success: false, error: minted.error };
      codeRow = await readCode();
    }

    if (!codeRow || codeRow.closed_at) {
      return { success: true, data: { code: null } };
    }

    const code = decryptPickupOtp(codeRow.code_enc);
    return { success: true, data: { code } };
  } catch (err) {
    logger.error('[getOrderPickupCode] failed:', err);
    return { success: false, error: 'Failed to load pickup code' };
  }
}
```

- [ ] **Step 5: Run the action tests**

Run: `npx vitest run src/tests/unit/actions/verifyRiderPickupCode.test.ts src/tests/unit/lib/pickupCode.test.ts src/tests/unit/security/vc-2.4-stable-pickup-code.test.ts`

Expected: PASS. The old security suite still passes because `getRiderPickupOtp` is still present; Task 6 removes it after rewriting that suite.

- [ ] **Step 6: Commit**

```bash
git add src/app/actions/riderActions.server.ts src/app/actions/ownerActions.ts src/tests/unit/actions/verifyRiderPickupCode.test.ts
git commit -m "feat: verify rider-entered pickup code server-side"
```

---

## Task 4: Rider UI — entry, not display

**Files:**
- Modify: `src/components/rider/PickupCodeDisplay.tsx` (repurpose in place; no delete/move)
- Modify: `src/components/rider/TerminalView.tsx:202-206,340,388` (entry + stop test ids)
- Modify: `src/app/rider/dashboard/page.tsx:472-489` (pass `onPickupVerified={refreshData}`)
- Create: `src/components/rider/PickupCodeEntry.test.tsx`
- Modify: `src/components/rider/TerminalView.test.tsx:1-8,308-388`
- Modify: `src/tests/unit/components/TerminalView.batchNav.test.tsx` (add the `next/navigation` mock)

Batch semantics: the entry form stays per stop. Each form submits its own `orderId`, so the rider enters the code for the stop they are handing over; any valid code dispatches the whole ready batch. If any batch stop is not `ready`, the RPC refuses all-or-nothing and the action returns "Order is not ready to dispatch". After success, `onPickupVerified` refreshes the dashboard immediately so the sibling form disappears instead of going stale.

- [ ] **Step 1: Write the failing component test**

```tsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import PickupCodeEntry from './PickupCodeDisplay';
import { verifyRiderPickupCode } from '@/app/actions/riderActions';

const routerMocks = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: routerMocks.refresh }) }));
vi.mock('@/app/actions/riderActions', () => ({
  verifyRiderPickupCode: vi.fn(),
}));

const PROPS = {
  orderId: 'order-1',
  sessionToken: 'tok',
  riderId: 'rider-1',
  orderStatus: 'ready',
};

beforeEach(() => {
  vi.clearAllMocks();
  routerMocks.refresh.mockClear();
});

describe('PickupCodeEntry', () => {
  it('renders an entry box and never the code itself', () => {
    render(<PickupCodeEntry {...PROPS} />);
    expect(screen.getByLabelText('Pickup code')).toBeInTheDocument();
    expect(screen.queryByText(/^\d{6}$/)).not.toBeInTheDocument();
  });

  it('disables the input until the order is ready', () => {
    render(<PickupCodeEntry {...PROPS} orderStatus="preparing" />);
    expect(screen.getByLabelText('Pickup code')).toBeDisabled();
    expect(screen.getByText(/waiting for the restaurant/i)).toBeInTheDocument();
  });

  it('submits the typed code and refreshes on success', async () => {
    const onVerified = vi.fn();
    vi.mocked(verifyRiderPickupCode).mockResolvedValue({
      success: true,
      data: { orderIds: ['order-1'] },
    } as never);

    render(<PickupCodeEntry {...PROPS} onPickupVerified={onVerified} />);
    fireEvent.change(screen.getByLabelText('Pickup code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /confirm pickup/i }));

    await waitFor(() => {
      expect(verifyRiderPickupCode).toHaveBeenCalledWith('tok', 'order-1', 'rider-1', '123456');
      expect(onVerified).toHaveBeenCalled();
      expect(routerMocks.refresh).toHaveBeenCalled();
    });
  });

  it('shows the server error and does not refresh on a wrong code', async () => {
    vi.mocked(verifyRiderPickupCode).mockResolvedValue({
      success: false,
      error: 'Incorrect pickup code. 4 attempts left.',
    } as never);

    render(<PickupCodeEntry {...PROPS} />);
    fireEvent.change(screen.getByLabelText('Pickup code'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: /confirm pickup/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('4 attempts left');
    });
    expect(routerMocks.refresh).not.toHaveBeenCalled();
  });

  it('blocks a short code without calling the server', () => {
    render(<PickupCodeEntry {...PROPS} />);
    fireEvent.change(screen.getByLabelText('Pickup code'), { target: { value: '123' } });
    expect(screen.getByRole('button', { name: /confirm pickup/i })).toBeDisabled();
    expect(verifyRiderPickupCode).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/components/rider/PickupCodeEntry.test.tsx`

Expected: FAIL because the component still reads the code and has no input.

- [ ] **Step 3: Repurpose the component**

Replace `src/components/rider/PickupCodeDisplay.tsx` with:

```tsx
'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { verifyRiderPickupCode } from '@/app/actions/riderActions';

const CODE_LENGTH = 6;

interface PickupCodeEntryProps {
  orderId: string;
  sessionToken: string;
  riderId: string;
  orderStatus: string;
  onPickupVerified?: () => void;
}

export default function PickupCodeEntry({
  orderId,
  sessionToken,
  riderId,
  orderStatus,
  onPickupVerified,
}: PickupCodeEntryProps) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const canEnter = orderStatus === 'ready';

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canEnter || pending || code.length !== CODE_LENGTH) return;

    setPending(true);
    setError(null);
    try {
      const res = await verifyRiderPickupCode(sessionToken, orderId, riderId, code);
      if (!res.success) {
        setError(res.error ?? 'Could not confirm pickup.');
        return;
      }
      setCode('');
      onPickupVerified?.();
      router.refresh();
    } catch {
      setError('Could not confirm pickup. Try again.');
    } finally {
      setPending(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3" data-testid="pickup-code-entry">
      <div>
        <label
          htmlFor={`pickup-code-${orderId}`}
          className="block text-xs font-semibold text-[#9C9C9C] mb-2"
        >
          Pickup code
        </label>
        <input
          id={`pickup-code-${orderId}`}
          value={code}
          onChange={(event) =>
            setCode(event.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH))
          }
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={CODE_LENGTH}
          placeholder={'0'.repeat(CODE_LENGTH)}
          disabled={!canEnter || pending}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `pickup-code-error-${orderId}` : undefined}
          className="w-full px-4 py-3 bg-[#1C1C1C] border border-[#363636] rounded-xl text-white text-center text-2xl tracking-[0.4em] focus:outline-none focus:border-[#3AB757] disabled:opacity-50"
        />
      </div>
      <p className="text-[11px] text-[#696969]">
        {canEnter
          ? 'Ask the restaurant staff for the 6-digit code shown on their screen.'
          : 'Waiting for the restaurant to mark the order ready.'}
      </p>
      {error && (
        <p
          id={`pickup-code-error-${orderId}`}
          className="text-[11px] text-red-400"
          role="alert"
        >
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={!canEnter || pending || code.length !== CODE_LENGTH}
        className="w-full py-3 bg-[#3AB757] hover:bg-[#2b9241] text-white rounded-xl font-semibold uppercase tracking-wider text-xs flex items-center justify-center gap-2 transition-all disabled:opacity-50"
      >
        {pending ? <Loader2 size={16} className="animate-spin" /> : null}
        Confirm pickup
      </button>
    </form>
  );
}
```

- [ ] **Step 4: Update `TerminalView`**

Change the import (line 11) to:

```tsx
import PickupCodeEntry from './PickupCodeDisplay';
```

Add `onPickupVerified?: () => void` to `TerminalViewProps` (after `onReturnVerified`), destructure it, and replace the render block at lines 202-206 with:

```tsx
      {(order.order_status === 'preparing' || order.order_status === 'ready') && (
        <PickupCodeEntry
          orderId={order.id}
          sessionToken={sessionToken}
          riderId={riderId}
          orderStatus={order.order_status}
          onPickupVerified={onPickupVerified}
        />
      )}
```

Add a test id to the batch and pair stop wrappers so E2E can scope to one stop:

```tsx
            {batchDisplayStops.map((order) => {
              const stopRank = batchStopRanks.get(order.id) ?? 1;
              return (
                <div
                  key={order.id}
                  data-testid={`rider-stop-${order.id}`}
                  className="mt-6 pt-6 border-t border-[#363636] first:mt-0 first:pt-0 first:border-t-0"
                >
```

Do the same for `pairDisplayStops` (same `data-testid`).

In `src/app/rider/dashboard/page.tsx`, pass the existing refresher (line 488):

```tsx
          onReturnVerified={handleReturnVerified}
          onPickupVerified={refreshData}
```

- [ ] **Step 5: Update `TerminalView.test.tsx`**

Replace the mock at lines 4-8 and add the `next/navigation` mock at the top (Next 16 throws without an App Router context):

```tsx
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import { verifyRiderPickupCode } from '@/app/actions/riderActions';

vi.mock('@/app/actions/riderActions', () => ({
  verifyRiderPickupCode: vi.fn().mockResolvedValue({ success: true, data: { orderIds: [] } }),
}));
```

Replace the three pickup-code tests (lines 308-388, including the final `waitFor` block and its closing `});`) with:

```tsx
  it('shows the entry box for a ready order and never the code', async () => {
    render(
      <TerminalView
        riderId="rider-1"
        sessionToken="tok"
        isOnline={true}
        geoError={null}
        stats={defaultStats}
        activeOrder={{ ...mockActiveOrder, order_status: 'ready' }}
        actionLoading={false}
        onToggleOnline={vi.fn()}
        onStartRiding={vi.fn()}
        onDelivered={vi.fn()}
        onAcceptBroadcast={vi.fn()}
      />
    );

    expect(await screen.findByTestId('pickup-code-entry')).toBeInTheDocument();
    expect(screen.getByLabelText('Pickup code')).toBeInTheDocument();
    expect(screen.queryByText(/^\d{6}$/)).not.toBeInTheDocument();
    expect(vi.mocked(verifyRiderPickupCode)).not.toHaveBeenCalled();
  });

  it('shows a waiting message and a disabled input while preparing', () => {
    render(
      <TerminalView
        riderId="rider-1"
        sessionToken="tok"
        isOnline={true}
        geoError={null}
        stats={defaultStats}
        activeOrder={mockActiveOrder}
        actionLoading={false}
        onToggleOnline={vi.fn()}
        onStartRiding={vi.fn()}
        onDelivered={vi.fn()}
        onAcceptBroadcast={vi.fn()}
      />
    );

    expect(screen.getByLabelText('Pickup code')).toBeDisabled();
    expect(screen.getByText(/waiting for the restaurant/i)).toBeInTheDocument();
  });
```

Remove `waitFor` from the Testing Library import if no remaining test uses it.

Also add the same `next/navigation` mock to `src/tests/unit/components/TerminalView.batchNav.test.tsx` (it renders real `TerminalView` in `preparing`/`ready` and has no such mock today).

`TerminalView` accepts both `activeOrder` and `activeOrders` (`src/components/rider/TerminalView.tsx:48-49`). The snippets above use `activeOrder` to match the surrounding tests.

- [ ] **Step 6: Run the component tests**

Run: `npx vitest run src/components/rider/PickupCodeEntry.test.tsx src/components/rider/TerminalView.test.tsx src/tests/unit/components/TerminalView.batchNav.test.tsx`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/components/rider/PickupCodeDisplay.tsx src/components/rider/TerminalView.tsx src/app/rider/dashboard/page.tsx src/components/rider/PickupCodeEntry.test.tsx src/components/rider/TerminalView.test.tsx src/tests/unit/components/TerminalView.batchNav.test.tsx
git commit -m "feat: rider enters pickup code instead of reading it"
```

---

## Task 5: Owner UI — show the code, demote manual dispatch

**Files:**
- Modify: `src/components/owner/PickupCodePanel.tsx:40-48`
- Modify: `src/components/owner/OrderCard.tsx:402-421`
- Modify: `src/components/owner/OwnerDashboardClient.tsx:202-226`
- Modify: `src/tests/unit/components/OrderCard.test.tsx:66-110`
- Add/modify: `src/tests/unit/components/PickupCodePanel.test.tsx` (create if absent)

- [ ] **Step 1: Update the owner panel copy**

In `src/components/owner/PickupCodePanel.tsx`, replace lines 40-48 (the whole panel markup) with:

```tsx
    <div
      className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded-2xl"
      data-testid="pickup-code-panel"
    >
      <p className="text-xs font-semibold text-blue-700 uppercase tracking-wider mb-1">
        Pickup Code
      </p>
      <p className="text-3xl font-bold tracking-[0.3em] text-blue-900">{code}</p>
      <p className="text-xs text-blue-600 mt-2">
        Show this code to the rider. The rider enters it in the app to confirm pickup.
      </p>
    </div>
```

- [ ] **Step 2: Demote the owner dispatch button**

In `src/components/owner/OrderCard.tsx`, replace the ready-state dispatch button (lines 402-421) with:

```tsx
              <button
                type="button"
                onClick={() => onDispatch(order.id)}
                disabled={updating}
                title={
                  order.rider_id
                    ? 'Manual dispatch - use only if the rider cannot enter the code'
                    : 'No rider assigned — records a manual dispatch without a rider'
                }
                className="flex-1 flex items-center justify-center gap-2 px-6 py-2.5 bg-white text-gray-700 rounded-xl border border-gray-200 hover:bg-gray-50 text-[10px] font-semibold uppercase tracking-wide btn-press disabled:opacity-50"
              >
                <Truck size={14} /> Manual dispatch
              </button>
```

Add an audit badge for dispatched orders. Immediately after the status badge (search for `statusBadge(order.order_status)` in the card header), add:

```tsx
        {order.order_status === 'out_for_delivery' && order.pickup_otp_verified_at && (
          <span
            className={`px-2 py-0.5 rounded-full text-[8px] font-semibold uppercase tracking-wide border ${
              order.manual_dispatch === false
                ? 'bg-green-50 text-green-600 border-green-200'
                : 'bg-amber-50 text-amber-600 border-amber-200'
            }`}
          >
            {order.manual_dispatch === false ? 'Rider verified' : 'Manual dispatch'}
          </span>
        )}
```

- [ ] **Step 3: Update the dashboard optimistic update and toast**

In `src/components/owner/OwnerDashboardClient.tsx`, replace lines 215-226 with:

```ts
      } else {
        setOrders((prev) => {
          const target = prev.find((o) => o.id === orderId);
          const batchId = target?.batch_id ?? null;
          return prev.map((o) => {
            const inSameBatch = batchId != null && o.batch_id === batchId;
            if (o.id !== orderId && !inSameBatch) return o;
            return {
              ...o,
              order_status: 'out_for_delivery',
              manual_dispatch: true,
              pickup_otp_verified_at: o.pickup_otp_verified_at ?? new Date().toISOString(),
              rider_started_at:
                o.rider_started_at ?? (o.rider_id ? new Date().toISOString() : null),
            } as OrderRecord;
          });
        });
        push(
          result.dispatchedVia === 'owner'
            ? 'Manual dispatch recorded - no rider assigned'
            : 'Manual dispatch recorded with the assigned rider',
          'success'
        );
      }
```

This updates the clicked card and every stop in the same batch (the dispatch RPC moves the whole batch), for both rider-assigned and unassigned orders. `dispatchOrder` only reaches this branch on success, so the optimistic status cannot outrun a failed call.

- [ ] **Step 4: Write/update the owner panel test**

If `src/tests/unit/components/PickupCodePanel.test.tsx` does not exist, create it:

```tsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import PickupCodePanel from '@/components/owner/PickupCodePanel';
import { getOrderPickupCode } from '@/app/actions/ownerActions';

vi.mock('@/app/actions/ownerActions', () => ({
  getOrderPickupCode: vi.fn(),
}));

describe('PickupCodePanel', () => {
  it('shows the code and the rider-entry instruction', async () => {
    vi.mocked(getOrderPickupCode).mockResolvedValue({
      success: true,
      data: { code: '123456' },
    } as never);

    render(<PickupCodePanel orderId="order-1" />);

    expect(await screen.findByText('123456')).toBeInTheDocument();
    expect(
      screen.getByText(/rider enters it in the app/i),
    ).toBeInTheDocument();
  });

  it('renders nothing when the code is closed', async () => {
    vi.mocked(getOrderPickupCode).mockResolvedValue({
      success: true,
      data: { code: null },
    } as never);

    const { container } = render(<PickupCodePanel orderId="order-1" />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container).toBeEmptyDOMElement();
  });
});
```

Also update `src/tests/unit/components/OrderCard.test.tsx`:

1. Change both existing `getByRole('button', { name: /Out for Delivery/i })` queries to `/Manual dispatch/i` (lines 82 and 107).
2. Add the audit badge test:

```tsx
  it('shows the dispatch proof badge', () => {
    const verified = toOrderRecord(
      createMockOrderRow({
        order_status: 'out_for_delivery',
        rider_id: 'rider-uuid-1234',
        manual_dispatch: false,
        pickup_otp_verified_at: new Date().toISOString(),
      })
    );
    const { unmount } = render(
      <OrderCard
        order={verified}
        updating={false}
        onAccept={baseHandlers.onAccept}
        onFoodReady={baseHandlers.onFoodReady}
        onDispatch={vi.fn()}
        onMarkDelivered={vi.fn()}
      />
    );
    expect(screen.getByText('Rider verified')).toBeInTheDocument();
    unmount();

    const manual = toOrderRecord(
      createMockOrderRow({
        order_status: 'out_for_delivery',
        rider_id: null,
        manual_dispatch: true,
        pickup_otp_verified_at: new Date().toISOString(),
      })
    );
    render(
      <OrderCard
        order={manual}
        updating={false}
        onAccept={baseHandlers.onAccept}
        onFoodReady={baseHandlers.onFoodReady}
        onDispatch={vi.fn()}
        onMarkDelivered={vi.fn()}
      />
    );
    expect(screen.getByText('Manual dispatch')).toBeInTheDocument();
  });
```

- [ ] **Step 5: Run the owner tests**

Run: `npx vitest run src/tests/unit/components/PickupCodePanel.test.tsx src/tests/unit/components/OrderCard.test.tsx`

Expected: PASS. If `OrderCard.test.tsx` asserts the old "Out for Delivery" label, update it to "Manual dispatch" in the same step.

- [ ] **Step 6: Commit**

```bash
git add src/components/owner/PickupCodePanel.tsx src/components/owner/OrderCard.tsx src/components/owner/OwnerDashboardClient.tsx src/tests/unit/components/PickupCodePanel.test.tsx src/tests/unit/components/OrderCard.test.tsx
git commit -m "feat: owner shows pickup code; manual dispatch is a fallback"
```

---

## Task 6: Remove the rider reader and update callers

**Files:**
- Modify: `src/app/actions/riderActions.server.ts` (delete `getRiderPickupOtp`)
- Modify: `src/tests/unit/security/vc-2.4-stable-pickup-code.test.ts`
- Modify: `src/tests/integration/cod/owner-lifecycle.test.ts:4,183`
- Modify: `src/tests/integration/trial-polish-behavior.test.ts:4,375,409`
- Modify: `src/tests/integration/lifecycle/full-lifecycle.test.ts:10,240`
- Modify: `docs/ACTIONS.md:104-115`
- Modify: `docs/specs/2026-10-31-trial-polish-SPEC.md` (P-9 section)

- [ ] **Step 1: Rewrite the security test**

Replace `src/tests/unit/security/vc-2.4-stable-pickup-code.test.ts` with a version that proves the rider cannot read the code:

```ts
// @vitest-environment node
/**
 * VC-2.4a — a DB dump must not reveal usable pickup codes: store a keyed hash
 * plus an encrypted copy for the owner panel, never plaintext.
 * VC-2.4b — only the owner can read the code; the rider enters it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { RIDER, ORDER, RESTAURANT } = vi.hoisted(() => ({
  RIDER: '11111111-1111-4111-8111-111111111111',
  ORDER: '22222222-2222-4222-8222-222222222222',
  RESTAURANT: '66666666-6666-4666-8666-666666666666',
}));

const mocks = vi.hoisted(() => ({
  ordersSingle: vi.fn(),
  upsert: vi.fn(),
  codeRowSingle: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/orderRoute', () => ({ ensureOrderRoutePolyline: vi.fn(async () => undefined) }));
vi.mock('@/lib/rateLimit', () => ({ rateLimit: mocks.rateLimit }));
vi.mock('@/lib/auth', () => ({
  verifyAdminSession: vi.fn(async () => ({ success: true })),
  verifyRiderToken: vi.fn(async () => ({ success: true, session: { id: RIDER } })),
  verifyRiderSession: vi.fn(async () => ({ success: true })),
  signRiderSession: vi.fn(async () => 'tok'),
}));
vi.mock('@/lib/validation', () => ({
  isValidUUID: (id: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
  isValidLatLng: () => true,
  getRestoCoordinates: () => ({ lat: 24.79, lng: 85.01 }),
}));
vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
}));

import { verifyRiderPickupCode } from '@/app/actions/riderActions.server';
import { getOrderPickupCode } from '@/app/actions/ownerActions';
import { mintPickupCode } from '@/lib/pickupCode';
import { decryptPickupOtp, hashPickupOtp } from '@/lib/pickupOtp';
import { verifyAdminSession } from '@/lib/auth';

function installFromMock() {
  mocks.from.mockImplementation((table: string) => {
    if (table === 'orders') {
      return {
        select: () => ({ eq: () => ({ single: mocks.ordersSingle }) }),
      } as never;
    }
    if (table === 'order_pickup_codes') {
      const countChain = {
        eq: () => countChain,
        is: () => countChain,
        then: (resolve: (value: { count: number }) => void) => resolve({ count: 0 }),
      };
      return {
        select: (_cols: string, opts?: { head?: boolean }) => {
          if (opts?.head) return countChain;
          return { eq: () => ({ maybeSingle: mocks.codeRowSingle }) };
        },
        upsert: (row: unknown) => mocks.upsert(row),
      } as never;
    }
    throw new Error(`unexpected table: ${table}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.PICKUP_OTP_SECRET = 'test_pickup_otp_secret_32_bytes_long!';
  mocks.rateLimit.mockReturnValue({ allowed: true, remaining: 9 });
  mocks.upsert.mockResolvedValue({ error: null });
  mocks.ordersSingle.mockResolvedValue({
    data: { rider_id: RIDER, order_status: 'ready', restaurant_id: RESTAURANT },
    error: null,
  });
  installFromMock();
});

describe('VC-2.4a pickup code storage', () => {
  it('stores a hash + encrypted copy, never the plaintext code', async () => {
    const res = await mintPickupCode(ORDER, RESTAURANT);
    expect(res.success).toBe(true);

    const row = mocks.upsert.mock.calls[0][0] as {
      order_id: string;
      restaurant_id: string;
      code_hash: string;
      code_enc: string;
      [key: string]: unknown;
    };
    const plaintext = decryptPickupOtp(row.code_enc);

    expect(plaintext).toMatch(/^\d{6}$/);
    expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/i);
    expect(row.code_hash).not.toBe(plaintext);
    expect(row.code).toBeUndefined();
    expect(row.otp_code).toBeUndefined();
    expect(row.plaintext).toBeUndefined();
  });
});

describe('VC-2.4b pickup code access', () => {
  it('does not return the code to an unauthorized owner session', async () => {
    vi.mocked(verifyAdminSession).mockResolvedValueOnce({
      success: false,
      error: 'Unauthorized',
    } as never);

    const res = await getOrderPickupCode(ORDER);
    expect(res.success).toBe(false);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('never returns the code from the rider verification action', async () => {
    mocks.codeRowSingle.mockResolvedValue({
      data: {
        code_hash: hashPickupOtp('123456', ORDER),
        closed_at: null,
        attempts: 0,
        locked_until: null,
      },
      error: null,
    });
    mocks.rpc.mockResolvedValue({
      data: [{ order_id: ORDER, dispatched: true }],
      error: null,
    });

    const res = await verifyRiderPickupCode('rider-tok', ORDER, RIDER, '123456');
    expect(res.success).toBe(true);
    expect(JSON.stringify(res)).not.toContain('123456');
  });
});
```

- [ ] **Step 2: Delete the old reader**

In `src/app/actions/riderActions.server.ts`, delete the entire `getRiderPickupOtp` function (search for `export async function getRiderPickupOtp`; Task 3 shifted its line numbers). Remove `decryptPickupOtp` from the `@/lib/pickupOtp` import because nothing else uses it, then run `npm run lint && npx tsc --noEmit` — expected PASS with no unused-import error.

- [ ] **Step 3: Update the three integration suites**

The old suites assume the rider reads the code and the owner dispatches. Replace those assertions: the owner reads, the rider verifies, and `manual_dispatch` must be `false`. Do not leave a `dispatchOrder` call in the rider-verification test — that would test the manual fallback instead of the new primary path.

**`src/tests/integration/cod/owner-lifecycle.test.ts`**

Change the imports (lines 3-4) to:

```ts
import { acceptOrder, markFoodReady, getOrderPickupCode } from '@/app/actions/ownerActions';
import { acceptOrder as riderAcceptOrder, verifyRiderPickupCode, markOrderAsDeliveredRider } from '@/app/actions/riderActions';
```

Replace lines 182-201 with:

```ts
    // 5. Owner reads the stable pickup code minted at accept
    const read = await getOrderPickupCode(testOrderId as string);
    expect(read.success).toBe(true);
    const code = read.data?.code as string;
    expect(code).toMatch(/^[0-9]{6}$/);

    // 6. Rider enters the code -> out_for_delivery + proof + code closed
    const verifyResult = await verifyRiderPickupCode(
      'mock-rider-token',
      testOrderId as string,
      testRiderId as string,
      code
    );
    expect(verifyResult.success).toBe(true);

    const { data: outForDeliveryOrder } = await supabase
      .from('orders')
      .select('order_status, rider_started_at, pickup_otp_verified_at, manual_dispatch')
      .eq('id', testOrderId as string)
      .single();

    expect(outForDeliveryOrder?.order_status).toBe('out_for_delivery');
    expect(outForDeliveryOrder?.pickup_otp_verified_at).toBeTruthy();
    expect(outForDeliveryOrder?.manual_dispatch).toBe(false);
    expect(outForDeliveryOrder?.rider_started_at).toBeTruthy();
```

Keep the rest of the delivery assertions unchanged.

**`src/tests/integration/trial-polish-behavior.test.ts`**

Change the imports (lines 3-4) to:

```ts
import { updateOperatingHours, ownerConfirmDelivery, getOrderPickupCode } from '@/app/actions/ownerActions';
import { verifyRiderPickupCode } from '@/app/actions/riderActions';
```

Replace the whole describe block at lines 366-413 with:

```ts
  describe('Rider-entered pickup code: owner displays -> rider verifies', () => {
    it('mints on accept -> owner reads -> rider verify sets out_for_delivery + proof and closes code', async () => {
      const riderId = await seedTestRider();
      const orderId = await seedCodOrder({ rider_id: riderId });
      authMocks.verifyRiderToken.mockResolvedValue({ success: true, session: { id: riderId } });

      const mint = await mintPickupCode(orderId, null);
      expect(mint.success).toBe(true);

      const read = await getOrderPickupCode(orderId);
      expect(read.success).toBe(true);
      const code = read.data?.code as string;
      expect(code).toMatch(/^[0-9]{6}$/);

      const { data: codeRow } = await supabase
        .from('order_pickup_codes')
        .select('code_hash, closed_at')
        .eq('order_id', orderId)
        .single();
      expect(codeRow?.code_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(codeRow?.closed_at).toBeNull();

      const verify = await verifyRiderPickupCode(RIDER_TOKEN, orderId, riderId, code);
      expect(verify.success).toBe(true);

      const { data: order } = await supabase
        .from('orders')
        .select('order_status, rider_started_at, pickup_otp_verified_at, manual_dispatch')
        .eq('id', orderId)
        .single();
      expect(order?.order_status).toBe('out_for_delivery');
      expect(order?.pickup_otp_verified_at).toBeTruthy();
      expect(order?.manual_dispatch).toBe(false);

      const { data: closedCodeRow } = await supabase
        .from('order_pickup_codes')
        .select('closed_at, closed_reason')
        .eq('order_id', orderId)
        .single();
      expect(closedCodeRow?.closed_at).toBeTruthy();
      expect(closedCodeRow?.closed_reason).toBe('dispatched');

      // Idempotent: the order is already dispatched with proof, so a retry
      // succeeds without a second RPC dispatch.
      const verifyAgain = await verifyRiderPickupCode(RIDER_TOKEN, orderId, riderId, code);
      expect(verifyAgain.success).toBe(true);
      expect(verifyAgain.data?.alreadyDispatched).toBe(true);
    }, 60000);
  });
```

**`src/tests/integration/lifecycle/full-lifecycle.test.ts`**

Keep `dispatchOrder` in the imports (line 3) — it is still used by the "owner dispatches without a rider" test at lines 191-203. Remove `getRiderPickupOtp` from the rider import (line 10) and add `verifyRiderPickupCode`. Add `getOrderPickupCode` to the owner import on line 3. Add a module-level variable after the fixture ids:

```ts
let pickupCode = '';
```

Replace lines 234-272 (both old tests, through the closing `}, 45000);`) with:

```ts
  it('owner reads the stable pickup code minted at accept', async () => {
    const { data: codeRow } = await supabase
      .from('order_pickup_codes')
      .select('code_hash, code_enc')
      .eq('order_id', orderId as string)
      .single();
    const read = await getOrderPickupCode(orderId as string);
    expect(read.success).toBe(true);
    pickupCode = (read.data?.code as string) ?? '';
    expect(pickupCode).toMatch(/^[0-9]{6}$/);
    expect(codeRow?.code_hash).toMatch(/^[0-9a-f]{64}$/); // VC-2.4a: DB remains hash-only
    expect(codeRow?.code_hash).not.toBe(pickupCode);
  }, 30000);

  it('rider enters the code -> out_for_delivery + proof + code closed', async () => {
    const result = await verifyRiderPickupCode(riderAToken as string, orderId as string, riderAId as string, pickupCode);
    expect(result.success).toBe(true);

    const { data: order } = await supabase
      .from('orders')
      .select('order_status, rider_started_at, pickup_otp_verified_at, manual_dispatch')
      .eq('id', orderId as string)
      .single();
    expect(order?.order_status).toBe('out_for_delivery');
    expect(order?.manual_dispatch).toBe(false);
    expect(order?.pickup_otp_verified_at).toBeTruthy();
    expect(order?.rider_started_at).toBeTruthy();

    const { data: codeRow } = await supabase
      .from('order_pickup_codes')
      .select('closed_at, closed_reason')
      .eq('order_id', orderId as string)
      .single();
    expect(codeRow?.closed_at).toBeTruthy();
    expect(codeRow?.closed_reason).toBe('dispatched');

    // deliver_order requires the rider GPS at the drop location.
    await supabase.from('riders').update({ current_location: { lat: 24.79, lng: 85.01 } }).eq('id', riderAId as string);
  }, 45000);
```

The replaced range includes the old `'owner dispatches -> out_for_delivery + proof + code closed'` test, so do not delete it separately. Integration-level rider-assigned manual dispatch is no longer covered; E2E `admin-manual-dispatch-delivery.spec.ts` and unit `ownerActions.test.ts` retain that coverage.

Use the actual rider token variable already in each suite. Keep the existing delivery assertions.

- [ ] **Step 4: Update `docs/ACTIONS.md`**

First, update the rider action table row at line 52: remove `getRiderPickupOtp`, add `verifyRiderPickupCode`.

Then replace the pickup-code bullets at lines 106-111 with:

```markdown
Pickup code:
- `acceptOrder` calls `mintPickupCode` in [pickupCode.ts](../src/lib/pickupCode.ts): a six-digit code, HMAC-hashed with the order ID, plus an AES-GCM encrypted copy for the owner panel. Active codes are unique per restaurant.
- The owner panel displays the code; the rider app only accepts it. `verifyRiderPickupCode` compares the submitted code to the hash and calls the `verify_pickup_code` RPC, which sets `out_for_delivery`, stamps `pickup_otp_verified_at`, sets `manual_dispatch = false`, and closes the code in one transaction.
- Wrong codes increment `order_pickup_codes.attempts`; after `PICKUP_CODE_MAX_ATTEMPTS` the row locks for `PICKUP_CODE_LOCKOUT_SECONDS`.
- `dispatchOrder` remains the audited manual fallback (`manual_dispatch = true`) for a rider who cannot enter the code. Cancellation closes the code via `closePickupCode`; the dispatch RPC closes it itself.
- Delivery actions refuse rows without `pickup_otp_verified_at`; `ownerConfirmDelivery` also refuses without it.
- The admin forced transition still stamps the same proof with an audit note.
```

Also update the status table row for `ready`: dispatch is `verifyRiderPickupCode` or the manual `dispatchOrder`.

- [ ] **Step 5: Update the spec direction**

This is a section rewrite, not a one-line note. In `docs/specs/2026-10-31-trial-polish-SPEC.md`:

1. Summary row (line 18): change Workstream D to `Stable owner-displayed code; rider enters it; server verifies; manual dispatch is an audited fallback`.
2. Decision item 5 (lines 30-34): replace the visual-handshake decision with:

```markdown
5. **P-9:** owner-displayed pickup code (superseded 2026-11-06). Owner accepts the order and a
   stable 6-digit code is minted (`order_pickup_codes`). The owner panel displays it; the rider
   app only accepts it. The rider types the code, the server compares the hash and calls
   `verify_pickup_code`, which dispatches atomically. The owner's "Manual dispatch" action is an
   audited fallback (`manual_dispatch = true`), not the primary path.
```

3. Replace the whole Workstream D "As-built" block (lines 191-219) with:

```markdown
## 7. Workstream D - P-9 rider-entered pickup code

### As-built (rider-entered code, 2026-11-06)

**Server contract**
- `order_pickup_codes` table: minted at owner-accept (`acceptOrder`), with a lazy self-healing mint at dispatch if missing; stores `code_hash` (HMAC-SHA256 with the order id) + `code_enc` (AES-GCM sealed copy), plus `attempts` / `locked_until`; `closed_at` / `closed_reason` set at dispatch or cancel.
- `getOrderPickupCode(orderId)` - owner-gated read; decrypts `code_enc` and returns the 6-digit plaintext. The rider has no reader.
- `verifyRiderPickupCode(sessionToken, orderId, riderId, code)` - rider-gated; ownership + status + lockout checks, hash comparison, then the `verify_pickup_code` RPC.
- `verify_pickup_code(p_order_id, p_rider_id)` - atomic Postgres RPC (single and batched stops): refuses closed/locked codes, sets `order_status = 'out_for_delivery'`, writes `pickup_otp_verified_at` + `rider_started_at`, sets `manual_dispatch = false`, and closes open code rows (`closed_reason = 'dispatched'`, `closed_by = 'rider'`).
- `dispatch_pickup_order` remains the owner manual fallback and records `manual_dispatch = true`.

**UI**
- **Owner card:** displays the code; the primary action is "Manual dispatch" (audited fallback) and the card shows a `Rider verified` / `Manual dispatch` badge after dispatch.
- **Rider card:** entry form only while `preparing` / `ready`; no code is rendered. The form is disabled until `ready` and refreshes the dashboard after success.
- Batch: each stop has its own entry form; one valid code dispatches every ready stop.

**Acceptance (as-built)**
- **AC-D1** Code minted at accept; only the owner card displays it.
- **AC-D2** Rider entry dispatches atomically, stamps proof, sets `manual_dispatch = false`, and closes the code.
- **AC-D3** DB stores only hash + sealed copy; plaintext never persisted (VC-2.4a holds).
- **AC-D4** Wrong rider / non-ready order / closed or locked code is refused.
- **AC-D5** Owner manual dispatch still works as an audited fallback (`manual_dispatch = true`).
```

4. Remove the `getRiderPickupOtp` contract line (line 201) and replace it with `verifyRiderPickupCode` + `getOrderPickupCode` as above.
5. Risk item 4 (line 251): replace "rider code visibility is inherent" with `The rider can no longer read the code; exposure is limited to the owner session and the rider's submitted input.`

- [ ] **Step 6: Prove the reader is gone**

Run: `rg "getRiderPickupOtp" src docs/ACTIONS.md docs/specs`

Expected: no output. (`docs/ACTIONS.md` line 52 and the spec Workstream D block are the last two references. Do not include `docs/plans` in this gate; the plan intentionally mentions the old name.)

- [ ] **Step 7: Run the affected tests**

Run: `npx vitest run src/tests/unit/security/vc-2.4-stable-pickup-code.test.ts src/tests/unit/actions/verifyRiderPickupCode.test.ts src/tests/unit/lib/pickupCode.test.ts src/components/rider/PickupCodeEntry.test.tsx src/components/rider/TerminalView.test.tsx`

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/app/actions/riderActions.server.ts src/tests/unit/security/vc-2.4-stable-pickup-code.test.ts src/tests/integration/cod/owner-lifecycle.test.ts src/tests/integration/trial-polish-behavior.test.ts src/tests/integration/lifecycle/full-lifecycle.test.ts docs/ACTIONS.md docs/specs/2026-10-31-trial-polish-SPEC.md
git commit -m "refactor: remove rider pickup code reader"
```

---

## Task 7: E2E — rider enters the code from the owner screen

**Files:**
- Modify: `src/tests/e2e/order-lifecycle-hardening.spec.ts:134-195`
- Modify: `src/tests/e2e/batch-posthoc-merge.spec.ts:400-415` (keep the setup at 375-398)
- Modify: `src/tests/e2e/admin-manual-dispatch-delivery.spec.ts:109-147`
- Modify: `src/tests/e2e/search-offline-fixes.spec.ts:193-196`
- Check: `src/tests/e2e/owner-rider-smoke.spec.ts` for the old dispatch label

- [ ] **Step 1: Rewrite the lifecycle pickup test**

Keep the existing setup at lines 134-146 only (seed order, mint rider token, rider cookie, `openRiderDashboard(page)`, admin page/cookie, `ownerCard = adminPage.locator('.glass-card', { hasText: ... })`). Replace lines 147-195, starting at the Accept click, with:

```ts
    await ownerCard.getByRole('button', { name: /Accept/ }).click();
    await expect(ownerCard.getByText('Pickup Code')).toBeVisible({ timeout: 20000 });
    const ownerCode = (
      await ownerCard.locator('p').filter({ hasText: /^\d{6}$/ }).first().innerText()
    ).trim();
    expect(ownerCode).toMatch(/^\d{6}$/);

    await ownerCard.getByRole('button', { name: /Food Ready/ }).click();
    await expect.poll(async () => {
      const { data } = await supabase
        .from('orders')
        .select('order_status')
        .eq('id', orderId)
        .single();
      return data?.order_status;
    }, { timeout: 20000 }).toBe('ready');

    // The rider sees an entry box, never the code.
    await expect(page.locator('button:has-text("Arrived at restaurant")')).toHaveCount(0);
    const input = page.getByLabel('Pickup code');
    await expect(input).toBeEnabled({ timeout: 30000 });
    await expect(page.getByText(ownerCode, { exact: false })).toHaveCount(0);

    await input.fill('000000');
    await page.getByRole('button', { name: /confirm pickup/i }).click();
    await expect(page.getByRole('alert')).toContainText(/incorrect/i);

    await input.fill(ownerCode);
    await page.getByRole('button', { name: /confirm pickup/i }).click();

    await expect.poll(async () => {
      const { data } = await supabase
        .from('orders')
        .select('order_status, pickup_otp_verified_at, manual_dispatch, rider_started_at')
        .eq('id', orderId)
        .single();
      return data;
    }, { timeout: 20000 }).toMatchObject({
      order_status: 'out_for_delivery',
      manual_dispatch: false,
    });

    const { data: orderRow } = await supabase
      .from('orders')
      .select('pickup_otp_verified_at, rider_started_at')
      .eq('id', orderId)
      .single();
    expect(orderRow?.pickup_otp_verified_at).toBeTruthy();
    expect(orderRow?.rider_started_at).toBeTruthy();

    const { data: codeRow } = await supabase
      .from('order_pickup_codes')
      .select('closed_at, closed_reason, closed_by')
      .eq('order_id', orderId)
      .single();
    expect(codeRow?.closed_at).toBeTruthy();
    expect(codeRow?.closed_reason).toBe('dispatched');
    expect(codeRow?.closed_by).toBe('rider');
```

- [ ] **Step 2: Update the batch test**

In `src/tests/e2e/batch-posthoc-merge.spec.ts`, keep the setup and retired-control assertions at lines 375-398 (including `ownerDialogs`, `ownerPage`, `stopCard`, rider reload, and the old-control count checks). Replace only lines 400-415 (the `Out for Delivery` click, the `ownerDialogs` assertion, and the old poll) with:

```ts
      expect(ownerDialogs).toEqual([]);
      const codePanel = stopCard.getByTestId('pickup-code-panel');
      await expect(codePanel).toBeVisible({ timeout: 20000 });
      const batchCode = (
        await codePanel.locator('p').filter({ hasText: /^\d{6}$/ }).first().innerText()
      ).trim();
      expect(batchCode).toMatch(/^\d{6}$/);

      // Scope to M1A's stop: each batch stop has its own order-bound code.
      const m1aStop = riderPage.getByTestId(`rider-stop-${orderIds.M1A}`);
      await m1aStop.getByLabel('Pickup code').fill(batchCode);
      await m1aStop.getByRole('button', { name: /confirm pickup/i }).click();

      await expect
        .poll(async () => {
          const { data } = await supabase
            .from('orders')
            .select('id, order_status')
            .in('id', [orderIds.M1A, orderIds.M1B]);
          return data?.every((row) => row.order_status === 'out_for_delivery');
        }, { timeout: 20000 })
        .toBe(true);
```

- [ ] **Step 3: Update the manual-dispatch specs**

In `src/tests/e2e/admin-manual-dispatch-delivery.spec.ts` and `src/tests/e2e/search-offline-fixes.spec.ts`, change the button selector from:

```ts
card.getByRole('button', { name: /Out for Delivery/ })
```

to:

```ts
card.getByRole('button', { name: /Manual dispatch/ })
```

Keep the assertion that `manual_dispatch_note` matches `/owner dispatch: visual pickup code confirmed/i`; the manual RPC is unchanged.

Before committing, find any other old-label use:

Run: `rg "Out for Delivery" src/tests/e2e`

Expected: only this plan's historical notes; update any live selector to `/Manual dispatch/`.

- [ ] **Step 4: Run the smoke suite**

Run: `npm run test:e2e:smoke`

Expected: PASS (6 specs / 15 tests). If `owner-rider-smoke.spec.ts` hits the changed label, update it with the same selector change.

- [ ] **Step 5: Run the changed E2E specs individually**

Run: `npx playwright test src/tests/e2e/order-lifecycle-hardening.spec.ts src/tests/e2e/batch-posthoc-merge.spec.ts src/tests/e2e/admin-manual-dispatch-delivery.spec.ts src/tests/e2e/search-offline-fixes.spec.ts --workers=1`

Expected: PASS. `search-offline-fixes.spec.ts` is not in the smoke config, so this command is the only place it runs.

- [ ] **Step 6: Commit**

```bash
git add src/tests/e2e/order-lifecycle-hardening.spec.ts src/tests/e2e/batch-posthoc-merge.spec.ts src/tests/e2e/admin-manual-dispatch-delivery.spec.ts src/tests/e2e/search-offline-fixes.spec.ts
git commit -m "test: cover rider-entered pickup code end to end"
```

---

## Task 8: Full verification and rollout notes

This task runs the engineering gates. Goal completion is decided by the GVC table above, not by these commands passing.

**Files:** none (verification only)

- [ ] **Step 1: Targeted unit + component suite**

Run: `npx vitest run src/tests/unit/actions/verifyRiderPickupCode.test.ts src/tests/unit/security/vc-2.4-stable-pickup-code.test.ts src/tests/unit/lib/pickupCode.test.ts src/components/rider/PickupCodeEntry.test.tsx src/components/rider/TerminalView.test.tsx src/tests/unit/components/PickupCodePanel.test.tsx`

Expected: PASS.

- [ ] **Step 2: Static gates and types**

Run: `npm run lint && npx tsc --noEmit && npm run verify:static`

Expected: PASS.

- [ ] **Step 3: Build**

Run: `npm run build`

Expected: PASS.

- [ ] **Step 4: Full unit suite**

Run: `npm run test`

Expected: PASS (~2,650 tests). If the only failures are old tests that still reference `getRiderPickupOtp`, fix them with the Task 6 pattern; do not skip them.

- [ ] **Step 5: Integration suite**

Run: `npm run test:integration`

Expected: PASS, including the new `rider-entered-pickup.live.test.ts`. If the test DB is not configured, record that explicitly; do not claim a pass.

- [ ] **Step 6: Smoke E2E**

Run: `npm run test:e2e:smoke`

Expected: PASS (6 specs / 15 tests).

- [ ] **Step 7: Full pre-deploy gate**

Run: `npm run verify:predeploy`

Expected: PASS. This is the AGENTS Tier 4 gate (lint, unit, build, full Playwright). If time is constrained, run at minimum the four changed specs from Task 7 Step 5 plus `npx playwright test` for the full suite; do not claim a pass without the run.

- [ ] **Step 8: Commit any remaining test fixes**

Stage only the files shown by `git status --short` (the exact Task 1-7 paths). Never use `git add -A`.

```bash
git status --short
git add <explicit paths from the status output>
git commit -m "test: align remaining pickup code coverage with rider entry"
```

---

## Rollout

1. Apply `20261106000000_rider_entered_pickup_otp.sql` to the target Supabase before deploying the app. It is additive: old app code keeps working because `dispatch_pickup_order` and the old columns are untouched.
2. Pre-check legacy `awaiting_pickup_otp` rows:
   ```sql
   SELECT count(*) FROM public.orders WHERE order_status = 'awaiting_pickup_otp';
   ```
   Expected `0`. If any exist, resolve them with the admin transition (`updateOrderStatus` to `ready` or `cancelled`) before deploy; the new rider UI does not render an entry form for that status and the action/RPC reject it.
3. Deploy the app (owner + rider UI together). A stale rider bundle that still calls the removed `getRiderPickupOtp` will fail on the missing server action and stay on "Retrying..." until a hard reload; tell riders to reload after the deploy. Confirm whether `CAPACITOR_SERVER_URL` / `ELECTRON_SERVER_URL` point at the deployed server; if a shell bundles the web assets, rebuild it.
4. Existing open codes have `attempts = 0` and `locked_until = NULL`, so they work immediately.
5. Orders accepted before the deploy but missing a code row are healed by the owner panel's first poll (`getOrderPickupCode` self-heal).
6. Manual dispatch remains available throughout; it sets `manual_dispatch = true` and the existing audit note.

**Rollback:** revert the app commit; the migration is additive and safe to leave in place. Restoring `getRiderPickupOtp` is not necessary because no data is lost; the owner can still dispatch manually.

## Phase 2 (not in this plan)

- Full-screen "Pickup Board" for a kitchen tablet/TV, showing order token + code in large type.
- Print the code on the KOT / expo copy via the existing print path. Do not print it on the customer receipt or bag label; that would leak the code beyond the counter.
- Optional QR scan using the same hash (`scan_text` equivalent) as a faster alternative to typing.
- Unify batch codes so a batch shows one code instead of one per order.
- Push the owner a "rider verified pickup" notification; never push the code itself.

## Self-review

**Spec coverage**
- Owner shows, rider enters: Task 4 + Task 5.
- Server verifies and atomically dispatches: Task 1 + Task 3.
- Wrong attempts + lockout: Task 1 + Task 2 + Task 3.
- Batch: Task 1 + Task 2.
- Manual fallback audit: Task 5.
- Rider never sees the code: Task 4 + Task 6.
- Return OTP untouched: no task modifies `returnOtpActions.ts` or `otpIssuer.ts`.

**Placeholder scan:** every implementation step contains actual code or an exact command. The only bracketed items are the two references in the source links, which are URLs, not placeholders.

**Type consistency:** `verifyRiderPickupCode(sessionToken, orderId, riderId, code)` is used consistently in Tasks 3, 4, 6, and 8. `verify_pickup_code(p_order_id, p_rider_id)` and `record_pickup_code_failure(p_order_id, p_max_attempts, p_lockout_seconds)` match the migration, the types, and the action. `PICKUP_CODE_MAX_ATTEMPTS` / `PICKUP_CODE_LOCKOUT_SECONDS` are defined once and imported by the action.
