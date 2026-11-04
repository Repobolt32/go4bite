# I-2 — Webhook Ledger: Never Drop Failed Events — Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development or executing-plans. Steps are checkboxes.

**Goal:** A Razorpay webhook whose handler fails (5xx) must be reprocessed on provider retry or cron replay, not permanently acked as a duplicate.

**Architecture:** Add a status lifecycle to `webhook_events` (`processing | processed | failed` + `attempts`, `last_error`, `processed_at`, `updated_at`, `payload`). The claim RPC returns `claimed | reclaim | in_flight | duplicate`: duplicate is only ack-able when `processed`; `failed` and stale-`processing` rows are reclaimed and the handler re-runs. `finalize_webhook_event` records the outcome. A `*/10` cron replays stale/failed events from the stored payload.

**Current state (verified):** claim inserts before the handler runs and treats every existing id as duplicate (`src/lib/webhookEventLedger.ts:17-35`, RPC in `supabase/migrations/20261020000000_webhook_event_ledger.sql`); route acks duplicates at `src/app/api/webhook/razorpay/route.ts:73-80`; handlers `handlePaymentCaptured/Failed/RefundEvent` live in the same route file; no handler-500-then-retry test exists; existing harnesses `src/tests/unit/api/webhook/razorpay/route.test.ts` and `src/tests/unit/security/vc-3.4-webhook-replay.test.ts` mock the ledger RPC.

**Non-goals:** no handler-state redesign; no retention purge; no tenant-key change; malformed-payload (400) stays terminal.

## Decisions (settled)

- **Ack rule:** `200 {duplicate:true}` only for `status='processed'`. Fresh `processing` (concurrent run) → `503` so Razorpay retries later; the conditional UPDATE serializes claimers, so the handler never runs twice concurrently.
- **Reclaim:** `failed` rows, or `processing` older than 10 minutes (crashed process).
- **Outcome:** handler `>=500` → `failed` + 5xx; handler `200/400` → `processed` (400 is terminal).
- **Storage:** full parsed webhook body stored as `payload JSONB` at claim, so the sweep can replay without provider calls.
- **Legacy rows:** `ADD COLUMN status ... DEFAULT 'processed'` backfills them as processed; no manual UPDATE.

## Task 1 — Migration + types

**Files:** create `supabase/migrations/20261101000001_webhook_event_status_lifecycle.sql`; append to `scripts/apply_migrations.mjs`; append types in `src/types/database.types.ts`.

```sql
-- I-2: webhook ledger must not permanently drop failed events.
ALTER TABLE public.webhook_events
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'processed'
    CHECK (status IN ('processing','processed','failed')),
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS payload JSONB;

CREATE INDEX IF NOT EXISTS idx_webhook_events_stage
  ON public.webhook_events (status, updated_at);

DROP FUNCTION IF EXISTS public.claim_webhook_event(TEXT,TEXT);

CREATE OR REPLACE FUNCTION public.claim_webhook_event(
  p_event_id TEXT, p_event_type TEXT, p_payload JSONB DEFAULT NULL
) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_status TEXT;
BEGIN
  IF p_event_id IS NULL OR length(p_event_id) = 0 THEN RETURN 'claimed'; END IF;

  UPDATE public.webhook_events
     SET status = 'processing', attempts = attempts + 1, updated_at = now(), last_error = NULL
   WHERE event_id = p_event_id
     AND (status = 'failed'
          OR (status = 'processing' AND updated_at < now() - interval '10 minutes'));
  IF FOUND THEN RETURN 'reclaim'; END IF;

  INSERT INTO public.webhook_events (event_id, event_type, payload, status)
       VALUES (p_event_id, p_event_type, p_payload, 'processing')
       ON CONFLICT (event_id) DO NOTHING;
  IF FOUND THEN RETURN 'claimed'; END IF;

  SELECT status INTO v_status FROM public.webhook_events WHERE event_id = p_event_id;
  RETURN CASE v_status WHEN 'processed' THEN 'duplicate' ELSE 'in_flight' END;
END; $$;

CREATE OR REPLACE FUNCTION public.finalize_webhook_event(
  p_event_id TEXT, p_status TEXT, p_last_error TEXT DEFAULT NULL
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('processed','failed') THEN RETURN FALSE; END IF;
  UPDATE public.webhook_events
     SET status = p_status,
         processed_at = CASE WHEN p_status = 'processed' THEN now() ELSE processed_at END,
         last_error   = CASE WHEN p_status = 'failed' THEN left(p_last_error, 500) ELSE NULL END,
         updated_at   = now()
   WHERE event_id = p_event_id AND status IN ('processing','failed');
  RETURN FOUND;
END; $$;

REVOKE ALL ON FUNCTION public.claim_webhook_event(TEXT,TEXT,JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_webhook_event(TEXT,TEXT,TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_webhook_event(TEXT,TEXT,JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_webhook_event(TEXT,TEXT,TEXT) TO service_role;
```

