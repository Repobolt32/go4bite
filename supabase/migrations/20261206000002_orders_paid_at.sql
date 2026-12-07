-- Release-to-owner anchor (issue #40).
-- An online order is released to the owner after the customer's free-cancel
-- window measured from payment capture; COD orders are released from creation.
-- Signatures/webhooks/reconciliation stamp paid_at on every pending -> paid
-- transition. Additive and restaurant-neutral (no DROP/type change/data rewrite).

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
