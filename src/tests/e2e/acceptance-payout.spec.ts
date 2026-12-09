import { test, expect } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { Client } from 'pg';
import { mintAdminToken, mintRiderToken } from './authTokens';
import { setCustomerSession } from './e2eSession';

test.setTimeout(300_000);

const dbUrl = process.env.SUPABASE_DB_URL ?? '';
if (!dbUrl) throw new Error('AC-ENV FAIL — SUPABASE_DB_URL is not set. The acceptance gate never skips: a missing environment is a FAIL.');

const RIDER = { name: 'ACC_PAYOUT_RIDER', username: 'acc_payout_rider', phone: '9700000042' };
const SETTLER = { name: 'ACC_PAYOUT_SETTLE', username: 'acc_payout_settle', phone: '9700000043' };
const CUSTOMER_PHONE = '9700009999';
const RESET_DEFAULTS = "UPDATE public.app_settings SET delivery_flat_upto_2_km = 20, delivery_per_km_above_2 = 12 WHERE id = 'global'";
const SAVE_NON_DEFAULT = "UPDATE public.app_settings SET delivery_flat_upto_2_km = 25, delivery_per_km_above_2 = 15 WHERE id = 'global'";

let db: Client;
let riderId = '';
let settlerId = '';

async function probe(ac: string, label: string, query: string, expected: string) {
  const res = await db.query(query);
  const got = res.rows[0] == null ? 'NULL' : String(Object.values(res.rows[0])[0]);
  const ok = got === expected;
  console.log(`AC-${ac} ${ok ? 'PASS' : 'FAIL'} — ${label} (got=${got} want=${expected})`);
  expect.soft(got, `AC-${ac}: ${label}`).toBe(expected);
}

async function insertRider(r: { name: string; username: string; phone: string }): Promise<string> {
  const res = await db.query<{ id: string }>(
    "INSERT INTO public.riders (name, username, phone, password_hash, is_active, is_online) VALUES ($1, $2, $3, 'acceptance-unused', true, true) RETURNING id",
    [r.name, r.username, r.phone],
  );
  return res.rows[0].id;
}

async function wipeFixtures() {
  const batches = await db.query<{ id: string }>(
    "SELECT DISTINCT batch_id AS id FROM public.orders WHERE customer_name LIKE 'ACC_PAYOUT_%' AND batch_id IS NOT NULL UNION SELECT b.id FROM public.batches b JOIN public.riders r ON r.id = b.rider_id WHERE r.name LIKE 'ACC_PAYOUT_%'",
  );
  const ids = batches.rows.map((row) => row.id);
  await db.query("DELETE FROM public.order_returns WHERE order_id IN (SELECT id FROM public.orders WHERE customer_name LIKE 'ACC_PAYOUT_%')");
  await db.query("DELETE FROM public.orders WHERE customer_name LIKE 'ACC_PAYOUT_%'");
  if (ids.length > 0) {
    await db.query("DELETE FROM public.batches WHERE id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.batch_id = public.batches.id)", [ids]);
  }
  await db.query("DELETE FROM public.rider_settlements WHERE rider_id IN (SELECT id FROM public.riders WHERE name LIKE 'ACC_PAYOUT_%')");
  await db.query("UPDATE public.riders SET total_settled = 0, total_deliveries = 0, total_earnings = 0 WHERE name LIKE 'ACC_PAYOUT_%'");
  await db.query("DELETE FROM public.riders WHERE name LIKE 'ACC_PAYOUT_%'");
}

async function wipeNonDelivered() {
  const batches = await db.query<{ id: string }>(
    "SELECT DISTINCT batch_id AS id FROM public.orders WHERE customer_name LIKE 'ACC_PAYOUT_%' AND order_status NOT IN ('delivered') AND batch_id IS NOT NULL UNION SELECT b.id FROM public.batches b JOIN public.riders r ON r.id = b.rider_id WHERE r.name LIKE 'ACC_PAYOUT_%'",
  );
  const ids = batches.rows.map((row) => row.id);
  await db.query("DELETE FROM public.order_returns WHERE order_id IN (SELECT id FROM public.orders WHERE customer_name LIKE 'ACC_PAYOUT_%' AND order_status NOT IN ('delivered'))");
  await db.query("DELETE FROM public.orders WHERE customer_name LIKE 'ACC_PAYOUT_%' AND order_status NOT IN ('delivered')");
  if (ids.length > 0) {
    await db.query("DELETE FROM public.batches WHERE id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.batch_id = public.batches.id)", [ids]);
  }
}

