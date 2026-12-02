import { test, expect, type Page, type Locator } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';
import { mintAdminToken } from './authTokens';

// BF-02 / BF-03 regressions: the owner dashboard must not offer a batch action
// that the database will reject.
//
// BF-02: an offline rider cannot take a held-pair merge (the offline trigger
// rejects the batch write), so the merge banner must stay hidden and no raw
// trigger text/UUID may reach the page.
// BF-03: a rider already holding 2 non-terminal orders cannot take another
// stop (join_batch cap), so no combine chip may be offered. The chip appears
// on the next poll once the cap frees up.

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabase: SupabaseClient = createClient(supabaseUrl, supabaseKey);

const PREFIX = 'E2EDB';
const TAG = `${PREFIX}${Date.now().toString().slice(-6)}`;
const RIDER_PASSWORD = 'test123';
const CUSTOMER_PHONE = `9${Date.now().toString().slice(-9)}`;

const RESTO = {
  lat: Number(process.env.NEXT_PUBLIC_RESTO_LAT),
  lng: Number(process.env.NEXT_PUBLIC_RESTO_LNG),
};
const NEAR_A = { lat: RESTO.lat + 0.004, lng: RESTO.lng + 0.004 };
const NEAR_B = { lat: RESTO.lat + 0.008, lng: RESTO.lng + 0.008 };

let riderSeq = 0;

async function seedRider(
  key: string,
  opts: { online?: boolean; active?: boolean } = {},
): Promise<string> {
  riderSeq += 1;
  const name = `${TAG}_${key}`;
  const phone = `9997${String(riderSeq).padStart(2, '0')}${TAG.slice(-4)}`;
  const { data, error } = await supabase
    .from('riders')
    .insert({
      name,
      phone,
      username: `${name}_u`.toLowerCase(),
      password_hash: await bcrypt.hash(RIDER_PASSWORD, 10),
      is_active: opts.active ?? true,
      is_online: opts.online ?? true,
      total_settled: 0,
    })
    .select('id')
    .single();
  if (error || !data) throw new Error(`seed rider ${key}: ${error?.message}`);
  return data.id as string;
}

async function seedOrder(key: string, overrides: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await supabase
    .from('orders')
    .insert({
      customer_name: `${TAG}_${key}`,
      customer_phone: CUSTOMER_PHONE,
      delivery_address: 'E2E Test Address, Test City',
      payment_method: 'cod',
      total_amount: 250,
      order_status: 'ready',
      rider_id: null,
      rider_earning: 40,
      distance_km: 3,
      lat: NEAR_B.lat,
      lng: NEAR_B.lng,
      prep_deadline: '2099-01-01T00:00:00.000Z',
      friendly_id: `${TAG}-${key}`,
      items: [{ name: 'E2E Thali', quantity: 1, price: 250 }],
      ...overrides,
    })
    .select('id')
    .single();
  if (error || !data) throw new Error(`seed order ${key}: ${error?.message}`);
  return data.id as string;
}

