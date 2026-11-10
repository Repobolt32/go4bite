# License Ops Runbook (Central Project)

Operator actions for the shared **central license** Supabase project. Every clone
reads its license row from here at runtime (`NEXT_PUBLIC_LICENSE_URL` +
`NEXT_PUBLIC_LICENSE_ANON_KEY` + `NEXT_PUBLIC_RESTO_ID`); a `restaurants` row in a
clone's own database is only a local foreign-key stub and does not satisfy the
license. Clone-side onboarding lives in [CLONE-ONBOARDING.md](CLONE-ONBOARDING.md);
the per-area checklist is [DEPLOY-CHECKLIST.md](DEPLOY-CHECKLIST.md).

All SQL below runs as the **service role** in the central project's SQL editor.
Placeholders are restaurant-neutral: `<RESTO_ID>`, `<RESTO_NAME>`, `<PLAN_ID>`,
`<INCLUDED_ORDERS>`, `<OVERAGE_RATE>`, `<LOCKED_PRICE_INR>`, `<YYYY-MM-DD>`.
Never run these statements against a per-restaurant clone.

## Preconditions

- **Plan fields / view (once):** either run
  [central-license-plan-fields.sql](central-license-plan-fields.sql) on the
  central project, or (recommended) apply **Phase A** of
  [central-license-view.sql](central-license-view.sql), which includes the same
  `ADD COLUMN IF NOT EXISTS` block and supersedes the older file. Both are
  idempotent; the older file is redundant once Phase A is applied. Phase A adds
  `plan_id`, `included_orders`, `overage_rate`, `price_locked`, and
  `locked_price_inr`, which the client reads through `getLicensePlanInfo()`.
  Missing fields are treated as legacy/unlimited, so the app keeps working if
  this is skipped, but plan and usage display will be wrong.
- **Client compatibility:** Phase A is additive and creates the anon-readable
  view without revoking base-table `SELECT`. Old clients read
  `public.restaurants` directly and keep working. The 404-to-base-table fallback
  applies only to the new client when the view is absent.
- **Phase B is destructive.** Run Phase B only after **every clone** is on the
  client that reads `restaurant_license`. Old clients that lose anon `SELECT`
  fail open for up to 6 hours, then hard-lock and refuse orders. Never run Phase
  B as routine ops, and never on a clone.
- **Service-role secret:** `CENTRAL_SUPABASE_SERVICE_ROLE_KEY` is for
  onboarding/ops only. Keep it in the operator's secret store or shell, never in
  a tracked file, never in a clone's runtime env, and never on a clone host. The
  clone script clears it on purpose.
- **Project boundary:** the central project is intentionally shared; restaurant
  data is not. Do not run the Phase B revoke or any statement here against a
  per-restaurant project.

## Uniqueness precondition (run before any upsert)

```sql
SELECT indexname, indexdef
FROM pg_indexes
WHERE tablename = 'restaurants' AND indexdef ILIKE '%restaurant_id%';
```

Pick the upsert form that matches the result:

| Result | Upsert form |
|--------|-------------|
| Partial unique index (`... WHERE (restaurant_id IS NOT NULL)`) | `ON CONFLICT (restaurant_id) WHERE restaurant_id IS NOT NULL` |
| Full unique index (`... (restaurant_id)` with no `WHERE`) | `ON CONFLICT (restaurant_id)` without the `WHERE` predicate |
| No unique index on `restaurant_id` | `UPDATE` then `INSERT ... WHERE NOT EXISTS` (below) |

`ON CONFLICT` needs a unique index that matches the inference clause, so use the
query result above to choose the form. A partial unique index matches the
`WHERE` form; a full unique index matches plain `ON CONFLICT (restaurant_id)`.
Do not assume either form is universally required; the form must match the index
actually present.

## Create or update a license row

Use the form that matches the precondition above. Edit every placeholder first.