async function restoOffsetKm(): Promise<{ lat: number; lng: number }> {
  const resto = await db.query<{ lat: string | null; lng: string | null }>("SELECT resto_lat::text AS lat, resto_lng::text AS lng FROM public.app_settings WHERE id = 'global'");
  const lat = Number(resto.rows[0]?.lat ?? 0) + 0.01;
  const lng = Number(resto.rows[0]?.lng ?? 0) + 0.01;
  return { lat, lng };
}

async function putRiderAt(lat: number, lng: number, id: string) {
  await db.query("UPDATE public.riders SET current_location = jsonb_build_object('lat', $1::float8, 'lng', $2::float8) , location_updated_at = now() WHERE id = $3", [lat, lng, id]);
}

test.beforeAll(async () => {
  db = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await db.connect();
  await wipeFixtures();
  await db.query(RESET_DEFAULTS);
  riderId = await insertRider(RIDER);
  settlerId = await insertRider(SETTLER);
});

test.afterAll(async () => {
  await wipeFixtures();
  await db.query(RESET_DEFAULTS);
  await db.end();
});

test('A1|A9 — unified delivery & payout formula sweep', () => {
  const sweep = execFileSync('node', ['--input-type=module', '-e',
    "import { calculateRiderPayout as p, validateRiderPayoutConfig as v } from './src/lib/riderPayout.ts'; import { calculateDeliveryFee as f } from './src/lib/deliveryFee.ts'; const cases=[[2.0,20],[2.01,24],[2.1,25],[3.3,40],[5.01,60]]; for (const [km,exp] of cases){const gp=p(km), gf=f(km); console.log(km+'='+gp); if(gp!==exp||gf!==exp) throw new Error('mismatch '+km+' gp='+gp+' gf='+gf);} const err=v({flatUpTo2Km:20,perKmAbove2:9}); if(!err||!err.includes('at least ₹10/km')) throw new Error('guard missing'); console.log('PAYOUT-FORMULA-OK');",
  ], { cwd: process.cwd(), encoding: 'utf8' });
  expect.soft(sweep.includes('2=20') && sweep.includes('3.3=40') && sweep.includes('5.01=60') && sweep.includes('PAYOUT-FORMULA-OK'), 'AC-A1: unified formula sweep output').toBe(true);

  const pricing = spawnSync('npx', ['vitest', 'run', 'src/tests/unit/lib/pricing.test.ts'], { shell: true, encoding: 'utf8', timeout: 180_000 });
  expect.soft(pricing.status === 0, 'AC-A9: pricing.test.ts green').toBe(true);
});

test('A2|A3 — merged delivery & payout settings: ?tab=payout redirects, invalid write-nothing, effective save', async ({ page, context }) => {
  await db.query(RESET_DEFAULTS);
  await context.addCookies([{ name: 'admin_session', value: await mintAdminToken(), domain: 'localhost', path: '/', httpOnly: true }]);
  await page.goto('/admin/settings?tab=payout');
  await expect(page).toHaveURL(/\/admin\/settings\?tab=delivery/);
  await expect(page.getByLabel('Flat charge up to 2 km (₹)')).toHaveValue('20');
  await expect(page.getByLabel('Per-km rate above 2 km (₹/km)')).toHaveValue('12');

  await page.getByLabel('Per-km rate above 2 km (₹/km)').fill('9');
  await page.getByRole('button', { name: /save delivery settings/i }).click();
  await expect(page.locator('p[role="alert"]')).toContainText('at least ₹10/km');

  try {
    await db.query("UPDATE public.app_settings SET delivery_per_km_above_2 = 9 WHERE id = 'global'");
    expect.soft(false, 'AC-A2: DB constraint rejects perKmAbove2=9').toBe(true);
  } catch (err) {
    const message = String((err as { message?: string }).message ?? err);
    expect.soft(message.includes('chk_app_settings_unified_delivery'), 'AC-A2: constraint name in the rejection').toBe(true);
  }

  await probe('A2', 'invalid save and rejected UPDATE leave the row unchanged', "SELECT delivery_per_km_above_2::int::text AS v FROM public.app_settings WHERE id = 'global'", '12');

  await page.getByLabel('Flat charge up to 2 km (₹)').fill('25');
  await page.getByLabel('Per-km rate above 2 km (₹/km)').fill('15');
  await page.getByRole('button', { name: /save delivery settings/i }).click();
  await expect(page.getByText('Delivery settings saved.')).toBeVisible();
  await probe('A3', 'UI save lands in app_settings', "SELECT delivery_flat_upto_2_km::int::text || '|' || delivery_per_km_above_2::int::text AS v FROM public.app_settings WHERE id = 'global'", '25|15');
  await page.reload();
  await expect(page.getByLabel('Flat charge up to 2 km (₹)')).toHaveValue('25');
});

