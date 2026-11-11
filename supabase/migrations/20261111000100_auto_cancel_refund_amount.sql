-- Stamps cancellation_stage and cancellation_refund_amount during auto_reject_expired_orders()
-- so auto-cancelled paid orders never fall back to blind full-capture recovery refunds.
-- Preserves GAP-7 timing predicates and explicitly pins search_path = public.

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

  IF _auto_reject_minutes IS NULL THEN
    _auto_reject_minutes := 5;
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