```sql
INSERT INTO public.restaurants
  (restaurant_id, name, active, plan_expiry, plan_id, included_orders, overage_rate)
VALUES ('<RESTO_ID>', '<RESTO_NAME>', true, '<YYYY-MM-DD>', '<PLAN_ID>', <INCLUDED_ORDERS>, <OVERAGE_RATE>)
ON CONFLICT (restaurant_id) WHERE restaurant_id IS NOT NULL
DO UPDATE SET
  name = EXCLUDED.name,
  active = EXCLUDED.active,
  plan_expiry = EXCLUDED.plan_expiry,
  plan_id = EXCLUDED.plan_id,
  included_orders = EXCLUDED.included_orders,
  overage_rate = EXCLUDED.overage_rate;
```

If the precondition showed a **full** unique index, drop only the predicate:

```sql
INSERT INTO public.restaurants
  (restaurant_id, name, active, plan_expiry, plan_id, included_orders, overage_rate)
VALUES ('<RESTO_ID>', '<RESTO_NAME>', true, '<YYYY-MM-DD>', '<PLAN_ID>', <INCLUDED_ORDERS>, <OVERAGE_RATE>)
ON CONFLICT (restaurant_id)
DO UPDATE SET
  name = EXCLUDED.name,
  active = EXCLUDED.active,
  plan_expiry = EXCLUDED.plan_expiry,
  plan_id = EXCLUDED.plan_id,
  included_orders = EXCLUDED.included_orders,
  overage_rate = EXCLUDED.overage_rate;
```

If the precondition showed **no** unique index, run both statements in one SQL
editor session. This is not atomic under concurrent writers, so only use it when
no onboarding or other license write is in flight, or add the unique index
first.

```sql
UPDATE public.restaurants
SET name = '<RESTO_NAME>',
    active = true,
    plan_expiry = '<YYYY-MM-DD>',
    plan_id = '<PLAN_ID>',
    included_orders = <INCLUDED_ORDERS>,
    overage_rate = <OVERAGE_RATE>
WHERE restaurant_id = '<RESTO_ID>';

INSERT INTO public.restaurants
  (restaurant_id, name, active, plan_expiry, plan_id, included_orders, overage_rate)
SELECT '<RESTO_ID>', '<RESTO_NAME>', true, '<YYYY-MM-DD>', '<PLAN_ID>', <INCLUDED_ORDERS>, <OVERAGE_RATE>
WHERE NOT EXISTS (
  SELECT 1 FROM public.restaurants WHERE restaurant_id = '<RESTO_ID>'
);
```

## Extend expiry (renewal)

Set the date explicitly; the operator chooses it. There is no price decision in
code, and the date is a calendar day in IST (end of day). This runbook
deliberately does not derive the date for you.

```sql
UPDATE public.restaurants
SET plan_expiry = '<YYYY-MM-DD>'
WHERE restaurant_id = '<RESTO_ID>';
```

An expired row stays in a 3-day grace period before it locks. A missing or
unparseable `plan_expiry` evaluates as `fail_open` (free forever), so always set
a real date.

## Change plan

```sql
UPDATE public.restaurants
SET plan_id = '<PLAN_ID>',
    included_orders = <INCLUDED_ORDERS>,
    overage_rate = <OVERAGE_RATE>
WHERE restaurant_id = '<RESTO_ID>';
```

Use a plan id defined in `src/lib/plans.ts` (`starter`, `growth`, `pro`,
`enterprise`). `included_orders` may be `NULL` for unlimited plans.

Plan/quota fields take effect on the next plan fetch. The admin dashboard reads
through a server-side in-process plan cache (`PLAN_CACHE_TTL_MS`, 5 minutes), so
`/admin/plan` can lag up to that TTL; new license checks (expiry/active) follow
the license cache rules in Suspend and unlock. Usage is recomputed against the
new `included_orders`, so overage accrual stops or starts at swap time. Quota is
**billing-only** — never a gate: order placement is not blocked when usage
exceeds the plan.

## Mark paid