test('A4 — accept stores the configured payout through the real broadcast', async ({ page, context }) => {
  await db.query(SAVE_NON_DEFAULT);
  const drop = await restoOffsetKm();
  await db.query("INSERT INTO public.orders (customer_name, customer_phone, delivery_address, items, total_amount, payment_method, order_status, distance_km, duration_seconds, lat, lng) VALUES ('ACC_PAYOUT_ACCEPTED', $1, 'Acc', '[]'::jsonb, 100, 'cod', 'preparing', 2.5, 600, $2, $3)", [CUSTOMER_PHONE, drop.lat, drop.lng]);

  await context.addCookies([{ name: 'rider_session', value: await mintRiderToken({ id: riderId, name: RIDER.name, phone: RIDER.phone }), domain: 'localhost', path: '/', httpOnly: true }]);
  await page.addInitScript(() => localStorage.setItem('rider_isOnline', 'true'));
  await page.goto('/rider/dashboard');

  const offer = page.getByTestId('broadcast-offer');
  await expect(offer).toBeVisible({ timeout: 60_000 });
  await offer.getByTestId('broadcast-accept-btn').click();
  await expect.poll(async () => {
    const res = await db.query<{ v: string | null }>("SELECT rider_earning::int::text AS v FROM public.orders WHERE customer_name = 'ACC_PAYOUT_ACCEPTED'");
    return res.rows[0]?.v ?? 'NULL';
  }, { timeout: 60_000 }).toBe('38');

  await db.query("DELETE FROM public.order_returns WHERE order_id IN (SELECT id FROM public.orders WHERE customer_name = 'ACC_PAYOUT_ACCEPTED')");
  await db.query("DELETE FROM public.orders WHERE customer_name = 'ACC_PAYOUT_ACCEPTED'");
  await db.query(RESET_DEFAULTS);
});

test('A10|A6 — deliver edge cases and a clean rider dashboard', async ({ page, context }) => {
  await db.query(RESET_DEFAULTS);
  const drop = await restoOffsetKm();
  await db.query("INSERT INTO public.orders (customer_name, customer_phone, delivery_address, items, total_amount, payment_method, order_status, rider_id, rider_earning, distance_km, lat, lng, pickup_otp_verified_at) VALUES ('ACC_PAYOUT_DELIVERED', $1, 'Acc', '[]'::jsonb, 100, 'cod', 'out_for_delivery', $2, 0, 5.0, $3, $4, now())", [CUSTOMER_PHONE, riderId, drop.lat, drop.lng]);
  await putRiderAt(drop.lat, drop.lng, riderId);

  await context.addCookies([{ name: 'rider_session', value: await mintRiderToken({ id: riderId, name: RIDER.name, phone: RIDER.phone }), domain: 'localhost', path: '/', httpOnly: true }]);
  await page.addInitScript(() => localStorage.setItem('rider_isOnline', 'true'));
  await page.goto('/rider/dashboard');

  const deliverBtn = page.getByRole('button', { name: 'Delivered', exact: true }).first();
  await expect(deliverBtn).toBeVisible({ timeout: 30_000 });
  await deliverBtn.click();
  await page.getByRole('button', { name: 'Yes, Delivered' }).click();
  await expect.poll(async () => {
    const res = await db.query<{ v: string | null }>("SELECT rider_earning::int::text AS v FROM public.orders WHERE customer_name = 'ACC_PAYOUT_DELIVERED'");
    return res.rows[0]?.v ?? 'NULL';
  }, { timeout: 60_000 }).toBe('60');

  await db.query("INSERT INTO public.orders (customer_name, customer_phone, delivery_address, items, total_amount, payment_method, order_status, rider_id, rider_earning, distance_km, pickup_otp_verified_at) VALUES ('ACC_PAYOUT_NO_DISTANCE', $1, 'Acc', '[]'::jsonb, 100, 'cod', 'out_for_delivery', $2, 0, NULL, now())", [CUSTOMER_PHONE, riderId]);
  await page.reload();
  const refusedBtn = page.getByRole('button', { name: 'Delivered', exact: true }).first();
  await expect(refusedBtn).toBeVisible({ timeout: 30_000 });
  await refusedBtn.click();
  await page.getByRole('button', { name: 'Yes, Delivered' }).click();
  await expect(page.getByText(/Delivery proof missing|Delivery pay unavailable/)).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => {
    const res = await db.query<{ v: string | null }>("SELECT order_status || '|' || rider_earning::int::text AS v FROM public.orders WHERE customer_name = 'ACC_PAYOUT_NO_DISTANCE'");
    return res.rows[0]?.v ?? 'NULL';
  }, { timeout: 60_000 }).toBe('out_for_delivery|0');

  for (const [n, pay, km] of [['1', 20, 1.5], ['2', 48, 4.0]] as Array<[string, number, number]>) {
    await db.query("INSERT INTO public.orders (customer_name, customer_phone, delivery_address, items, total_amount, payment_method, order_status, rider_id, rider_earning, distance_km, delivered_at) VALUES ($1, $2, 'Acc', '[]'::jsonb, 100, 'cod', 'delivered', $3, $4, $5, now())", [`ACC_PAYOUT_STATS_${n}`, CUSTOMER_PHONE, riderId, pay, km]);
  }
  await page.goto('/rider/dashboard');
  await expect(page.getByText('₹128').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('body')).not.toContainText(/nightly bonus/i);
});

