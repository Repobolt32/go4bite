-- Owner-written address shown on the visiting card (issue #69).
-- Optional and free-form: when empty the card falls back to the registered
-- business address. Additive and restaurant-neutral (no DROP/type change).

ALTER TABLE public.restaurant_profile
  ADD COLUMN IF NOT EXISTS visiting_card_address TEXT;