1. Extend `plan_expiry` with the renewal date (previous section).
2. Set `locked_price_inr` only when the owner's locked price is known and agreed.
   Leave both price columns untouched otherwise; do not guess an amount.

```sql
UPDATE public.restaurants
SET plan_expiry = '<YYYY-MM-DD>',
    price_locked = true,
    locked_price_inr = <LOCKED_PRICE_INR>
WHERE restaurant_id = '<RESTO_ID>';
```

`price_locked` is the flag the dashboard reads; `locked_price_inr` supplies the
amount. Record the payment in the operator tracker (expiry date, payment status,
locked price note) next to the page link, owner dashboard link, owner phone, and
online-payments-pending columns.

## Suspend and unlock

```sql
-- Suspend: lock the clone now.
UPDATE public.restaurants
SET active = false
WHERE restaurant_id = '<RESTO_ID>';

-- Unlock: restore normal expiry-based evaluation.
UPDATE public.restaurants
SET active = true
WHERE restaurant_id = '<RESTO_ID>';
```

`active = false` evaluates as `locked` immediately, with **no grace period**.
Admin login calls the license check fresh (never cached), so the owner is blocked
on the next login attempt. Customer pages and order placement use the cached
`getLicenseState()`: active/grace cache for 6 hours, a fail-open verdict for 60
seconds, and locked is never cached. A suspend therefore takes effect on the next
cache miss and is **not instant across all live sessions**; to prove it, restart
the clone or wait out the cache before drilling. `active = true` is picked up the
same way; `locked` is never cached, so the next check sees the unlock.

## Verify

Explicit-column read (avoid `SELECT *`; it hides missing migrations):

```sql
SELECT restaurant_id, name, active, plan_expiry, plan_id, included_orders,
       overage_rate, price_locked, locked_price_inr
FROM public.restaurants
WHERE restaurant_id = '<RESTO_ID>';
```

Run the checker from the **clone** root with the anon path configured
(`NEXT_PUBLIC_LICENSE_URL`, `NEXT_PUBLIC_LICENSE_ANON_KEY`,
`NEXT_PUBLIC_RESTO_ID` in `.env.local` or `.env`):

```powershell
node scripts/check-clone-license.mjs
```

It probes `restaurant_license`, then falls back to the base `restaurants` table.
It exits non-zero on missing env, no row, `active` not true, a missing or
unparseable `plan_expiry`, or a missing `plan_id`. The checker requires Phase A's
view and plan columns: on a legacy database without them the base-table
projection returns HTTP 400 and the check fails — apply Phase A and re-run. It
warns when the view is absent but the base table answers, when `included_orders`
is NULL, or when `price_locked` is true without `locked_price_inr`. Set
`NEXT_PUBLIC_LICENSE_URL` explicitly: without it the script falls back to
`NEXT_PUBLIC_SUPABASE_URL` (the clone project) and probes the wrong database.
See [scripts/check-clone-license.mjs](../scripts/check-clone-license.mjs).

Then:

1. Open `/admin/plan` in the clone and confirm the plan name, included orders,
   and usage. Plan changes can take up to 5 minutes to appear.
2. Lock/unlock drill: set `active = false`, confirm admin login is refused and
   the customer lock screen appears, then set `active = true` and confirm both
   recover. Admin login is immediate; customer pages may lag the cache as noted
   above.

## Safety

- Writes are service-role only. The anon key clones hold is read-only and must
  never be able to mutate license rows.
- Never ship, log, or commit the central service-role key.
- No destructive SQL here: no `DROP`, `TRUNCATE`, or column drops. Phase B in
  [central-license-view.sql](central-license-view.sql) contains the base-table
  revoke and is gated on every clone running the new client; Phase A's `REVOKE`
  applies only to the new view.
- Apply Phase A before Phase B. Never run Phase B on a clone.
- One row per `restaurant_id`. Do not point two clones at one row or one clone
  at another clone's row.
- License state is advisory for plans/quotas and authoritative only for
  lock/unlock. Never add quota checks to order placement.
