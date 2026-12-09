-- Ticket #68: one owner-set delivery charge shared by the customer bill and
-- the rider payout. Additive only — the legacy slab columns stay until a
-- separate destructive migration is approved; application code no longer
-- reads or writes them.
ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS delivery_flat_upto_2_km NUMERIC(10,2) NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS delivery_per_km_above_2 NUMERIC(10,2) NOT NULL DEFAULT 12;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_app_settings_unified_delivery') THEN
    ALTER TABLE public.app_settings ADD CONSTRAINT chk_app_settings_unified_delivery CHECK (
      delivery_flat_upto_2_km > 0
      AND delivery_flat_upto_2_km <= 10000
      AND delivery_per_km_above_2 > 0
      AND delivery_per_km_above_2 <= 1000
      -- A trip just over 2 km must never pay less than the flat charge.
      AND 2 * delivery_per_km_above_2 >= delivery_flat_upto_2_km
    );
  END IF;
END $$;

COMMENT ON COLUMN public.app_settings.delivery_flat_upto_2_km IS 'Flat delivery charge for distances <= 2 km; also the rider earning (owner-tunable)';
COMMENT ON COLUMN public.app_settings.delivery_per_km_above_2 IS 'Per-km delivery charge and rider earning above 2 km (owner-tunable)';