Types (`src/types/database.types.ts`): `claim_webhook_event` Args `{ p_event_id: string; p_event_type: string; p_payload?: Json | null }` Returns `string`; add `finalize_webhook_event` Args `{ p_event_id: string; p_status: string; p_last_error?: string | null }` Returns `boolean`; add the six columns to `webhook_events` Row/Insert/Update.

Done when: `npm run lint` passes. (No string-assert test on the SQL — the Task 4 DB test proves the RPC behavior.)

## Task 2 — Ledger lib + route

**Files:** rewrite `src/lib/webhookEventLedger.ts`; create `src/lib/webhookHandlers.ts` (move the three handlers + the route switch as `processRazorpayEvent(event): Promise<number>` returning the same status numbers); modify `src/app/api/webhook/razorpay/route.ts`.

`webhookEventLedger.ts`:

```ts
export type WebhookClaim = 'claimed' | 'reclaim' | 'in_flight' | 'duplicate' | 'unavailable';

export function toWebhookClaim(value: unknown): WebhookClaim {
  if (value === 'claimed' || value === 'reclaim' || value === 'in_flight' || value === 'duplicate') return value;
  return 'unavailable';
}

export async function claimWebhookEvent(eventId: string, eventType: string, payload?: unknown): Promise<WebhookClaim> {
  try {
    const { data, error } = await supabaseAdmin.rpc('claim_webhook_event', {
      p_event_id: eventId, p_event_type: eventType, p_payload: (payload ?? null) as Json,
    });
    if (error) { logger.error(`[Webhook] ledger write failed for ${eventId}:`, error); return 'unavailable'; }
    return toWebhookClaim(data);
  } catch (err) { logger.error(`[Webhook] ledger unavailable for ${eventId}:`, err); return 'unavailable'; }
}

export async function finalizeWebhookEvent(eventId: string, status: 'processed' | 'failed', lastError?: string): Promise<boolean> {
  try {
    const { data, error } = await supabaseAdmin.rpc('finalize_webhook_event', {
      p_event_id: eventId, p_status: status, p_last_error: lastError ?? null,
    });
    if (error) { logger.error(`[Webhook] ledger finalize failed for ${eventId}:`, error); return false; }
    return data === true;
  } catch (err) { logger.error(`[Webhook] ledger finalize threw for ${eventId}:`, err); return false; }
}
```

Route claim/dispatch section (replaces lines ~62-143; handler bodies move verbatim to `webhookHandlers.ts`):

```ts
const eventId = req.headers.get("x-razorpay-event-id");
if (!eventId) return NextResponse.json({ error: "Missing x-razorpay-event-id header" }, { status: 400 });

const claim = await claimWebhookEvent(eventId, event.event, event);
if (claim === "duplicate") return NextResponse.json({ received: true, duplicate: true });
if (claim === "in_flight") {
  return NextResponse.json({ received: true, duplicate: true, in_flight: true }, { status: 503 });
}
if (claim === "unavailable") {
  return NextResponse.json({ error: "Webhook ledger unavailable" }, { status: 500 });
}

try {
  const handlerStatus = await processRazorpayEvent(event);
  if (handlerStatus >= 500) {
    await finalizeWebhookEvent(eventId, "failed", `handler exited ${handlerStatus}`);
    return NextResponse.json({ error: "Webhook processing failed" }, { status: handlerStatus });
  }
  await finalizeWebhookEvent(eventId, "processed");
  return NextResponse.json({ received: true }, { status: handlerStatus });
} catch (err) {
  logger.error("[Webhook] Internal error:", err);
  await finalizeWebhookEvent(eventId, "failed", err instanceof Error ? err.message : "handler error");
  return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
}
```

