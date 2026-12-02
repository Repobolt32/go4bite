import { test, expect, type Page } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';
import { mintAdminToken } from './authTokens';

// Keyless failure probes (port 3001, GOOGLE_MAPS_API_KEY=''): the
// recommendation/alert chips are estimate-based and still appear, but the
// one-tap actions need a real route and must refuse to batch on a guess.
// K1 combine, K2 post-hoc merge.

test.use({ baseURL: 'http://localhost:3001' });

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabase: SupabaseClient = createClient(supabaseUrl, supabaseKey);

const PREFIX = 'E2EBK';
const TAG = `${PREFIX}${Date.now().toString().slice(-6)}`;
const RIDER_PASSWORD = 'test123';

const RESTO = {
  lat: Number(process.env.NEXT_PUBLIC_RESTO_LAT),
  lng: Number(process.env.NEXT_PUBLIC_RESTO_LNG),
};
const NEAR_A = { lat: RESTO.lat + 0.004, lng: RESTO.lng + 0.004 };
const NEAR_B = { lat: RESTO.lat + 0.008, lng: RESTO.lng + 0.008 };

interface SeededRider {
  id: string;
  phone: string;
  name: string;
}

interface OrderRow {
  id: string;
  batch_id: string | null;
  rider_id: string | null;
  order_status: string;
}

let riderSeq = 0;

async function seedRider(key: string): Promise<SeededRider> {
  riderSeq += 1;
  const name = `${TAG}_${key}`;
  const phone = `9995${String(riderSeq).padStart(2, '0')}${TAG.slice(-4)}`;
  const { data, error } = await supabase
    .from('riders')
    .insert({
      name,
      phone,
      username: `${name}_u`.toLowerCase(),
      password_hash: await bcrypt.hash(RIDER_PASSWORD, 10),
      is_active: true,
      is_online: true,
      total_settled: 0,
    })
    .select('id, phone')
    .single();
  if (error || !data) throw new Error(`seed rider ${key}: ${error?.message}`);
  return { id: data.id as string, phone: data.phone as string, name };
}

async function seedOrder(key: string, overrides: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await supabase
    .from('orders')
    .insert({
      customer_name: `${TAG}_${key}`,
      customer_phone: `9${Date.now().toString().slice(-9)}`,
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

async function ordersById(ids: string[]): Promise<Map<string, OrderRow>> {
  const { data } = await supabase
    .from('orders')
    .select('id, batch_id, rider_id, order_status')
    .in('id', ids);
  const map = new Map<string, OrderRow>();
  for (const row of (data ?? []) as unknown as OrderRow[]) map.set(row.id, row);
  return map;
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

function captureDialogs(page: Page): void {
  page.on('dialog', async (dialog) => {
    await dialog.dismiss();
  });
}

async function waitForToast(page: Page, prefix: string): Promise<string> {
  let found = '';
  await expect
    .poll(
      async () => {
        const texts = await page.locator('div[role="status"]').allInnerTexts();
        found = texts.find((t) => t.includes(prefix)) ?? '';
        return found;
      },
      { timeout: 30000, intervals: [250] },
    )
    .not.toBe('');
  return found;
}

async function chipOn(page: Page, key: string) {
  const card = page.locator('.glass-card', { hasText: `${TAG}_${key}` }).first();
  await expect(card.locator('text=RECOMMEND: Batch onto')).toBeVisible({ timeout: 45000 });
  return card;
}

async function mergeBannerOn(page: Page, keyPrefix: string) {
  const banner = page
    .locator('.glass-card', { hasText: `${TAG}_${keyPrefix}` })
    .filter({ hasText: 'Solo ₹' })
    .first();
  await expect(banner).toBeVisible({ timeout: 45000 });
  return banner;
}

test('K1: keyless combine refused, no batch', async ({ page }) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('K1R1');
    riderIds.push(r1.id);
    const a = await seedOrder('K1A', { rider_id: r1.id, ...NEAR_A });
    const b = await seedOrder('K1B', NEAR_B);
    orderIds.push(a, b);

    await ownerPage(page, `${TAG}_K1B`);
    const cardB = await chipOn(page, 'K1B');
    await cardB.locator('button:has-text("Combine with")').click();

    const toast = await waitForToast(page, 'Failed to combine');
    expect(toast).toContain('Route unavailable — combine blocked');

    const rows = await ordersById([a, b]);
    expect(rows.get(a)?.batch_id).toBeNull();
    expect(rows.get(b)?.batch_id).toBeNull();
    const { count } = await supabase
      .from('batches')
      .select('id', { count: 'exact', head: true })
      .eq('rider_id', r1.id);
    expect(count || 0).toBe(0);
  } finally {
    await cleanup(orderIds, riderIds);
  }
});

test('K2: keyless merge refused, no batch', async ({ page }) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('K2R1');
    riderIds.push(r1.id);
    const a = await seedOrder('K2A', { rider_id: r1.id, ...NEAR_A });
    const b = await seedOrder('K2B', { rider_id: r1.id, ...NEAR_B });
    orderIds.push(a, b);

    await ownerPage(page, `${TAG}_K2`);
    const banner = await mergeBannerOn(page, 'K2');
    await banner.locator('button:has-text("Merge into 1 trip")').click();

    const toast = await waitForToast(page, 'Failed to merge');
    expect(toast).toContain('Route unavailable — merge blocked');

    const rows = await ordersById([a, b]);
    expect([...rows.values()].every((o) => o.batch_id === null)).toBe(true);
    const { count } = await supabase
      .from('batches')
      .select('id', { count: 'exact', head: true })
      .eq('rider_id', r1.id);
    expect(count || 0).toBe(0);
  } finally {
    await cleanup(orderIds, riderIds);
  }
});