async function cleanup(orderIds: string[], riderIds: string[]): Promise<void> {
  if (orderIds.length > 0) {
    await supabase.from('order_items').delete().in('order_id', orderIds);
    const { data } = await supabase.from('orders').select('id, batch_id').in('id', orderIds);
    const batchIds = [
      ...new Set(
        (data ?? [])
          .map((o) => o.batch_id as string | null)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    await supabase.from('orders').delete().in('id', orderIds);
    if (batchIds.length > 0) await supabase.from('batches').delete().in('id', batchIds);
  }
  if (riderIds.length > 0) {
    await supabase.from('rider_settlements').delete().in('rider_id', riderIds);
    await supabase.from('riders').delete().in('id', riderIds);
  }
}

async function sweep(): Promise<void> {
  const { data: staleOrders } = await supabase
    .from('orders')
    .select('id, batch_id')
    .ilike('customer_name', `${PREFIX}%`);
  const staleIds = (staleOrders ?? []).map((o) => o.id as string);
  const staleBatchIds = [
    ...new Set(
      (staleOrders ?? [])
        .map((o) => o.batch_id as string | null)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  if (staleIds.length > 0) {
    await supabase.from('order_items').delete().in('order_id', staleIds);
    await supabase.from('orders').delete().in('id', staleIds);
  }
  if (staleBatchIds.length > 0) {
    await supabase.from('batches').delete().in('id', staleBatchIds);
  }
  const { data: staleRiders } = await supabase
    .from('riders')
    .select('id')
    .ilike('name', `${PREFIX}%`);
  const staleRiderIds = (staleRiders ?? []).map((r) => r.id as string);
  if (staleRiderIds.length > 0) {
    await supabase.from('rider_settlements').delete().in('rider_id', staleRiderIds);
    await supabase.from('riders').delete().in('id', staleRiderIds);
  }
}

test.beforeAll(async () => {
  if (!Number.isFinite(RESTO.lat) || !Number.isFinite(RESTO.lng)) {
    throw new Error('NEXT_PUBLIC_RESTO_LAT / NEXT_PUBLIC_RESTO_LNG are required');
  }
  await sweep();
});

test.afterAll(async () => {
  await sweep();
  const { count: ordersLeft } = await supabase
    .from('orders')
    .select('id', { count: 'exact', head: true })
    .ilike('customer_name', `${PREFIX}%`);
  const { count: ridersLeft } = await supabase
    .from('riders')
    .select('id', { count: 'exact', head: true })
    .ilike('name', `${PREFIX}%`);
  expect(ordersLeft || 0).toBe(0);
  expect(ridersLeft || 0).toBe(0);
});

async function ownerPage(page: Page, q: string): Promise<void> {
  const adminToken = await mintAdminToken();
  await page.context().addCookies([
    {
      name: 'admin_session',
      value: adminToken,
      domain: 'localhost',
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
  const response = await page.goto(`/admin/orders?q=${q}`);
  expect(response?.status()).toBe(200);
  await expect(page.locator('text=Owner Dashboard')).toBeVisible({ timeout: 20000 });
}

function captureDialogs(page: Page): string[] {
  const seen: string[] = [];
  page.on('dialog', async (dialog) => {
    seen.push(dialog.message());
    await dialog.dismiss();
  });
  return seen;
}

// Absence proof with an observation window: the dashboard refreshes on a 15s
// poll, so a missing control must stay missing across at least one full cycle.
async function staysHidden(locator: Locator, text: string, windowMs = 16000): Promise<void> {
  const started = Date.now();
  await expect
    .poll(
      async () => {
        const content = await locator.innerText().catch(() => '');
        return Date.now() - started >= windowMs && !content.includes(text);
      },
      { timeout: windowMs + 10000, intervals: [1000] },
    )
    .toBe(true);
}

test('BF-02: offline rider is never offered a merge banner and no raw trigger text leaks', async ({
  page,
}) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const riderId = await seedRider('M2R1', { online: false });
    riderIds.push(riderId);
    const a = await seedOrder('M2A', { rider_id: riderId, ...NEAR_A });
    const b = await seedOrder('M2B', { rider_id: riderId, ...NEAR_B });
    orderIds.push(a, b);

    await ownerPage(page, `${TAG}_M2`);
    const cardA = page.locator('.glass-card', { hasText: `${TAG}_M2A` }).first();
    const cardB = page.locator('.glass-card', { hasText: `${TAG}_M2B` }).first();
    await expect(cardA).toBeVisible({ timeout: 30000 });
    await expect(cardB).toBeVisible({ timeout: 30000 });

    await staysHidden(cardA, 'Solo ₹');
    await staysHidden(cardB, 'Solo ₹');
    await expect(cardA.locator('button:has-text("Merge into 1 trip")')).toHaveCount(0);
    await expect(cardB.locator('button:has-text("Merge into 1 trip")')).toHaveCount(0);

    const body = await page.locator('body').innerText();
    expect(body).not.toContain(riderId);
    expect(body).not.toContain('batch assignment rejected');

    const { data: rows } = await supabase
      .from('orders')
      .select('id, batch_id')
      .in('id', [a, b]);
    expect((rows ?? []).every((o) => o.batch_id === null)).toBe(true);
    const { count } = await supabase
      .from('batches')
      .select('id', { count: 'exact', head: true })
      .eq('rider_id', riderId);
    expect(count || 0).toBe(0);
  } finally {
    await cleanup(orderIds, riderIds);
  }
});

test('BF-03: no combine chip while the anchor rider is at the 2-active cap; chip returns once freed', async ({
  page,
}) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const riderId = await seedRider('C5R1');
    riderIds.push(riderId);
    const a = await seedOrder('C5A', { rider_id: riderId, ...NEAR_A });
    // Second non-terminal order already out for delivery: counted by the
    // join_batch cap, and by the recommendation eligibility pre-check.
    const c = await seedOrder('C5C', {
      rider_id: riderId,
      order_status: 'out_for_delivery',
      pickup_otp_verified_at: new Date().toISOString(),
      rider_started_at: new Date().toISOString(),
      ...NEAR_A,
    });
    const b = await seedOrder('C5B', NEAR_B);
    orderIds.push(a, c, b);

    await ownerPage(page, `${TAG}_C5B`);
    const cardB = page.locator('.glass-card', { hasText: `${TAG}_C5B` }).first();
    await expect(cardB).toBeVisible({ timeout: 30000 });

    await staysHidden(cardB, 'RECOMMEND: Batch onto');

    const body = await page.locator('body').innerText();
    expect(body).not.toContain('batch cap');

    // Free the cap and wait for the 15s recommendation poll to offer B.
    const { error: cancelError } = await supabase
      .from('orders')
      .update({ order_status: 'cancelled' })
      .eq('id', c);
    expect(cancelError).toBeNull();
    await expect(cardB.locator('text=RECOMMEND: Batch onto')).toBeVisible({ timeout: 45000 });

    const { data: rows } = await supabase
      .from('orders')
      .select('id, batch_id')
      .in('id', [a, c, b]);
    expect((rows ?? []).every((o) => o.batch_id === null)).toBe(true);
  } finally {
    await cleanup(orderIds, riderIds);
  }
});
