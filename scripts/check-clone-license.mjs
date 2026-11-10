#!/usr/bin/env node
import dotenv from 'dotenv';
import path from 'node:path';

const root = process.cwd();
dotenv.config({ path: path.resolve(root, '.env.local') });
dotenv.config({ path: path.resolve(root, '.env') });

const LICENSE_VIEW = 'restaurant_license';
const LICENSE_VIEW_SELECT =
  'restaurant_id,active,plan_expiry,plan_id,included_orders,overage_rate,price_locked,locked_price_inr';
const BASE_TABLE = 'restaurants';

const explicitLicenseUrl = (process.env.NEXT_PUBLIC_LICENSE_URL || '').replace(/\/$/, '');
const licenseUrl = (explicitLicenseUrl || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const anonKey = process.env.NEXT_PUBLIC_LICENSE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const serviceKey = process.env.CENTRAL_SUPABASE_SERVICE_ROLE_KEY || '';
const restoId = process.env.NEXT_PUBLIC_RESTO_ID || '';

console.log('--- go4bite Clone License Verification ---');
console.log(`• License URL:   ${licenseUrl || 'NOT CONFIGURED'}`);
console.log(`• Restaurant ID: ${restoId || 'NOT CONFIGURED'}`);
console.log(`• Anon key:      ${anonKey ? 'configured (app path)' : 'NOT CONFIGURED'}`);
console.log(`• Service role:  ${serviceKey ? 'configured (optional secondary probe)' : 'not configured'}`);

const errors = [];
const warnings = [];

function fail(msg) {
  errors.push(msg);
  console.error(`❌ ${msg}`);
}
function warn(msg) {
  warnings.push(msg);
  console.warn(`⚠️  ${msg}`);
}
function ok(msg) {
  console.log(`✅ ${msg}`);
}

function urlFor(table, select) {
  return `${licenseUrl}/rest/v1/${table}?restaurant_id=eq.${encodeURIComponent(restoId)}&select=${select}`;
}

async function get(table, select, key) {
  return fetch(urlFor(table, select), { headers: { apikey: key, Authorization: `Bearer ${key}` } });
}

/**
 * Probe the production path first: the license-only view, then the base
 * table (legacy) when the view has not been created yet. `strict` failures
 * count against the exit code (the anon app path); non-strict failures are
 * reported as warnings only (the optional service-role probe).
 */
async function probe(key, label, { strict }) {
  const reject = (msg) => {
    if (strict) fail(msg);
    else warn(msg);
    return null;
  };

  let res = await get(LICENSE_VIEW, LICENSE_VIEW_SELECT, key);
  let table = LICENSE_VIEW;

  if (res.status === 404) {
    table = BASE_TABLE;
    res = await get(BASE_TABLE, LICENSE_VIEW_SELECT, key);
  }

  if (!res.ok) {
    return reject(`[${label}] license read failed: HTTP ${res.status} ${res.statusText} (${table}).`);
  }

  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) {
    return reject(
      `[${label}] No central license row for restaurant_id="${restoId}" (B3: silent locked blackout). Run docs/clone-config.sql for this clone.`
    );
  }

  return { row: rows[0], table };
}

async function main() {
  if (!licenseUrl || !anonKey || !restoId) {
    fail(
      'Missing env: NEXT_PUBLIC_LICENSE_URL / NEXT_PUBLIC_LICENSE_ANON_KEY / NEXT_PUBLIC_RESTO_ID (checked .env.local then .env).'
    );
    return report();
  }

  // Only the app's anon path decides the exit code.
  let probed = null;
  try {
    probed = await probe(anonKey, 'anon', { strict: true });
  } catch (e) {
    fail(
      `Central license service unreachable at ${licenseUrl} (${e.message}). Orders will fail open while this lasts — check the central project.`
    );
  }

  if (probed) {
    if (probed.table === BASE_TABLE) {
      warn(
        'restaurant_license view missing (PHASE A not applied on the central project) — the app is using the legacy base-table fallback. See docs/central-license-view.sql.'
      );
    }
    ok(`App anon path answered from ${probed.table}.`);
    reportRow(probed.row);
  }

  // Optional secondary probe: never affects the exit code, and never sends the
  // central service-role key to a clone-controlled fallback host.
  if (serviceKey && !explicitLicenseUrl) {
    warn(
      'CENTRAL_SUPABASE_SERVICE_ROLE_KEY is configured but NEXT_PUBLIC_LICENSE_URL is not set; the central key is withheld because the license URL falls back to NEXT_PUBLIC_SUPABASE_URL (a clone-controlled host). Service-role probe skipped.'
    );
  }
  if (serviceKey && explicitLicenseUrl) {
    try {
      const secondary = await probe(serviceKey, 'service role', { strict: false });
      if (secondary) ok(`Service-role secondary probe answered from ${secondary.table}.`);
    } catch (e) {
      warn(`Service-role secondary probe failed (${e.message}); it is optional and does not affect this check.`);
    }
  }

  return report();
}

function reportRow(row) {
  console.log(
    `• Row:           active=${row.active} plan_expiry=${row.plan_expiry ?? 'NULL'} plan_id=${row.plan_id ?? 'NULL'} included_orders=${row.included_orders ?? 'NULL'} overage_rate=${row.overage_rate ?? 'NULL'} price_locked=${row.price_locked ?? 'NULL'} locked_price_inr=${row.locked_price_inr ?? 'NULL'}`
  );

  if (row.active !== true) {
    fail(`active=${row.active} — clone is deactivated; all ordering is blocked and only alerting fires.`);
  } else {
    ok('active is true.');
  }

  if (row.plan_expiry == null) {
    fail('plan_expiry is NULL (S6 free-forever loophole): license evaluates fail_open, unlimited ordering with no billing. Set a real date.');
  } else {
    const expiryMs = new Date(`${row.plan_expiry}T23:59:59+05:30`).getTime();
    if (Number.isNaN(expiryMs)) {
      fail(`plan_expiry="${row.plan_expiry}" is not a parseable date (S7: evaluates fail_open / free forever).`);
    } else {
      const days = Math.floor((expiryMs - Date.now()) / 86_400_000);
      if (days < 0) {
        warn(`plan_expiry=${row.plan_expiry} is ${Math.abs(days)} day(s) in the past — locked now, or grace if within 3 days.`);
      } else {
        ok(`plan_expiry=${row.plan_expiry} (${days} day(s) left).`);
      }
    }
  }

  if (!row.plan_id) {
    fail('plan_id is missing (S16 legacy clone): usage statement runs unlimited and price/plan quotas are code defaults. Run docs/central-license-plan-fields.sql on the central project.');
  } else {
    ok(`plan_id="${row.plan_id}".`);
  }

  if (row.included_orders == null) {
    warn('included_orders is NULL — legacy/unlimited until docs/central-license-plan-fields.sql is applied.');
  }

  if (row.price_locked === true && row.locked_price_inr == null) {
    warn('price_locked=true but locked_price_inr is NULL (S12) — the statement falls back to the code plan price. Add the column via docs/central-license-plan-fields.sql.');
  }
}

function report() {
  console.log('');
  if (errors.length > 0) {
    console.error(`❌ Clone license check FAILED (${errors.length} error(s), ${warnings.length} warning(s)).`);
    process.exit(1);
  }
  if (warnings.length > 0) {
    console.log(`✅ Clone license check passed with ${warnings.length} warning(s).`);
  } else {
    console.log('✅ Clone license check passed.');
  }
}

main().catch((e) => {
  console.error('❌ Unexpected error:', e);
  process.exit(1);
});
