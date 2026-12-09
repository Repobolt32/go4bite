import { test, expect, type Page } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';
import { mintAdminToken } from './authTokens';
import { setCustomerSession } from './e2eSession';

// Failure-path probes for order batching. Each test seeds tagged rows, drives
// the real owner dashboard against the real Supabase project + live Maps
// route, then asserts the DESIRED invariant. A failing test = a defect; the
// observed UI/DB outcome is embedded in the assertion message.
//
// C1 B claimed after chip   C2 A cancelled after chip
// C3 B coords nulled         C4 stops moved off-path
// C5 rider already at cap    C6 double-click
// C7 stop 1 still preparing  C8 B assigned elsewhere (chip goes stale)
// D9 customer cancels stop 2 M1 merge with a third active order
// M2 merge with an offline rider
//
// No test.describe.serial: one expected defect must not skip later probes.

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabase: SupabaseClient = createClient(supabaseUrl, supabaseKey);

const PREFIX = 'E2EBF';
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

async function chipOn(page: Page, key: string) {
  const card = page.locator('.glass-card', { hasText: `${TAG}_${key}` }).first();
  await expect(card.locator('text=RECOMMEND: Batch onto')).toBeVisible({ timeout: 45000 });
  return card;
}

test('C1: B claimed by another rider after chip -> rejected, no batch', async ({ page }) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('C1R1');
    const r2 = await seedRider('C1R2');
    riderIds.push(r1.id, r2.id);
    const a = await seedOrder('C1A', { rider_id: r1.id, ...NEAR_A });
    const b = await seedOrder('C1B', NEAR_B);
    orderIds.push(a, b);

    await ownerPage(page, `${TAG}_C1B`);
    const cardB = await chipOn(page, 'C1B');

    const { error: claimError } = await supabase
      .from('orders')
      .update({ rider_id: r2.id })
      .eq('id', b);
    expect(claimError).toBeNull();

    await cardB.locator('button:has-text("Combine with")').click();
    // The server maps the raw "not eligible" RPC error to a stable owner-facing
    // message (ownerActions.ts); assert the action was refused, not the raw text.
    const toast = await waitForToast(page, 'Failed to combine');
    expect(toast).toContain('can no longer be batched');

    const rows = await ordersById([a, b]);
    expect(rows.get(a)?.batch_id).toBeNull();
    expect(rows.get(b)?.batch_id).toBeNull();
    expect(rows.get(b)?.rider_id).toBe(r2.id);
    const { count } = await supabase
      .from('batches')
      .select('id', { count: 'exact', head: true })
      .eq('rider_id', r1.id);
    expect(count || 0).toBe(0);
  } finally {
    await cleanup(orderIds, riderIds);
  }
});

test('C2: A cancelled after chip -> rejected, no batch', async ({ page }) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('C2R1');
    riderIds.push(r1.id);
    const a = await seedOrder('C2A', { rider_id: r1.id, ...NEAR_A });
    const b = await seedOrder('C2B', NEAR_B);
    orderIds.push(a, b);

    await ownerPage(page, `${TAG}_C2B`);
    const cardB = await chipOn(page, 'C2B');

    const { error: cancelError } = await supabase
      .from('orders')
      .update({ order_status: 'cancelled' })
      .eq('id', a);
    expect(cancelError).toBeNull();

    await cardB.locator('button:has-text("Combine with")').click();
    const toast = await waitForToast(page, 'Failed to combine');
    expect(toast).toContain('Order A must be preparing or ready');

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

test('C3: B coordinates nulled after chip -> rejected, no batch', async ({ page }) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('C3R1');
    riderIds.push(r1.id);
    const a = await seedOrder('C3A', { rider_id: r1.id, ...NEAR_A });
    const b = await seedOrder('C3B', NEAR_B);
    orderIds.push(a, b);

    await ownerPage(page, `${TAG}_C3B`);
    const cardB = await chipOn(page, 'C3B');

    const { error: nullError } = await supabase
      .from('orders')
      .update({ lat: null, lng: null })
      .eq('id', b);
    expect(nullError).toBeNull();

    await cardB.locator('button:has-text("Combine with")').click();
    const toast = await waitForToast(page, 'Failed to combine');
    expect(toast).toContain('Missing stop coordinates');

    const rows = await ordersById([a, b]);
    expect(rows.get(a)?.batch_id).toBeNull();
    expect(rows.get(b)?.batch_id).toBeNull();
  } finally {
    await cleanup(orderIds, riderIds);
  }
});

