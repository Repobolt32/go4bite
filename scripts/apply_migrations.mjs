import pg from 'pg';
import * as dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

dotenv.config();

const rawUrl = process.env.SUPABASE_DB_URL;
if (!rawUrl) {
  console.error('SUPABASE_DB_URL is missing in .env');
  process.exit(1);
}

// 6543 pooler workaround per supabase/CONNECTION-ISSUE.md: 5432 TLS often hangs
const dbUrl = rawUrl.includes(':5432') ? rawUrl.replace(':5432', ':6543') : rawUrl;
if (dbUrl !== rawUrl) console.log('Note: rewrote SUPABASE_DB_URL port 5432 -> 6543 for pooler TLS workaround');

const client = new pg.Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

async function main() {
  await client.connect();
  console.log('Connected to PostgreSQL');

  const files = [
    'supabase/migrations/20260914000000_batch_rpc_guards.sql',
    'supabase/migrations/20260915000000_rider_token_version.sql',
    'supabase/migrations/20260916000000_rider_active_cap.sql',
    'supabase/migrations/20260917000000_wave_g_search_path_pins.sql',
    'supabase/migrations/20260917010000_wave_g_db_integrity.sql',
    'supabase/migrations/20260917020000_wave_g_retention.sql',
    'supabase/migrations/20260917030000_wave_g_payment_offer_unique.sql',
    'supabase/migrations/20260917040000_wave_g_distance_check.sql',
    'supabase/migrations/20260917050000_hunt_integrity_and_concurrency.sql',
    'supabase/migrations/20260918000000_batches_rls.sql',
    // BUG-033: must run before the BUG-039/065 migrations below (fixes the
    // app_settings id::text cast, PG 42883, and inserts the parent `batches`
    // row before setting orders.batch_id so the immediate orders_batch_id_fkey
    // is satisfied, PG 23503).
    'supabase/migrations/20260919000000_fix_app_settings_id_cast.sql',
    // BUG-039: orders_tracking security_invoker + revoke anon SELECT.
    'supabase/migrations/20260919000001_orders_tracking_security_invoker.sql',
    // BUG-065: drop legacy 'placed' (+ stale 'accepted') from the status CHECK.
    'supabase/migrations/20260919000003_drop_placed_order_status.sql',
    // BUG-039 follow-up: revoke residual anon reads on the other views + base-table grants.
    'supabase/migrations/20260919000004_revoke_anon_broad_grants.sql',
    // GAP-7: stale preparing/ready auto-cancel (prep_deadline +15 / created_at +45).
    'supabase/migrations/20260919000005_auto_cancel_stale_orders.sql',
    'supabase/migrations/20260919000006_clear_delivered_at_on_cancel.sql',
    'supabase/migrations/20260919000007_revoke_purge_rpc.sql',
    'supabase/migrations/20260919000008_create_order_total_guard.sql',
    'supabase/migrations/20260919000009_settle_rider_week.sql',
    'supabase/migrations/20260919000010_reject_offline_batch_assign.sql',
    'supabase/migrations/20260920000000_simplified_batch_rule.sql',
    'supabase/migrations/20260920000001_rider_offer_rejections.sql',
    'supabase/migrations/20260921000000_rapido_booking_flag.sql',
    'supabase/migrations/20260921000001_complete_stuck_orders.sql',
    'supabase/migrations/20260922000000_schedule_complete_stuck_orders.sql',
    'supabase/migrations/20260922000001_rapido_hardening.sql',
    // REGRESSION FIX: 20260920000000 re-broke FK ordering (UPDATE orders before
    // INSERT batches). This migration restores insert-parent-first order.
    'supabase/migrations/20260922000002_fix_batch_rpc_order.sql',
    'supabase/migrations/20260923000000_batch_delay_gate.sql',
    'supabase/migrations/20260923000001_drop_stale_join_batch_overloads.sql',
    'supabase/migrations/20260926000000_lock_client_privileges.sql',
    // F10: re-scope the stuck-order sweep to Rapido-booked rides only
    // (CREATE OR REPLACE — the */15 pg_cron job binds by function name).
    'supabase/migrations/20260929000000_rapido_sweep_scoping.sql',
    // go4bite-only T-round migration (idempotency_key + min_order/hours +
    // create_order_with_items union w/ HUNT-004). Idempotent
    // (ADD COLUMN IF NOT EXISTS / CREATE OR REPLACE) — safe to re-run on
    // DBs that already applied it.
    'supabase/migrations/20260920000002_idempotency_hours_min_order_settlement.sql'
  ];

  for (const relPath of files) {
    const fullPath = path.resolve(process.cwd(), relPath);
    console.log(`Executing ${relPath}...`);
    const sql = fs.readFileSync(fullPath, 'utf8');
    await client.query(sql);
    console.log(`Successfully executed ${relPath}`);
  }

  // Gap 3 cleanup: drop old 11-arg batch overloads if they linger (pre-simplified rule)
  await client.query(`DROP FUNCTION IF EXISTS public.join_batch(uuid,uuid,uuid,uuid,text,jsonb,numeric,numeric,numeric,numeric,text)`);
  await client.query(`DROP FUNCTION IF EXISTS public.join_batch_held_pair(uuid,uuid,uuid,uuid,text,jsonb,numeric,numeric,numeric,numeric,text)`);
  console.log('Old batch overloads dropped (if existed).');

  // Ensure resto coordinates exist on app_settings
  await client.query(`
    INSERT INTO public.app_settings (id, resto_lat, resto_lng)
    VALUES ('global', 24.797471691999753, 85.0100327655486)
    ON CONFLICT (id) DO UPDATE
      SET resto_lat = COALESCE(public.app_settings.resto_lat, EXCLUDED.resto_lat),
          resto_lng = COALESCE(public.app_settings.resto_lng, EXCLUDED.resto_lng);
  `);
  console.log('app_settings coordinate row confirmed.');

  await client.end();
  console.log('Done!');
}

main().catch(err => {
  console.error('Migration error:', err);
  process.exit(1);
});
