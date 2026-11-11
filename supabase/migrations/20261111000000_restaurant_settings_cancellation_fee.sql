-- Adds the owner-configurable flat cancellation fee (INR) charged when an
-- order is cancelled after cooking has started (stage 1-3 in the ladder).
-- Per-clone default lives in docs/clone-config.sql, never here.
ALTER TABLE public.restaurant_settings
  ADD COLUMN IF NOT EXISTS cancellation_fee NUMERIC DEFAULT 0;

ALTER TABLE public.restaurant_settings
  ADD CONSTRAINT cancellation_fee_non_negative CHECK (cancellation_fee IS NULL OR cancellation_fee >= 0);