test('C4: stops moved off-path after chip -> delay gate blocks, no batch', async ({ page }) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('C4R1');
    riderIds.push(r1.id);
    const a = await seedOrder('C4A', { rider_id: r1.id, ...NEAR_A });
    const b = await seedOrder('C4B', NEAR_B);
    orderIds.push(a, b);

    await ownerPage(page, `${TAG}_C4B`);
    const cardB = await chipOn(page, 'C4B');

    // A ~9 km north (nearer stop 1), B ~14 km west (stop 2). The batched trip
    // adds well over the 10-minute promise buffer over B's solo route.
    const { error: moveAError } = await supabase
      .from('orders')
      .update({ lat: RESTO.lat + 0.08, lng: RESTO.lng })
      .eq('id', a);
    const { error: moveBError } = await supabase
      .from('orders')
      .update({ lat: RESTO.lat, lng: RESTO.lng - 0.14 })
      .eq('id', b);
    expect(moveAError).toBeNull();
    expect(moveBError).toBeNull();

    await cardB.locator('button:has-text("Combine with")').click();
    const toast = await waitForToast(page, 'Failed to combine');
    expect(toast).toContain('stop-2 would miss its promise');

    const rows = await ordersById([a, b]);
    expect(rows.get(a)?.batch_id).toBeNull();
    expect(rows.get(b)?.batch_id).toBeNull();
  } finally {
    await cleanup(orderIds, riderIds);
  }
});

test('C5: rider already has 2 active orders -> chip must not be offered', async ({ page }) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('C5R1');
    riderIds.push(r1.id);
    const a = await seedOrder('C5A', { rider_id: r1.id, ...NEAR_A });
    // Third active order, already out for delivery: counted by join_batch's
    // cap query, NOT by getBatchRecommendations' anchor query.
    const c = await seedOrder('C5C', {
      rider_id: r1.id,
      order_status: 'out_for_delivery',
      pickup_otp_verified_at: new Date().toISOString(),
      rider_started_at: new Date().toISOString(),
      ...NEAR_A,
    });
    const b = await seedOrder('C5B', NEAR_B);
    orderIds.push(a, c, b);

    await ownerPage(page, `${TAG}_C5B`);
    // The fix (c69027d) hides riders at the 2-active cap from merge
    // suggestions, so the candidate must render with no recommendation chip.
    const cardB = page.locator('.glass-card', { hasText: `${TAG}_C5B` }).first();
    await expect(cardB).toBeVisible({ timeout: 45000 });
    await expect(cardB.locator('text=RECOMMEND: Batch onto')).toHaveCount(0);
    await expect(cardB.locator('button:has-text("Combine with")')).toHaveCount(0);

    const rows = await ordersById([a, b, c]);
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

test('C6: double-click combines exactly once', async ({ page }) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('C6R1');
    riderIds.push(r1.id);
    const a = await seedOrder('C6A', { rider_id: r1.id, ...NEAR_A });
    const b = await seedOrder('C6B', NEAR_B);
    orderIds.push(a, b);

    await ownerPage(page, `${TAG}_C6B`);
    const cardB = await chipOn(page, 'C6B');
    await cardB.locator('button:has-text("Combine with")').evaluate((el) => {
      const button = el as HTMLButtonElement;
      button.click();
      button.click();
    });

    await waitForBothBatched(page, a, b, 'Failed to combine');
    const rows = await ordersById([a, b]);
    const batchIds = [a, b].map((id) => rows.get(id)?.batch_id ?? null);
    expect(batchIds.every(Boolean)).toBe(true);
    expect(new Set(batchIds).size).toBe(1);

    const { data: batches, error: batchError } = await supabase
      .from('batches')
      .select('id')
      .eq('rider_id', r1.id);
    expect(batchError).toBeNull();
    expect(batches?.length).toBe(1);
  } finally {
    await cleanup(orderIds, riderIds);
  }
});

test('C7: stop-1 still preparing -> dispatch blocked, no partial trip', async ({ page }) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('C7R1');
    riderIds.push(r1.id);
    const a = await seedOrder('C7A', {
      rider_id: r1.id,
      order_status: 'preparing',
      prep_deadline: new Date(Date.now() + 2 * 60_000).toISOString(),
      ...NEAR_A,
    });
    const b = await seedOrder('C7B', NEAR_B);
    orderIds.push(a, b);

    await ownerPage(page, `${TAG}_C7B`);
    const cardB = await chipOn(page, 'C7B');
    await cardB.locator('button:has-text("Combine with")').click();
    await waitForBothBatched(page, a, b, 'Failed to combine');

    await expect(cardB.locator('text=Stop 2 of 2 — tap Dispatch')).toBeVisible({ timeout: 20000 });
    await cardB.getByRole('button', { name: /manual dispatch/i }).click();
    await expect(cardB.locator('text=Dispatch failed:')).toBeVisible({ timeout: 20000 });
    const dispatchText = await cardB.locator('text=Dispatch failed:').innerText();
    expect(dispatchText).toContain('Batch sibling is not ready');

    const rows = await ordersById([a, b]);
    expect(rows.get(a)?.order_status).toBe('preparing');
    expect(rows.get(b)?.order_status).toBe('ready');
    expect(rows.get(a)?.batch_id).toBe(rows.get(b)?.batch_id);
  } finally {
    await cleanup(orderIds, riderIds);
  }
});

