-- CENTRAL license Supabase project ONLY. Never run on a per-restaurant clone.
-- This file intentionally lives in docs/, not supabase/migrations/: clones run
-- `supabase db push`, and the revoke below must never hit a clone's public
-- `restaurants` venue-read policy.
--
-- Rollout order (mandatory):
--   1. Deploy the app that reads `restaurant_license` (this plan's client).
--   2. Apply PHASE A (additive). No existing client breaks.
--   3. Confirm every clone is on the new client.
--   4. Apply PHASE B (revoke) only after step 3. Old clients that lose anon
--      SELECT fail open for up to 6h, then hard-lock and refuse orders.
--
-- The view is `security_invoker = false` (definer): the view owner reads the
-- base table, bypassing RLS. This is required because anon has no identity.
-- It still exposes every tenant's license/plan row to anon (tenant
-- restaurant_id + business terms), so it closes PII (name/phone/coords),
-- not all business-intel exposure. Revisit for multi-tenant per-restaurant
-- auth before changing to security_invoker = true.

-- PHASE A — additive, safe on a live central DB
-- The ADD COLUMN block below is intentionally identical to
-- docs/central-license-plan-fields.sql and SUPERSEDES it: apply this file
-- only, so the two docs cannot drift unnoticed.
BEGIN;
ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS plan_id TEXT,
  ADD COLUMN IF NOT EXISTS included_orders INTEGER,
  ADD COLUMN IF NOT EXISTS overage_rate NUMERIC(6, 2),
  ADD COLUMN IF NOT EXISTS price_locked BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS locked_price_inr NUMERIC(10, 2);

CREATE OR REPLACE VIEW public.restaurant_license
WITH (security_invoker = false) AS
SELECT restaurant_id, active, plan_expiry, plan_id, included_orders,
       overage_rate, price_locked, locked_price_inr
FROM public.restaurants
WHERE restaurant_id IS NOT NULL;

REVOKE ALL ON public.restaurant_license FROM anon, authenticated;
GRANT SELECT ON public.restaurant_license TO anon, authenticated;
GRANT SELECT ON public.restaurant_license TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

-- PHASE B — destructive to old-client access; run ONLY after step 3 above
BEGIN;
DROP POLICY IF EXISTS "License anon can read restaurants" ON public.restaurants;
DROP POLICY IF EXISTS "Public can read restaurants" ON public.restaurants;
REVOKE SELECT ON public.restaurants FROM PUBLIC, anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
