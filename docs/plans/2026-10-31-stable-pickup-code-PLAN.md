# Stable Pickup Code — Owner/Rider Visual Handshake — Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development or executing-plans. Steps are checkboxes.

**Goal:** Owner accepts an order → one stable 6-digit pickup code per order; owner's card and the accepted rider's card both display it; rider says it aloud, owner eye-checks, owner taps Out for Delivery → order goes straight to `out_for_delivery` and the code closes. The `awaiting_pickup_otp` verify path and "Arrived at restaurant" step are removed.

**Architecture:** New `order_pickup_codes` table (one row per order, sealed code + hash, closed on dispatch/cancel — retained for audit). Code is minted inside `acceptOrder`. `dispatchOrder` becomes an owner-driven atomic RPC for both rider-assigned and riderless orders. Old OTP verify actions, arrival action, and their UI/tests are deleted; the return-handback OTP (`order_return_otps`) is untouched. This supersedes the P-9 display direction (rider-shows/owner-verifies): now both cards show the code and only the owner taps.

**Security truth (acceptance):** this is a visual handshake, not verification. The server records that the owner tapped dispatch; the code proves nothing about which rider came. Show the code only in authenticated app UI — never in push payloads (existing `riderPush.ts` sends no code; keep it that way). No new typing/attempts/lockout logic.

**Current state (verified):** code minted at dispatch/arrival, not accept (`src/lib/otpIssuer.ts:13` called from `ownerActions.ts:195-374` and `riderActions.server.ts:543`); TTL 180s, rotated on expiry, deleted on verify (`src/lib/pickupOtp.ts`, `riderActions.server.ts:623-721`); owner verifies via `PickupOtpPanel.tsx`; rider displays via `PickupCodeDisplay.tsx`; `VALID_ORDER_TRANSITIONS` includes `ready → awaiting_pickup_otp` (`adminActions.ts:32-44`); rider "Arrived at restaurant" button in `TerminalView.tsx:210`; `dispatchOrder` riderless path already stamps `pickup_otp_verified_at` + note (`ownerActions.ts:218-245`); `deliver_order` RPC requires `pickup_otp_verified_at IS NOT NULL`.

## Decisions (settled)

- **Code on the ring before accept? No.** Ring stays code-free (also keeps push payloads clean); the code appears on the rider card immediately after accept. The code only matters at the counter anyway.
- **Keep the row after dispatch? Yes** — `closed_at`/`closed_reason`/`closed_by` is the audit record. No delete. `order_pickup_codes` is unique per order (`order_id` PK), so different orders always have their own row; collision on the 6-digit value is checked against active codes at mint.
- **Expiry? None.** The code is stable from accept until dispatch or cancel. No rotation, no countdown UI.
- **Audit fields?** On the code row: `closed_at`, `closed_reason ('dispatched'|'cancelled')`, `closed_by`. On the order: reuse existing `pickup_otp_verified_at`, `manual_dispatch`, `manual_dispatch_note` — no new order columns.
- **Legacy in-flight orders:** keep `awaiting_pickup_otp` legal in the DB CHECK and in `ALLOWED_ORDER_STATUSES`; remove only the ability to enter it (`ready → awaiting_pickup_otp` transition gone; `markArrivedAtRestaurant` deleted). Keep the admin-only escape `awaiting_pickup_otp → [out_for_delivery, cancelled]` so rows stuck at deploy can be released. A follow-up migration drops the status from the CHECK once drained (needs explicit confirmation).
- **Dispatch state:** only from `ready` (unchanged precondition). Both rider-assigned and riderless go straight to `out_for_delivery`. `markFoodReady` is unchanged.

## Task 1 — Migration: table + atomic dispatch RPC

**Files:** create `supabase/migrations/20261101000002_order_pickup_codes.sql`; append to `scripts/apply_migrations.mjs`; append types in `src/types/database.types.ts`.