test('C8: B assigned elsewhere after chip -> recommendation disappears', async ({ page }) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('C8R1');
    const r2 = await seedRider('C8R2');
    riderIds.push(r1.id, r2.id);
    const a = await seedOrder('C8A', { rider_id: r1.id, ...NEAR_A });
    const b = await seedOrder('C8B', NEAR_B);
    orderIds.push(a, b);

    await ownerPage(page, `${TAG}_C8B`);
    const cardB = await chipOn(page, 'C8B');

    const { error } = await supabase.from('orders').update({ rider_id: r2.id }).eq('id', b);
    expect(error).toBeNull();

    await expect(cardB.locator('text=RECOMMEND: Batch onto')).toBeHidden({ timeout: 45000 });
    await expect(cardB.locator('button:has-text("Combine with")')).toHaveCount(0);
  } finally {
    await cleanup(orderIds, riderIds);
  }
});

test('D9: customer cancels stop 2 after combine -> stop 1 must not stay batched', async ({
  page,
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

    await ownerPage(page, `${TAG}_D9B`);
    const cardB = await chipOn(page, 'D9B');
    await cardB.locator('button:has-text("Combine with")').click();
    await waitForBothBatched(page, a, b, 'Failed to combine');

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

    await ownerPage(page, `${TAG}_D9A`);
    // The fix (c69027d) dissolves the batch when one stop is cancelled, so the
    // survivor becomes a solo order. No stale "Stop 1 of 2" / dispatch error.
    // No `?? fallback`: a missing row must fail the poll, not read as null.
    await expect
      .poll(async () => (await ordersById([a])).get(a)?.batch_id, {
        timeout: 30000,
        intervals: [500],
      })
      .toBeNull();
    const cardA = page.locator('.glass-card', { hasText: `${TAG}_D9A` }).first();
    await expect(cardA).toBeVisible({ timeout: 30000 });
    await expect(cardA.locator('text=/Stop \\d of 2/')).toHaveCount(0);

    const rows = await ordersById([a, b]);
    const aBatchId = rows.get(a)?.batch_id ?? null;
    test.info().annotations.push({
      type: 'observed',
      description: `stop 2 cancelled; stop 1 batch_id=${aBatchId}`,
    });
    expect(aBatchId).toBeNull();
  } finally {
    await cleanup(orderIds, riderIds);
  }
});

test('M1: third active order is DB-impossible — H2 precondition unreachable', async () => {
  test.setTimeout(60000);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('M1R1');
    riderIds.push(r1.id);
    const a = await seedOrder('M1A', { rider_id: r1.id, ...NEAR_A });
    const b = await seedOrder('M1B', { rider_id: r1.id, ...NEAR_B });
    orderIds.push(a, b);

    // H2 precondition: a third active order on the same rider. The
    // trg_enforce_rider_active_cap trigger must reject it, which makes
    // getLostBatchAlerts' online-blind banner and join_batch_held_pair's
    // exactly-2 assertion unreachable through any write path.
    await expect(
      seedOrder('M1C', {
        rider_id: r1.id,
        order_status: 'out_for_delivery',
        pickup_otp_verified_at: new Date().toISOString(),
        rider_started_at: new Date().toISOString(),
        ...NEAR_A,
      }),
    ).rejects.toThrow(/already has 2 active orders/);

    const { data } = await supabase
      .from('orders')
      .select('id')
      .eq('rider_id', r1.id)
      .in('id', [a, b]);
    expect(data?.length).toBe(2);
  } finally {
    await cleanup(orderIds, riderIds);
  }
});

test('M2: merge offered for an offline rider', async ({ page }) => {
  test.setTimeout(180000);
  captureDialogs(page);
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  try {
    const r1 = await seedRider('M2R1', { online: false });
    riderIds.push(r1.id);
    const a = await seedOrder('M2A', { rider_id: r1.id, ...NEAR_A });
    const b = await seedOrder('M2B', { rider_id: r1.id, ...NEAR_B });
    orderIds.push(a, b);

    await ownerPage(page, `${TAG}_M2`);
    // The fix (c69027d) hides offline riders from merge suggestions: both
    // orders render solo and no "Merge into 1 trip" banner is offered.
    await expect(page.locator('.glass-card', { hasText: `${TAG}_M2A` }).first()).toBeVisible({
      timeout: 30000,
    });
    await expect(
      page.locator('.glass-card', { hasText: `${TAG}_M2` }).filter({ hasText: 'Solo ₹' }),
    ).toHaveCount(0);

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
