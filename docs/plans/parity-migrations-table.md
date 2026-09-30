# S3 — Migrations reconciliation (4-bucket table)

Generated 2026-09-30 during parity port (baseline `S = 251c04e`, goodrest tip `8fd2621`).
Universe: **67 goodrest** + **53 go4bite** migration names = **77 unique** (43 shared).

**Final go4bite set = 75 files** (43 shared + 22 goodrest additions + 10 go4bite-only).

## Buckets

| Bucket | Count | Disposition |
|---|---|---|
| identical (shared, byte-equal at port start) | 33 | no action — merge is a no-op |
| differs (shared, content differs) | 10 | side-classified below — merge behaviour verified |
| missing (goodrest-only, absent in go4bite) | 24 | 2 renamed-folded (proven) + 22 copied |
| go4bite-only | 10 | kept (template/clone features) |

### Bucket: differs (10) — side classification vs `S`

| File | ours vs S | theirs vs S | merge outcome |
|---|---|---|---|
| 20260417205730_rider_phone_routing.sql | unchanged | changed | theirs arrives (clean) |
| 20260906000001_enable_menu_rls.sql | changed | unchanged | ours kept (clean) |
| 20260906000002_tighten_rider_locations_rls.sql | changed | unchanged | ours kept (clean) |
| 20260912000000_join_batch_held_pair.sql | changed | unchanged | ours kept (clean) |
| 20260913000000_revoke_anon_rpc_execute.sql | unchanged | changed | theirs arrives (clean) |
| 20260914000000_batch_rpc_guards.sql | changed | unchanged | ours kept (clean) |
| 20260917010000_wave_g_db_integrity.sql | unchanged | changed | theirs arrives (clean) |
| 20260917040000_wave_g_distance_check.sql | unchanged | changed | theirs arrives (clean) |
| 20260917050000_hunt_integrity_and_concurrency.sql | changed | unchanged | ours kept (clean) |
| 20260919000000_fix_app_settings_id_cast.sql | added | added | **add/add conflict → resolved: theirs wins** (see Resolutions) |

No file has "both changed but only one side vs base" ambiguity: every differs-row is
one-sided except `20260919000000`.

### Bucket: missing (goodrest-only, 24)

