-- BF-01: dissolve a pre-dispatch batch when one of its stops is cancelled.
--
-- Cancelling one stop currently leaves both orders' batch_id set: the survivor
-- cannot be dispatched (dispatchOrder requires a ready sibling), the rider
-- pickup-code RPC requires deliverable stops = member count, and the batches
-- row survives. The cancelled order must lose batch_id too: orders_batch_id_fkey
-- is ON DELETE RESTRICT, so the row can only be deleted after every member is
-- cleared.
--
-- Additive and idempotent: CREATE OR REPLACE, and a call on an already-dissolved
-- (or never-batched) order is a no-op. Post-dispatch batches are out of scope;
-- they raise so a caller mistake is loud instead of leaving a dispatched order
-- with no batch.

CREATE OR REPLACE FUNCTION public.dissolve_batch(
  p_order_id UUID,
  p_survivor_earning NUMERIC DEFAULT NULL,
  p_solo_duration_seconds INTEGER DEFAULT NULL,
  p_solo_eta_minutes INTEGER DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch_id UUID;
  v_dispatched INTEGER;
  v_survivor_id UUID;
BEGIN
  SELECT batch_id INTO v_batch_id
  FROM public.orders
  WHERE id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'dissolve_batch: order % not found', p_order_id;
  END IF;

  IF v_batch_id IS NULL THEN
    RETURN;
  END IF;

  -- Serialize concurrent dissolves of the same batch (both stops can be
  -- cancelled at once); same advisory-lock pattern as the rider cap trigger.
  PERFORM pg_advisory_xact_lock(hashtext('dissolve_batch:' || v_batch_id::text));

  -- Re-read under the lock: a racing dissolve may have cleared membership.
  SELECT batch_id INTO v_batch_id
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF v_batch_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM 1 FROM public.orders WHERE batch_id = v_batch_id FOR UPDATE;

  SELECT COUNT(*) INTO v_dispatched
  FROM public.orders
  WHERE batch_id = v_batch_id
    AND order_status IN ('out_for_delivery', 'delivered');

  IF v_dispatched > 0 THEN
    RAISE EXCEPTION 'dissolve_batch: batch already dispatched';
  END IF;

  SELECT id INTO v_survivor_id
  FROM public.orders
  WHERE batch_id = v_batch_id
    AND id <> p_order_id
    AND order_status <> 'cancelled'
  LIMIT 1;

  -- Clear every member first: the FK is ON DELETE RESTRICT.
  UPDATE public.orders
  SET batch_id = NULL,
      batch_index = NULL
  WHERE batch_id = v_batch_id;

  IF v_survivor_id IS NOT NULL THEN
    UPDATE public.orders
    SET rider_earning = COALESCE(p_survivor_earning, rider_earning),
        duration_seconds = COALESCE(p_solo_duration_seconds, duration_seconds),
        eta_minutes = COALESCE(p_solo_eta_minutes, eta_minutes)
    WHERE id = v_survivor_id;
  END IF;

  DELETE FROM public.batches WHERE id = v_batch_id;
END;
$$;

REVOKE ALL ON FUNCTION public.dissolve_batch(UUID, NUMERIC, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dissolve_batch(UUID, NUMERIC, INTEGER, INTEGER)
  TO service_role;