```sql
-- Stable visual pickup code, minted at owner accept, closed at dispatch/cancel.
CREATE TABLE IF NOT EXISTS public.order_pickup_codes (
  order_id      UUID PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  restaurant_id UUID REFERENCES public.restaurants(id),
  code_hash     TEXT NOT NULL,
  code_enc      TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at     TIMESTAMPTZ,
  closed_reason TEXT CHECK (closed_reason IN ('dispatched','cancelled')),
  closed_by     TEXT
);

CREATE INDEX IF NOT EXISTS idx_order_pickup_codes_active
  ON public.order_pickup_codes (restaurant_id) WHERE closed_at IS NULL;

ALTER TABLE public.order_pickup_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_pickup_codes FROM PUBLIC, anon, authenticated;

-- Status + pickup proof + code close in one transaction (no partial/double dispatch).
CREATE OR REPLACE FUNCTION public.dispatch_pickup_order(
  p_order_ids UUID[], p_dispatched_by TEXT DEFAULT 'owner'
) RETURNS TABLE (order_id UUID, dispatched BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  RETURN QUERY
  WITH upd AS (
    UPDATE public.orders o
       SET order_status = 'out_for_delivery',
           pickup_otp_verified_at = now(),
           rider_started_at = CASE WHEN o.rider_id IS NOT NULL
                                   THEN COALESCE(o.rider_started_at, now())
                                   ELSE o.rider_started_at END,
           manual_dispatch = true,
           manual_dispatch_note = 'Owner dispatch: visual pickup code confirmed'
     WHERE o.id = ANY(p_order_ids) AND o.order_status = 'ready'
    RETURNING o.id
  ), closed AS (
    UPDATE public.order_pickup_codes c
       SET closed_at = now(), closed_reason = 'dispatched', closed_by = p_dispatched_by
     WHERE c.order_id IN (SELECT id FROM upd) AND c.closed_at IS NULL
    RETURNING c.order_id
  )
  SELECT p.id, EXISTS (SELECT 1 FROM upd u WHERE u.id = p.id)
    FROM unnest(p_order_ids) AS p(id);
END; $$;

REVOKE ALL ON FUNCTION public.dispatch_pickup_order(UUID[], TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_pickup_order(UUID[], TEXT) TO service_role;
```

Types: `order_pickup_codes` Row/Insert/Update + `dispatch_pickup_order` Args/Returns.

Done when: `npm run lint` passes.

## Task 2 — Library: mint + read actions

**Files:** create `src/lib/pickupCode.ts`; modify `src/lib/otpIssuer.ts` (delete `issuePickupOtpForOrder`, keep `ensureReturnOtp`).

