-- Daily human-readable order number (friendly ID).
--
-- Every order gets PREFIX-NNNN assigned at insert from a per-IST-day counter.
-- The serial resets at IST midnight and widens past 9999. The prefix is read
-- from restaurant_profile.order_prefix (default 'ORD', set per clone through
-- docs/clone-config.sql); no restaurant-specific value is baked in here.
--
-- Backfill is additive: it fills only NULL/blank friendly_id values, in
-- created_at order per IST day, and leaves existing identifiers untouched.

-- 1. Order day + per-clone prefix.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS order_day DATE;

ALTER TABLE public.restaurant_profile
  ADD COLUMN IF NOT EXISTS order_prefix TEXT NOT NULL DEFAULT 'ORD';

-- 2. Daily serial counter (one row per IST order day).
CREATE TABLE IF NOT EXISTS public.order_daily_counters (
  order_day   DATE PRIMARY KEY,
  last_serial INTEGER NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.order_daily_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.order_daily_counters FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.order_daily_counters TO service_role;

-- 3. Backfill the order day for every existing row.
UPDATE public.orders
SET order_day = (created_at AT TIME ZONE 'Asia/Kolkata')::date
WHERE order_day IS NULL
  AND created_at IS NOT NULL;

-- 4. Backfill blank friendly IDs in creation order per IST day. The serial
--    continues after the highest numeric suffix already present on that day,
--    so the backfill cannot collide with a pre-existing identifier.
WITH day_max AS (
  SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS order_day,
         COALESCE(MAX((regexp_match(friendly_id, '([0-9]+)$'))[1]::int), 0) AS base_serial
  FROM public.orders
  WHERE friendly_id IS NOT NULL
    AND btrim(friendly_id) <> ''
    AND created_at IS NOT NULL
  GROUP BY 1
),
ranked AS (
  SELECT o.id,
         (o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS order_day,
         row_number() OVER (
           PARTITION BY (o.created_at AT TIME ZONE 'Asia/Kolkata')::date
           ORDER BY o.created_at, o.id
         ) AS rn,
         COALESCE(NULLIF(btrim(p.order_prefix), ''), 'ORD') AS prefix
  FROM public.orders o
  LEFT JOIN public.restaurant_profile p ON p.restaurant_id = o.restaurant_id
  WHERE (o.friendly_id IS NULL OR btrim(o.friendly_id) = '')
    AND o.created_at IS NOT NULL
)
UPDATE public.orders o
SET friendly_id = r.prefix || '-' ||
      CASE WHEN COALESCE(m.base_serial, 0) + r.rn < 10000
           THEN lpad((COALESCE(m.base_serial, 0) + r.rn)::text, 4, '0')
           ELSE (COALESCE(m.base_serial, 0) + r.rn)::text
      END,
    order_day = r.order_day
FROM ranked r
LEFT JOIN day_max m ON m.order_day = r.order_day
WHERE o.id = r.id;

-- 5. Seed each day's counter with the highest serial already in use.
INSERT INTO public.order_daily_counters (order_day, last_serial, updated_at)
SELECT order_day,
       COALESCE(MAX((regexp_match(friendly_id, '([0-9]+)$'))[1]::int), 0),
       now()
FROM public.orders
WHERE order_day IS NOT NULL
  AND friendly_id IS NOT NULL
  AND btrim(friendly_id) <> ''
GROUP BY order_day
ON CONFLICT (order_day) DO UPDATE
SET last_serial = GREATEST(public.order_daily_counters.last_serial, EXCLUDED.last_serial),
    updated_at = now();

-- 6. No duplicate (order day, friendly number) pairs.
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_order_day_friendly_id
  ON public.orders (order_day, friendly_id)
  WHERE friendly_id IS NOT NULL;

-- 7. Assign at insert. Runs for the RPC, direct inserts, and fixtures alike;
--    an explicitly supplied friendly_id is preserved (only order_day is set).
CREATE OR REPLACE FUNCTION public.assign_order_friendly_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_day DATE;
  v_prefix TEXT;
  v_serial INTEGER;
BEGIN
  v_day := ((COALESCE(NEW.created_at, now())) AT TIME ZONE 'Asia/Kolkata')::date;
  NEW.order_day := v_day;

  IF NEW.friendly_id IS NULL OR btrim(NEW.friendly_id) = '' THEN
    v_prefix := NULL;
    IF NEW.restaurant_id IS NOT NULL THEN
      SELECT NULLIF(btrim(rp.order_prefix), '')
      INTO v_prefix
      FROM public.restaurant_profile rp
      WHERE rp.restaurant_id = NEW.restaurant_id;
    END IF;
    v_prefix := COALESCE(v_prefix, 'ORD');

    INSERT INTO public.order_daily_counters (order_day, last_serial, updated_at)
    VALUES (v_day, 1, now())
    ON CONFLICT (order_day) DO UPDATE
      SET last_serial = public.order_daily_counters.last_serial + 1,
          updated_at = now()
    RETURNING last_serial INTO v_serial;

    NEW.friendly_id := v_prefix || '-' ||
      CASE WHEN v_serial < 10000
           THEN lpad(v_serial::text, 4, '0')
           ELSE v_serial::text
      END;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_order_friendly_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_order_friendly_id() TO service_role;

DROP TRIGGER IF EXISTS trg_assign_order_friendly_id ON public.orders;
CREATE TRIGGER trg_assign_order_friendly_id
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_order_friendly_id();
