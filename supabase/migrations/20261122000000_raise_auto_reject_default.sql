-- COD orders are inserted as `confirmed`, so a short auto-reject window silently
-- cancels them (and creates refund obligations for paid online orders) before a
-- busy owner can tap Accept. Raise the default to 30 minutes and enforce a
-- 10-minute floor for existing clones and direct DB writes.
--
-- Restaurant-neutral: no names, coordinates, or per-clone seeds.

ALTER TABLE public.restaurant_settings
  ALTER COLUMN auto_reject_minutes SET DEFAULT 30;

UPDATE public.restaurant_settings
SET auto_reject_minutes = 30,
    updated_at = now()
WHERE auto_reject_minutes IS NULL OR auto_reject_minutes < 10;

CREATE OR REPLACE FUNCTION public.auto_reject_expired_orders()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _auto_reject_minutes INTEGER;
  _cancellation_fee NUMERIC;
BEGIN
  SELECT auto_reject_minutes, COALESCE(cancellation_fee, 0)
  INTO _auto_reject_minutes, _cancellation_fee
  FROM public.restaurant_settings WHERE id = 1;

  IF _auto_reject_minutes IS NULL OR _auto_reject_minutes < 10 THEN
    _auto_reject_minutes := 30;
  END IF;

  _cancellation_fee := GREATEST(0, COALESCE(_cancellation_fee, 0));

  -- 1. Confirmed orders not processed in time by the owner.
  -- stage 0 = no cooking started — covers both the <=30 s window and orders auto-cancelled before acceptance.
  UPDATE public.orders
  SET order_status = 'cancelled',
      cancelled_by = 'auto',
      payment_status = CASE
        WHEN payment_status = 'paid' THEN 'requires_refund'
        ELSE 'failed'
      END,
      cancellation_stage = CASE
        WHEN payment_status = 'paid' THEN 0
        ELSE cancellation_stage
      END,
      cancellation_refund_amount = CASE
        WHEN payment_status = 'paid' THEN ROUND(COALESCE(total_amount, 0)::NUMERIC, 2)
        ELSE cancellation_refund_amount
      END
  WHERE order_status = 'confirmed'
    AND created_at < (now() - (_auto_reject_minutes || ' minutes')::INTERVAL);

  -- 2. Abandoned unpaid online checkout orders (never confirmed, never paid).
  UPDATE public.orders
  SET order_status = 'cancelled',
      cancelled_by = 'auto',
      payment_status = 'failed'
  WHERE order_status = 'created'
    AND payment_status = 'pending'
    AND payment_method = 'online'
    AND created_at < (now() - (_auto_reject_minutes || ' minutes')::INTERVAL);

  -- 3. Stale unassigned preparing or ready orders (cooking already started => stage 1).
  UPDATE public.orders
  SET order_status = 'cancelled',
      cancelled_by = 'auto',
      payment_status = CASE
        WHEN payment_status = 'paid' THEN 'requires_refund'
        ELSE 'failed'
      END,
      cancellation_stage = CASE
        WHEN payment_status = 'paid' THEN 1
        ELSE cancellation_stage
      END,
      cancellation_refund_amount = CASE
        WHEN payment_status = 'paid' THEN GREATEST(0, ROUND((COALESCE(total_amount, 0) - _cancellation_fee)::NUMERIC, 2))
        ELSE cancellation_refund_amount
      END
  WHERE order_status IN ('preparing', 'ready')
    AND rider_id IS NULL
    AND (
      (prep_deadline IS NOT NULL AND now() > (prep_deadline + INTERVAL '15 minutes'))
      OR
      (prep_deadline IS NULL AND created_at < (now() - INTERVAL '45 minutes'))
    );
END;
$$;
