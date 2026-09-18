-- 20260920000002_idempotency_hours_min_order_settlement.sql
-- T-006: orders.idempotency_key for server deduplication
-- T-008: settle_rider_week atomic function with advisory transaction lock
-- T-011: restaurant_settings.min_order_amount
-- T-012: restaurant_settings.open_time, close_time

-- 1. T-006: Add idempotency_key column to orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT UNIQUE;

-- 2. T-011 & T-012: Add min_order_amount, open_time, close_time to restaurant_settings
ALTER TABLE public.restaurant_settings
  ADD COLUMN IF NOT EXISTS min_order_amount NUMERIC DEFAULT 0 CHECK (min_order_amount >= 0);

ALTER TABLE public.restaurant_settings
  ADD COLUMN IF NOT EXISTS open_time TIME;

ALTER TABLE public.restaurant_settings
  ADD COLUMN IF NOT EXISTS close_time TIME;

-- 3. T-006: Update create_order_with_items to support idempotency_key
CREATE OR REPLACE FUNCTION public.create_order_with_items(
  p_order JSONB,
  p_items JSONB
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_id UUID;
  v_idempotency_key TEXT;
BEGIN
  v_idempotency_key := p_order->>'idempotency_key';

  -- Fast path: return existing order if idempotency_key matched
  IF v_idempotency_key IS NOT NULL AND v_idempotency_key <> '' THEN
    SELECT id INTO v_order_id
    FROM public.orders
    WHERE idempotency_key = v_idempotency_key;

    IF v_order_id IS NOT NULL THEN
      RETURN v_order_id;
    END IF;
  END IF;

  BEGIN
    INSERT INTO public.orders (
      customer_name, customer_phone, delivery_address, items,
      total_amount, payment_method, payment_status, order_status, lat, lng,
      distance_km, duration_seconds, discount_amount, delivery_fee, applied_offers,
      idempotency_key
    )
    SELECT
      p_order->>'customer_name', p_order->>'customer_phone',
      p_order->>'delivery_address', (p_order->'items')::jsonb,
      (p_order->>'total_amount')::numeric, p_order->>'payment_method',
      p_order->>'payment_status', p_order->>'order_status',
      (p_order->>'lat')::float, (p_order->>'lng')::float,
      CASE 
        WHEN p_order->>'distance_km' IS NOT NULL THEN (p_order->>'distance_km')::numeric
        ELSE NULL
      END,
      CASE 
        WHEN p_order->>'duration_seconds' IS NOT NULL THEN (p_order->>'duration_seconds')::integer
        ELSE NULL
      END,
      CASE 
        WHEN p_order->>'discount_amount' IS NOT NULL THEN (p_order->>'discount_amount')::numeric
        ELSE 0
      END,
      CASE 
        WHEN p_order->>'delivery_fee' IS NOT NULL THEN (p_order->>'delivery_fee')::numeric
        ELSE 0
      END,
      CASE 
        WHEN p_order->'applied_offers' IS NOT NULL THEN (p_order->'applied_offers')::jsonb
        ELSE NULL
      END,
      NULLIF(v_idempotency_key, '')
    RETURNING id INTO v_order_id;
  EXCEPTION WHEN unique_violation THEN
    -- In case of concurrent insert race with identical idempotency_key
    IF v_idempotency_key IS NOT NULL AND v_idempotency_key <> '' THEN
      SELECT id INTO v_order_id
      FROM public.orders
      WHERE idempotency_key = v_idempotency_key;
      IF v_order_id IS NOT NULL THEN
        RETURN v_order_id;
      END IF;
    END IF;
    RAISE;
  END;

  INSERT INTO public.order_items (order_id, menu_item_id, price_at_order, quantity)
  SELECT v_order_id, 
         CASE 
           WHEN (item->>'menu_item_id') IS NOT NULL AND (item->>'menu_item_id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' 
           THEN (item->>'menu_item_id')::uuid
           ELSE NULL
         END,
         (item->>'price_at_order')::numeric, 
         (item->>'quantity')::int
  FROM jsonb_array_elements(p_items) AS item;

  RETURN v_order_id;
END;
$$;

-- 4. T-008: Atomic settle_rider_week under pg_advisory_xact_lock
CREATE OR REPLACE FUNCTION public.settle_rider_week(
  p_rider_id UUID,
  p_week_start DATE,
  p_week_end DATE,
  p_total_deliveries INT,
  p_total_earnings NUMERIC,
  p_total_bonus NUMERIC,
  p_total_amount NUMERIC,
  p_notes TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prev_amount NUMERIC := 0;
  v_diff NUMERIC := 0;
  v_res JSONB;
BEGIN
  -- Advisory transaction lock prevents concurrent settlements for the same rider
  PERFORM pg_advisory_xact_lock(hashtext(p_rider_id::text));

  SELECT total_amount INTO v_prev_amount
  FROM public.rider_settlements
  WHERE rider_id = p_rider_id AND week_start = p_week_start;

  IF NOT FOUND THEN
    v_prev_amount := 0;
  END IF;

  v_diff := p_total_amount - COALESCE(v_prev_amount, 0);

  INSERT INTO public.rider_settlements (
    rider_id, week_start, week_end, total_deliveries, total_earnings, total_bonus, total_amount, notes, settled_at
  ) VALUES (
    p_rider_id, p_week_start, p_week_end, p_total_deliveries, p_total_earnings, p_total_bonus, p_total_amount, p_notes, now()
  ) ON CONFLICT (rider_id, week_start) DO UPDATE SET
    week_end = EXCLUDED.week_end,
    total_deliveries = EXCLUDED.total_deliveries,
    total_earnings = EXCLUDED.total_earnings,
    total_bonus = EXCLUDED.total_bonus,
    total_amount = EXCLUDED.total_amount,
    notes = COALESCE(EXCLUDED.notes, public.rider_settlements.notes),
    settled_at = now();

  IF v_diff <> 0 THEN
    UPDATE public.riders
    SET total_settled = COALESCE(total_settled, 0) + v_diff,
        updated_at = now()
    WHERE id = p_rider_id;
  END IF;

  SELECT to_jsonb(r) INTO v_res
  FROM public.rider_settlements r
  WHERE rider_id = p_rider_id AND week_start = p_week_start;

  RETURN v_res;
END;
$$;