`pickupCode.ts` reuses `generateOtpCode`, `hashPickupOtp`, `encryptPickupOtp`, `decryptPickupOtp` from `src/lib/pickupOtp.ts` (leave that file's exports alone; the return-handback flow still uses them).

```ts
export async function mintPickupCode(
  orderId: string,
  restaurantId: string | null,
): Promise<{ success: boolean; error?: string }> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateOtpCode();
    const code_hash = hashPickupOtp(code, orderId);
    const { count } = await supabaseAdmin
      .from('order_pickup_codes')
      .select('order_id', { count: 'exact', head: true })
      .eq('restaurant_id', restaurantId)
      .is('closed_at', null)
      .eq('code_hash', code_hash);
    if ((count ?? 0) > 0) continue;
    const { error } = await supabaseAdmin.from('order_pickup_codes').upsert(
      { order_id: orderId, restaurant_id: restaurantId, code_hash, code_enc: encryptPickupOtp(code) },
      { onConflict: 'order_id', ignoreDuplicates: true },
    );
    return error ? { success: false, error: error.message } : { success: true };
  }
  return { success: false, error: 'Could not allocate a unique pickup code' };
}

export async function closePickupCode(orderId: string, reason: 'cancelled', closedBy: string): Promise<void> // best-effort update WHERE order_id AND closed_at IS NULL
```

Readers (reuse the existing action names, same session-gate style, re-sourced from `order_pickup_codes`):
- `getOrderPickupOtp(orderId)` (admin session) — returns `{ code }` when status is `preparing`/`ready` and the row is open, else `{ code: null }`. Decrypt with `decryptPickupOtp`.
- `getRiderPickupOtp(sessionToken, orderId, riderId)` (rider token + order ownership) — same status gate + open row.

Unit tests (`src/tests/unit/lib/pickupCode.test.ts`): returns 6 digits; collision retries then gives up; stored row has hash ≠ code and no plaintext column; readers refuse after dispatch/cancel.

## Task 3 — Actions: mint on accept, rewrite dispatch, delete verify paths

**Files:**
- Modify `src/app/actions/ownerActions.ts`:
  - `acceptOrder` (line ~78): after the successful `confirmed → preparing` update, call `mintPickupCode(order.id, order.restaurant_id)`; log failure, do not fail the accept (dispatch self-heals).
  - `dispatchOrder` (~195-374): resolve `stopIds` as today; **no rider-arrival requirement**; if a stop's code row is missing (pre-deploy order), mint it first; then call the RPC and handle the result:

```ts
const { data, error } = await supabaseAdmin.rpc('dispatch_pickup_order', {
  p_order_ids: stopIds,
  p_dispatched_by: 'owner',
});
if (error) return { success: false, error: 'Could not dispatch order' };
const missed = (data ?? []).filter((r) => !r.dispatched);
if (missed.length > 0) return { success: false, error: 'Order is not ready to dispatch' };
// existing revalidatePath calls stay
```

  - Delete `getOrderPickupOtp` and the `verifyPickupOtpByOwner` re-export. Keep the exported reader name `getRiderPickupOtp` but re-source it from `order_pickup_codes` (returns the stable code, no expiry fields) so existing caller wiring is minimal.
- Modify `src/app/actions/riderActions.server.ts`: delete `markArrivedAtRestaurant`, `verifyPickupOtp`, `verifyPickupOtpByOwner`, `verifyPickupCodeForOrder` (parent `ready → out_for_delivery` now happens only via `dispatchOrder`). Keep delivery/GPS/return code intact.
- Modify `src/app/actions/riderActions.ts` (barrel re-exports) and `src/app/rider/dashboard/page.tsx:8,367` (remove `markArrivedAtRestaurant` wiring).
- Modify `src/app/actions/adminActions.ts`: `VALID_ORDER_TRANSITIONS` — remove `awaiting_pickup_otp` from `ready`'s list; keep the `awaiting_pickup_otp → [out_for_delivery, cancelled]` legacy escape. Admin forced cancel: after the status update, `closePickupCode(id, 'cancelled', 'admin')`.
- Modify `src/app/actions/orderActions.ts` (`cancelOrder`): close the code on customer cancellation when status is `preparing`/`ready`.
- Modify `src/app/actions/riderActions.server.ts` rider-offer/accept guards only as needed to drop arrival references.

Tests:
- New `src/tests/unit/actions/pickupCodeMint.test.ts`: accept mints with hash+sealed code; accept failure path doesn't mint.
- Rewrite `src/tests/unit/actions/ownerDispatchOtp.test.ts` → `ownerDispatchStableCode.test.ts`: rider-assigned and riderless both call `dispatch_pickup_order`; not-ready stop → error, no revalidate; missing code row → minted first; batch passes all stopIds.
- Delete `src/tests/unit/actions/pickupOtpActions.test.ts`, `src/tests/unit/actions/pickupOtpFlip.test.ts`, `src/tests/unit/actions/ownerPickupOtp.test.ts`, `src/tests/unit/components/PickupOtpPanel.test.tsx`, and the arrival tests inside `riderActions.test.ts`.
- Replace `src/tests/unit/security/vc-2.4-pickup-otp-hardening.test.ts` with a stable-code equivalent: no plaintext at rest, code not returned to unauthorized sessions, code remains stable across reads (delete the OTP lockout assertions — no typing exists).
- Update `src/tests/unit/adminActions.cancelStage.test.ts` (drop the `issuePickupOtpForOrder` mock).
- Update DB integration suites that call the deleted actions: `src/tests/integration/trial-polish-behavior.test.ts`, `src/tests/integration/lifecycle/full-lifecycle.test.ts`, `src/tests/integration/cod/owner-lifecycle.test.ts` — replace `issuePickupOtpForOrder` + `getRiderPickupOtp` + `verifyPickupOtpByOwner` with accept-mints / read-code / `dispatchOrder`, and keep their delivery assertions.
- Update `src/tests/unit/types/orderStatus.test.ts`: no `ready → awaiting_pickup_otp`; `awaiting → out_for_delivery` still allowed.
- New `src/tests/unit/actions/pickupCodeActions.test.ts`: owner/rider readers (gating, status window, null after dispatch), cancel closes code.

Done when: those targeted suites pass and `rg "verifyPickupOtp|markArrivedAtRestaurant|issuePickupOtpForOrder|getOrderPickupOtp"` only hits the return-handback unrelated names or nothing.

## Task 4 — UI

**Files:**
- `src/components/owner/OrderCard.tsx`: replace `<PickupOtpPanel>` with new `PickupCodePanel` (read-only code via `getOrderPickupCode`, 5s poll, copy "Tell the rider the code; tap Out for Delivery when it matches"). Dispatch button: show "Out for Delivery" for `ready` regardless of `rider_id`; remove the disabled "Awaiting rider arrival" pill (keep the click guarded server-side).
- Create `src/components/owner/PickupCodePanel.tsx` (mirror `ReturnOtpPanel.tsx` structure); delete `PickupOtpPanel.tsx`.
- `src/components/rider/TerminalView.tsx`: remove the `onArrived` prop + "Arrived at restaurant" button; render the code panel for `preparing` and `ready`; delete `onArrived` wiring in `src/app/rider/dashboard/page.tsx`.
- `src/components/rider/PickupCodeDisplay.tsx`: poll `getRiderPickupOtp` (re-sourced, see Task 3) — no countdown, no expiry copy; show "Tell this code to the restaurant owner".
- `src/components/rider/OrderBroadcast.tsx`: unchanged (no code).
- Component tests: `PickupCodePanel.test.tsx` (owner: renders code, hidden after dispatch, gating error), `PickupCodeDisplay.test.tsx` (rider: stable code, no countdown), `OrderCard` dispatch-button visibility, `src/components/rider/TerminalView.test.tsx` (update the `getRiderPickupOtp` mock shape, assert no Arrived button), `OrderBroadcast` stays code-free (assert no code in the modal).

## Task 5 — E2E + smoke

- `src/tests/e2e/cod-happy-path.spec.ts` (in the smoke suite — must stay green): remove the "Arrived at restaurant" click and OTP typing; after owner marks ready, rider accepts (if not already) and the owner taps Out for Delivery; assert both cards showed the same 6-digit code before dispatch; then rider Delivered as today.
- `src/tests/e2e/order-lifecycle-hardening.spec.ts` and `owner-rider-smoke.spec.ts`: update any arrival/verify-pickup steps; keep handback and cancellation coverage.
- Run: `npm run test:e2e:smoke`.

## Task 6 — Verify

- `npm run lint && npx vitest run <touched unit files>`
- `npm run build`
- `npm run test` (state-machine change touches a lot — run it)
- `npm run test:e2e:smoke`
- `npm run verify:static`

## Deploy notes / follow-ups

- Deploy at low traffic. Orders accepted before deploy mint their code lazily on dispatch; orders already in `awaiting_pickup_otp` are released via the retained admin escape.
- `order_pickup_otps` table and its rows stay (additive-only rule); a later cleanup migration can archive/drop it after the `awaiting_pickup_otp` CHECK swap.
- Update `docs/specs/2026-10-31-trial-polish-SPEC.md` P-9 and `todo.md` to reflect the new direction (owner + rider both display; owner taps dispatch; no arrival step).