test('A6|A8|A5 — admin: combine, payouts panel, settle, reports', async ({ page, context }) => {
  await db.query(RESET_DEFAULTS);
  await wipeNonDelivered();
  await context.addCookies([{ name: 'admin_session', value: await mintAdminToken(), domain: 'localhost', path: '/', httpOnly: true }]);
  page.on('dialog', (dialog) => { void dialog.accept(); });

  for (const [n, pay, km] of [['1', 20, 1.5], ['2', 48, 4.0], ['3', 60, 5.0], ['4', 20, 2.0], ['5', 42, 3.5], ['6', 20, 1.0]] as Array<[string, number, number]>) {
    await db.query("INSERT INTO public.orders (customer_name, customer_phone, delivery_address, items, total_amount, payment_method, order_status, rider_id, rider_earning, distance_km, delivered_at) VALUES ($1, $2, 'Acc', '[]'::jsonb, 100, 'cod', 'delivered', $3, $4, $5, now())", [`ACC_PAYOUT_SETTLE_${n}`, CUSTOMER_PHONE, settlerId, pay, km]);
  }

  const drop = await restoOffsetKm();
  await db.query("INSERT INTO public.orders (customer_name, customer_phone, delivery_address, items, total_amount, payment_method, order_status, rider_id, rider_earning, distance_km, duration_seconds, lat, lng) VALUES ('ACC_PAYOUT_BATCH_A', $1, 'Acc', '[]'::jsonb, 100, 'cod', 'ready', $2, 20, 1.5, 600, $3, $4)", [CUSTOMER_PHONE, riderId, drop.lat, drop.lng]);
  await db.query("INSERT INTO public.orders (customer_name, customer_phone, delivery_address, items, total_amount, payment_method, order_status, distance_km, duration_seconds, lat, lng) VALUES ('ACC_PAYOUT_BATCH_B', $1, 'Acc', '[]'::jsonb, 100, 'cod', 'ready', 4.0, 1200, $2, $3)", [CUSTOMER_PHONE, drop.lat, drop.lng]);

  await page.goto('/admin/orders');
  await page.getByRole('button', { name: /Combine/ }).first().click();
  await expect.poll(async () => {
    const res = await db.query<{ v: string | null }>("SELECT string_agg(customer_name || '=' || rider_earning::int::text, ',' ORDER BY customer_name) AS v FROM public.orders WHERE customer_name LIKE 'ACC_PAYOUT_BATCH_%'");
    return res.rows[0]?.v ?? 'NULL';
  }, { timeout: 90_000 }).toBe('ACC_PAYOUT_BATCH_A=20,ACC_PAYOUT_BATCH_B=48');

  await probe('A8', 'batches.trip_dead_miles is 0', "SELECT b.trip_dead_miles::int::text AS v FROM public.batches b JOIN public.orders o ON o.batch_id = b.id WHERE o.customer_name = 'ACC_PAYOUT_BATCH_A'", '0');
  await expect(page.locator('body')).toContainText('Rider earns ₹20', { timeout: 30_000 });
  await expect(page.locator('body')).toContainText('Rider earns ₹48', { timeout: 30_000 });
  await expect(page.locator('body')).not.toContainText('saves ₹');

  const settleRow = page.locator('tr', { hasText: 'ACC_PAYOUT_SETTLE' });
  await expect(settleRow).toBeVisible();
  await expect(settleRow).toContainText('₹210');

  const reportSum = await db.query<{ v: string | null }>(
    "SELECT COALESCE(SUM(rider_earning)::int::text, 'NULL') AS v FROM public.orders WHERE order_status = 'delivered' AND rider_id IS NOT NULL AND to_char(created_at + interval '5.5 hours', 'YYYY-MM-DD') = to_char(now() + interval '5.5 hours', 'YYYY-MM-DD')",
  );
  const expectedPayout = reportSum.rows[0]?.v ?? 'NULL';
  await page.goto('/admin/reports');
  await expect(page.locator('body')).toContainText(`₹${expectedPayout}`, { timeout: 30_000 });

  await page.goto('/admin/orders');
  await page.locator('tr', { hasText: 'ACC_PAYOUT_SETTLE' }).getByRole('button', { name: 'Settle' }).click();
  await expect.poll(async () => {
    const res = await db.query<{ v: string | null }>("SELECT total_deliveries::int::text || '|' || total_earnings::int::text || '|' || total_bonus::int::text || '|' || total_amount::int::text AS v FROM public.rider_settlements WHERE rider_id = $1 ORDER BY week_start DESC LIMIT 1", [settlerId]);
    return res.rows[0]?.v ?? 'NULL';
  }, { timeout: 60_000 }).toBe('6|210|0|210');
  await probe('A5', 'ledger total_settled', "SELECT total_settled::int::text AS v FROM public.riders WHERE name = 'ACC_PAYOUT_SETTLE'", '210');
  const reconcile = spawnSync('node', ['scripts/reconcile-settlements.js', '--check'], { shell: true, encoding: 'utf8', env: { ...process.env, SUPABASE_DB_URL: dbUrl } });
  expect.soft((reconcile.stdout ?? '').includes('SETTLEMENTS-OK: 0 mismatches'), 'AC-A5: reconcile converges with zero drift').toBe(true);
});