| File | Status | Evidence |
|---|---|---|
| 20260508_add_rider_system.sql | renamed-folded (no copy) | byte-identical to `20260508000000_add_rider_system.sql` (diff exit 0) |
| 20260527_add_cancel_and_help_fields.sql | renamed-folded (no copy) | byte-identical to `20260527000000_add_cancel_and_help_fields.sql` (diff exit 0) |
| 20260401000000_bootstrap_base_tables.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260401000000_bootstrap_base_tables.sql` |
| 20260601000000_orders_rider_fk_bootstrap.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260601000000_orders_rider_fk_bootstrap.sql` |
| 20260918000000_batches_rls.sql | copied (pre-S — silent-absence gap; would NOT arrive via merge) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260918000000_batches_rls.sql` |
| 20260919000001_orders_tracking_security_invoker.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260919000001_orders_tracking_security_invoker.sql` |
| 20260919000003_drop_placed_order_status.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260919000003_drop_placed_order_status.sql` |
| 20260919000004_revoke_anon_broad_grants.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260919000004_revoke_anon_broad_grants.sql` |
| 20260919000005_auto_cancel_stale_orders.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260919000005_auto_cancel_stale_orders.sql` |
| 20260919000006_clear_delivered_at_on_cancel.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260919000006_clear_delivered_at_on_cancel.sql` |
| 20260919000007_revoke_purge_rpc.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260919000007_revoke_purge_rpc.sql` |
| 20260919000008_create_order_total_guard.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260919000008_create_order_total_guard.sql` |
| 20260919000009_settle_rider_week.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260919000009_settle_rider_week.sql` |
| 20260919000010_reject_offline_batch_assign.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260919000010_reject_offline_batch_assign.sql` |
| 20260920000000_simplified_batch_rule.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260920000000_simplified_batch_rule.sql` |
| 20260920000001_rider_offer_rejections.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260920000001_rider_offer_rejections.sql` |
| 20260921000000_rapido_booking_flag.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260921000000_rapido_booking_flag.sql` |
| 20260921000001_complete_stuck_orders.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260921000001_complete_stuck_orders.sql` |
| 20260922000000_schedule_complete_stuck_orders.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260922000000_schedule_complete_stuck_orders.sql` |
| 20260922000001_rapido_hardening.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260922000001_rapido_hardening.sql` |
| 20260922000002_fix_batch_rpc_order.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260922000002_fix_batch_rpc_order.sql` |
| 20260923000000_batch_delay_gate.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260923000000_batch_delay_gate.sql` |
| 20260923000001_drop_stale_join_batch_overloads.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260923000001_drop_stale_join_batch_overloads.sql` |
| 20260929000000_rapido_sweep_scoping.sql | copied (post-S) | `git show refs/goodrest/security/client-priv-lockdown:supabase/migrations/20260929000000_rapido_sweep_scoping.sql` |

Note: `20260401000000_bootstrap_base_tables.sql` — all 15 of its `CREATE TABLE` targets are a
subset of the baseline's 16 (`comm -13 base-tabs boot-tabs` = empty) and every statement is
`IF NOT EXISTS` → "proven folded into baseline" **and** replay-safe when present.
`20260601000000_orders_rider_fk_bootstrap.sql` is idempotent (`DROP CONSTRAINT IF EXISTS` +
re-ADD, matching wave G's RESTRICT semantics) → replay-safe on top of baseline.

### Bucket: go4bite-only (10) — all kept

`00000000000000_baseline.sql` (never rewritten), `20260508000000_add_rider_system.sql`,
`20260527000000_add_cancel_and_help_fields.sql` (renamed equivalents of the 2 folded names above),
`20260912010000_create_dish_images_bucket.sql`, `20260918000000_license_table.sql`,
`20260918000002_fix_role_grants.sql`, `20260918000003_fix_function_grants.sql`,
`20260920000000_fix_batch_fk_ordering.sql`, `20260920000001_customer_upsert_trigger.sql`,
`20260920000002_idempotency_hours_min_order_settlement.sql` (content edited — see Resolutions).

## Resolutions (semantic, beyond file-level)

1. **`20260919000000_fix_app_settings_id_cast.sql` (add/add)** — theirs wins: server-side
   ordering (INSERT batches before UPDATE orders), `id::text IN ('1','global')` + NULL-guarded
   coordinate lookup. Our trailing `REVOKE … join_batch` DO-block is dropped with it; the
   REVOKE posture is re-asserted by `20260920000000_simplified_batch_rule.sql`,
   `20260922000002_fix_batch_rpc_order.sql`, `20260923000000_batch_delay_gate.sql` (all contain
   REVOKE) — verified by grep. File now byte-equal to goodrest tip.
2. **`20260920000002_idempotency_hours_min_order_settlement.sql` (go4bite-only, content edit)**
   — Fresh-apply exposed a cross-repo conflict: this file runs *after*
   `20260919000008` (HUNT-004 total guard) and `20260919000009` (HUNT-008 settle, `RETURNS NUMERIC`)
   and its `CREATE OR REPLACE settle_rider_week … RETURNS JSONB` fails with
   *"cannot change return type"*, while its `create_order_with_items` **reverted** the HUNT-004
   server-side total recompute (it trusts `p_order->>'total_amount'`). Edits applied:
   - `settle_rider_week` block **removed** (0009 owns the function; goodrest-wins for backend
     logic; goodrest's `settlementActions.ts` ignores the RPC return value, and go4bite's src has
     zero callers — verified `git grep settle_rider_week HEAD -- src` = 0 hits).
   - `create_order_with_items` now includes the HUNT-004 line-sum recompute + negative guard
     (union: go4bite idempotency/hours/min-order + goodrest total guard), plus the BUG-019
     search_path pin and service_role-only grants from 0008.
   - DDL (`idempotency_key`, `min_order_amount`, `open_time`, `close_time`) untouched.

## Runner allowlist

`scripts/apply_migrations.mjs` **ported from goodrest tip** (go4bite never had it; its list is
the hard-coded incremental queue goodrest's ops docs require). Every ported goodrest migration
name is present in the allowlist (20/20 checked by grep — including `batches_rls`, the whole
`20260919*` series, `20260920000000/1`, rapido/delay-gate/sweep, and F10 `20260929000000`).
Appended: `20260920000002_idempotency_hours_min_order_settlement.sql` (idempotent, safe re-run).
Intentionally NOT in the allowlist (from-zero-replay-only / pre-existing go4bite clone DDL):
`20260401000000_bootstrap_base_tables.sql`, `20260601000000_orders_rider_fk_bootstrap.sql`,
baseline, renamed rider/cancel, dish-images, license/grants, `20260920000000_fix_batch_fk_ordering`,
`20260920000001_customer_upsert_trigger`. The runner's hardcoded goodrest coordinates were
made env-driven (`NEXT_PUBLIC_RESTO_LAT/LNG`, template rule — no restaurant-specific values in code).

## Fresh-apply (V3)

```
docker run -d --name freshapply public.ecr.aws/supabase/postgres:17.6.1.167  # supabase roles/auth schema ship in image
psql -U supabase_admin  # preamble: auth.jwt() (image omits it), storage.buckets/objects minimal DDL
for f in $(ls supabase/migrations/*.sql | LC_ALL=C sort): psql -v ON_ERROR_STOP=1 -U postgres -d postgres < $f
→ FRESH-APPLY CLEAN: 75 files applied   (2026-09-30)
```

Preamble is harness-only (the live Supabase project provides `auth.jwt()` and storage tables);
no repo file was created for it. Re-run evidence captured again at S5 on the merged tree.

## Baseline invariant

`git diff HEAD -- supabase/migrations/00000000000000_baseline.sql` = empty (never modified in
this port; pre-existing clone DBs stay valid).
