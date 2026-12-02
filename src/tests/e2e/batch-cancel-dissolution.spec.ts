import { test, expect, type Page, type Browser } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';
import { mintAdminToken } from './authTokens';
import { setCustomerSession } from './e2eSession';

// BF-01 regression: a customer cancelling one stop of a pre-dispatch batch
// must dissolve the batch so the survivor stays dispatchable. Previously the
// survivor kept its batch_id and dispatch hard-failed with
// "Batch sibling is not ready — trip not dispatched".
//
// Flow: owner combines A+B via the real dashboard -> customer cancels B ->
// dissolution runs inside cancelOrder -> owner dispatches A successfully ->
// A is out_for_delivery and the rider sees a single (non-batch) stop.

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabase: SupabaseClient = createClient(supabaseUrl, supabaseKey);

const PREFIX = 'E2EDX';
const TAG = `${PREFIX}${Date.now().toString().slice(-6)}`;
const RIDER_PASSWORD = 'test123';
const CUSTOMER_PHONE = `9${Date.now().toString().slice(-9)}`;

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
  batch_index: number | null;
  rider_id: string | null;
  order_status: string;
}

let riderSeq = 0;

async function seedRider(
  key: string,
  opts: { online?: boolean; active?: boolean } = {},
): Promise<SeededRider> {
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

async function ordersById(ids: string[]): Promise<Map<string, OrderRow>> {
  const { data } = await supabase
    .from('orders')
    .select('id, batch_id, batch_index, rider_id, order_status')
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

function captureDialogs(page: Page): string[] {
  const seen: string[] = [];
  page.on('dialog', async (dialog) => {
    seen.push(dialog.message());
    await dialog.dismiss();
  });
  return seen;
}

async function waitForBothBatched(
  page: Page,
  aId: string,
  bId: string,
  failurePrefix: string,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const texts = await page.locator('div[role="status"]').allInnerTexts();
        const failure = texts.find((t) => t.includes(failurePrefix));
        if (failure) throw new Error(failure);
        const rows = await ordersById([aId, bId]);
        return [aId, bId].filter((id) => rows.get(id)?.batch_id).length;
      },
      { timeout: 45000, intervals: [500] },
    )
    .toBe(2);
}

async function signInRider(browser: Browser, phone: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/rider/login');
  await page.waitForSelector('input[placeholder="Phone Number"]', { timeout: 15000 });
  await page.fill('input[placeholder="Phone Number"]', phone);
  await page.fill('input[placeholder="Password"]', RIDER_PASSWORD);
  await page.click('button:has-text("Login")');
  await page.waitForURL('/rider/dashboard', { timeout: 20000 });
  const onlineIndicator = page.locator('text=Online & Ready');
  const goOnline = page.locator('button:has-text("GO ONLINE")');
  await expect(onlineIndicator.or(goOnline)).toBeVisible({ timeout: 15000 });
  if (await goOnline.isVisible()) await goOnline.click();
  await expect(onlineIndicator).toBeVisible({ timeout: 15000 });
  return page;
}

test('customer cancel of stop 2 dissolves the batch and the survivor dispatches solo', async ({
  page,
  browser,
}) => {
  test.setTimeout(240000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('D9R1');
    riderIds.push(r1.id);
    const a = await seedOrder('D9A', { rider_id: r1.id, ...NEAR_A });
    const b = await seedOrder('D9B', NEAR_B);
    orderIds.push(a, b);

    // Combine through the real owner UI so the batch exists exactly as the
    // defect path produces it.
    await ownerPage(page, `${TAG}_D9B`);
    const cardB = page.locator('.glass-card', { hasText: `${TAG}_D9B` }).first();
    await expect(cardB.locator('text=RECOMMEND: Batch onto')).toBeVisible({ timeout: 45000 });
    await cardB.locator('button:has-text("Combine with")').click();
    await waitForBothBatched(page, a, b, 'Failed to combine');

    // Customer cancels stop 2 through the track page.
    await setCustomerSession(page, CUSTOMER_PHONE, [b]);
    const tracker = await page.goto(`/track/order/${b}`);
    expect(tracker?.status()).toBe(200);
    await page.getByRole('button', { name: 'Cancel Order' }).first().click({ timeout: 30000 });
    await page.getByRole('button', { name: 'Yes, Cancel Order' }).click({ timeout: 30000 });
    await expect
      .poll(async () => (await ordersById([b])).get(b)?.order_status ?? null, {
        timeout: 30000,
        intervals: [500],
      })
      .toBe('cancelled');

    // BF-01 invariant: both members released, batch row gone, survivor still
    // ready and dispatchable.
    await expect
      .poll(async () => {
        const row = (await ordersById([a])).get(a);
        return row ? row.batch_id : 'missing';
      }, {
        timeout: 30000,
        intervals: [500],
      })
      .toBeNull();
    const afterCancel = await ordersById([a, b]);
    expect(afterCancel.get(a)?.batch_index).toBeNull();
    expect(afterCancel.get(a)?.order_status).toBe('ready');
    expect(afterCancel.get(b)?.batch_id).toBeNull();
    const { count: batchCount } = await supabase
      .from('batches')
      .select('id', { count: 'exact', head: true })
      .eq('rider_id', r1.id);
    expect(batchCount || 0).toBe(0);

    // Owner manually dispatches the survivor: must succeed solo.
    await ownerPage(page, `${TAG}_D9A`);
    const cardA = page.locator('.glass-card', { hasText: `${TAG}_D9A` }).first();
    await cardA.getByRole('button', { name: /manual dispatch/i }).click();
    await expect
      .poll(async () => (await ordersById([a])).get(a)?.order_status ?? null, {
        timeout: 30000,
        intervals: [500],
      })
      .toBe('out_for_delivery');
    await expect(cardA.locator('text=Dispatch failed:')).toHaveCount(0);

    // Rider sees one normal stop, not a batch trip.
    const riderPage = await signInRider(browser, r1.phone);
    try {
      await expect(riderPage.locator(`text=${TAG}_D9A`)).toBeVisible({ timeout: 30000 });
      await expect(riderPage.locator('text=Batch Trip')).toHaveCount(0);
      await expect(riderPage.locator(`text=${TAG}_D9B`)).toHaveCount(0);
    } finally {
      await riderPage.context().close();
    }
  } finally {
    await cleanup(orderIds, riderIds);
  }
});