The webhook route's JSON.parse result gets a runtime guard (`if (!event || typeof event.event !== 'string') return 400 Malformed JSON`) before narrowing to the handler event type. Existing route tests must stay green (their ledger mocks switch from boolean to the new strings — update the mock values only).

Done when: `npx vitest run src/tests/unit/api/webhook/razorpay/route.test.ts src/tests/unit/security/vc-3.4-webhook-replay.test.ts` passes.

## Task 3 — Replay sweep

**Files:** create `src/lib/webhookReplay.ts`, `src/app/api/cron/reconcile-webhook-events/route.ts`; add the cron to `vercel.json`; extend `scripts/verify-scheduler.mjs` if its expected-path list is closed (`npm run verify:scheduler` tells you).

`webhookReplay.ts` — select `event_id, payload` from `webhook_events` where `status in ('processing','failed')`, `updated_at < now-15min` (app-computed ISO), `attempts < 25`, `payload not null`, oldest first, limit 25; for each row call `processRazorpayEvent(payload)`, then `finalizeWebhookEvent(id, status >= 500 ? 'failed' : 'processed', ...)`; return `{ replayed, ok, failed }`.

Cron route mirrors `src/app/api/cron/reconcile-payments/route.ts`: `checkCronAuth` + `recordCronHeartbeat('reconcile-webhook-events', ...)`, 500 on sweep error. `vercel.json`: `{ "path": "/api/cron/reconcile-webhook-events", "schedule": "*/10 * * * *" }`.

Done when: `npx vitest run src/tests/unit/api/cron` green + `npm run verify:scheduler` green.

## Task 4 — Tests (only what proves the bug)

**`route.test.ts` additions (3 tests, reuse existing helpers/mocks):**

1. Retry-after-500: first delivery `claim → 'claimed'`, handler DB error → `500` + `finalize_webhook_event` called with `p_status:'failed'`; same event id retry `claim → 'reclaim'` → handler runs again → `200` + finalize `'processed'`. **This test fails on today's code — that's the proof.**
2. Duplicate ack only for `processed`: `claim → 'duplicate'` → `200 {duplicate:true}`, handler never runs.
3. `claim → 'in_flight'` → `503`, handler never runs.

Update the two replay suites' claim mock values (`true/false` → `'claimed'/'duplicate'`).

**New `src/tests/integration/webhook-ledger.test.ts`** (DB-gated, one `it` + one anon-denial case, ~40 lines): claim → `'claimed'`; immediate re-claim → `'in_flight'`; backdate `updated_at` 11 min → `'reclaim'`; finalize `processed` → re-claim `'duplicate'`; failed + finalize → reclaim works; anon cannot select or execute. Clean up test rows via the `evt_int_*` prefix. Reuse the integration suite's existing `isDBConfigured` helper — find it in `src/tests/integration/`.

**`src/tests/unit/api/cron/reconcile-webhook-events.test.ts`:** two stale rows replayed with stored payloads and finalized; `payload: null` row skipped; query error → heartbeat `error` + HTTP 500 (mock `supabaseAdmin`, `processRazorpayEvent`, `finalizeWebhookEvent`, `checkCronAuth`, `recordCronHeartbeat`).

## Task 5 — Verify

- `npm run lint && npx vitest run src/tests/unit/api/webhook src/tests/unit/api/cron src/tests/unit/security/vc-3.4-webhook-replay.test.ts`
- `npm run build`
- Before commit (it's a money path): `npm run test && npm run verify:static`

## Deploy

Migration first, then code (route always sends `p_payload`). Rollback = revert code; columns are inert. Follow-ups, not this plan: purge `processed` rows >90 days with the existing retention cron; tenant-scoped `(restaurant_id, event_id)` later; `payment.failed` missing `count===0` ack path (separate).