test('A7 — stage-3 cancellation writes the return leg and settles with zero bonus', async ({ page }) => {
  await db.query(RESET_DEFAULTS);
  await wipeNonDelivered();
  const ins = await db.query<{ id: string }>("INSERT INTO public.orders (customer_name, customer_phone, delivery_address, items, total_amount, payment_method, order_status, rider_id, rider_earning, distance_km, pickup_otp_verified_at) VALUES ('ACC_PAYOUT_RETURN', $1, 'Acc', '[]'::jsonb, 100, 'cod', 'out_for_delivery', $2, 48, 4.0, now()) RETURNING id", [CUSTOMER_PHONE, riderId]);
  const orderId = ins.rows[0].id;

  const base = await db.query<{ n: string; e: string }>("SELECT COUNT(*)::int::text AS n, COALESCE(SUM(rider_earning)::int::text, '0') AS e FROM public.orders WHERE rider_id = $1 AND order_status = 'delivered'", [riderId]);
  const deliveredCount = base.rows[0]?.n ?? '0';
  const deliveredEarnings = Number(base.rows[0]?.e ?? '0');

  await setCustomerSession(page, CUSTOMER_PHONE, [orderId]);
  await page.goto(`/track/order/${orderId}`);
  await page.getByRole('button', { name: 'Cancel Order' }).first().click();
  await page.getByRole('button', { name: 'Yes, Cancel Order' }).click();
  await expect.poll(async () => {
    const res = await db.query<{ v: string | null }>('SELECT return_leg_earning::int::text AS v FROM public.order_returns WHERE order_id = $1', [orderId]);
    return res.rows[0]?.v ?? 'NULL';
  }, { timeout: 60_000 }).toBe('48');

  await page.context().addCookies([{ name: 'admin_session', value: await mintAdminToken(), domain: 'localhost', path: '/', httpOnly: true }]);
  page.on('dialog', (dialog) => { void dialog.accept(); });
  await page.goto('/admin/orders');
  await page.locator('tr', { hasText: RIDER.name }).getByRole('button', { name: 'Settle' }).click();
  await expect.poll(async () => {
    const res = await db.query<{ v: string | null }>("SELECT total_deliveries::int::text || '|' || total_earnings::int::text || '|' || total_bonus::int::text || '|' || total_amount::int::text AS v FROM public.rider_settlements WHERE rider_id = $1 ORDER BY week_start DESC LIMIT 1", [riderId]);
    return res.rows[0]?.v ?? 'NULL';
  }, { timeout: 60_000 }).toBe(`${deliveredCount}|${deliveredEarnings + 48}|0|${deliveredEarnings + 48}`);
});
