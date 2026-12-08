import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';
import { mintRiderToken } from '../src/tests/e2e/authTokens';
import { setCustomerSession } from '../src/tests/e2e/e2eSession';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabase = createClient(supabaseUrl, supabaseKey);

const TAG = `vc_${Date.now()}`;
let testRiderId: string | null = null;
let testOrderId: string | null = null;
let riderToken: string = '';

test.beforeAll(async () => {
  const hashedPassword = await bcrypt.hash('test123pass', 10);
  const { data: rider, error: riderErr } = await supabase
    .from('riders')
    .insert({
      name: `Rider_${TAG}`,
      phone: `9988${TAG.slice(-6)}`,
      username: `r_${TAG}`,
      password_hash: hashedPassword,
      is_active: true,
      is_online: true,
      current_location: { lat: 24.7975, lng: 85.01 },
      // VC2 posts a ~77 m move; a 5 s-old stamp keeps it under 120 km/h.
      location_updated_at: new Date(Date.now() - 5000).toISOString(),
    })
    .select()
    .single();

  if (riderErr || !rider) throw new Error(`Failed to create test rider: ${riderErr?.message}`);
  testRiderId = rider.id;

  riderToken = await mintRiderToken({
    id: rider.id,
    name: rider.name,
    phone: rider.phone,
  });

  const { data: order, error: orderErr } = await supabase
    .from('orders')
    .insert({
      customer_name: `Cust_${TAG}`,
      customer_phone: '9111122222',
      delivery_address: 'Station Road, Gaya',
      payment_method: 'cod',
      total_amount: 150,
      order_status: 'out_for_delivery',
      pickup_otp_verified_at: new Date().toISOString(),
      rider_id: testRiderId,
      rider_phone: rider.phone,
      rider_started_at: new Date().toISOString(),
      lat: 24.8,
      lng: 85.02,
      items: [{ name: 'Paneer Butter Masala', price: 150, quantity: 1 }],
    })
    .select()
    .single();

  if (orderErr || !order) throw new Error(`Failed to create test order: ${orderErr?.message}`);
  testOrderId = order.id;
});

test.afterAll(async () => {
  if (testOrderId) {
    await supabase.from('orders').delete().eq('id', testOrderId);
  }
  if (testRiderId) {
    await supabase.from('rider_locations').delete().eq('rider_id', testRiderId);
    await supabase.from('riders').delete().eq('id', testRiderId);
  }
});

test.describe('BUG-064 Follow-up Verification Criteria', () => {
  test.describe.configure({ mode: 'serial' });

  /**
   * Ripeness fixtures must live on the DB clock the reader anchors to, and must
   * not move the pin: `trg_rider_location_updated_at` stamps location_updated_at
   * with now() on any current_location change (20261012020000), so a combined
   * update would silently reset the age to fresh.
   */
  async function setFixAgeSeconds(seconds: number): Promise<string> {
    const { error: moveErr } = await supabase
      .from('riders')
      .update({ current_location: { lat: 24.7985, lng: 85.0112 } })
      .eq('id', testRiderId);
    if (moveErr) throw new Error(`pin move failed: ${moveErr.message}`);

    const { data: dbNow, error: nowErr } = await supabase.rpc('db_now');
    if (nowErr || !dbNow) throw new Error(`db_now unavailable: ${nowErr?.message}`);
    const ts = new Date(new Date(dbNow as string).getTime() - seconds * 1000).toISOString();

    const { error: stampErr } = await supabase
      .from('riders')
      .update({ location_updated_at: ts })
      .eq('id', testRiderId);
    if (stampErr) throw new Error(`stamp failed: ${stampErr.message}`);

    const { error: historyErr } = await supabase.from('rider_locations').insert({
      rider_id: testRiderId,
      location: { lat: 24.7985, lng: 85.0112 },
      created_at: ts,
    });
    if (historyErr) throw new Error(`history insert failed: ${historyErr.message}`);

    return ts;
  }

  test.beforeEach(async ({ page }) => {
    await setCustomerSession(page, '9111122222', [testOrderId!]);
  });

  test('VC2 — Client clock drift cannot move the badge (RED · covers P1)', async ({ page, request }) => {
    // 1. Rider posts one real fix via real writer HTTP endpoint
    const postRes = await request.post('/api/rider/location', {
      headers: {
        Authorization: `Bearer ${riderToken}`,
        'Content-Type': 'application/json',
      },
      data: { lat: 24.7981, lng: 85.0105 },
    });
    expect(postRes.ok()).toBe(true);

    // 2. Install clock and navigate to track page
    await page.clock.install();
    await page.goto(`/track/order/${testOrderId}`);
    // Wait until rider location is loaded and map controls render
    // The map is gated behind a tap (2026-11-12 cost fix), so reveal it first.
    await page.getByTestId('show-map-button').click();
    await page.waitForSelector('button[title="Recenter Map"]');

    // 3. Run browser clock forward +5 min while server time advances <= 35s
    await page.clock.fastForward('05:00');

    // VC2 assertion: rider-fix-age is ABSENT (server truth 35s < 60s threshold)
    // In pre-fix code, frozen offset causes badge to appear "Location updated 5 min ago" -> FAILS RED
    const badge = page.getByTestId('rider-fix-age');
    await expect(badge).toBeHidden();
  });

  test('VC4 — Writer death still surfaces the badge truthfully (GUARD · BUG-064 regression)', async ({ page }) => {
    // 1. Writer posted recently (20s ago): badge is absent
    await setFixAgeSeconds(20);

    await page.goto(`/track/order/${testOrderId}`);
    // The map is gated behind a tap (2026-11-12 cost fix), so reveal it first.
    await page.getByTestId('show-map-button').click();
    await page.waitForSelector('button[title="Recenter Map"]');

    // Before 60s: badge is absent
    const badge = page.getByTestId('rider-fix-age');
    await expect(badge).toBeHidden();

    // 2. Writer stopped 65s ago: badge appears "Location updated 1 min ago"
    await setFixAgeSeconds(65);

    await page.reload();
    // The map is gated behind a tap (2026-11-12 cost fix), so reveal it first.
    await page.getByTestId('show-map-button').click();
    await page.waitForSelector('button[title="Recenter Map"]');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText(/Location updated 1 min ago/);

    // 3. Writer stopped 5 min ago: badge says "Location updated 5 min ago"
    await setFixAgeSeconds(300);

    await page.reload();
    // The map is gated behind a tap (2026-11-12 cost fix), so reveal it first.
    await page.getByTestId('show-map-button').click();
    await page.waitForSelector('button[title="Recenter Map"]');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText(/Location updated 5 min ago/);
  });

  test('VC6 — One poll chain, bounded request count (RED · covers P5b)', async ({ page }) => {
    // Every server action POSTs to the page URL, so counting POSTs alone also
    // picks up getCancelPreview and React's double mount. Count only the
    // unified reader (the payload carrying serverNow) to isolate the poll chain.
    let trackingReads = 0;
    page.on('response', (res) => {
      if (res.request().method() !== 'POST' || !res.url().includes(`/track/order/${testOrderId}`)) return;
      res.text().then((text) => {
        if (text.includes('"serverNow"')) trackingReads++;
      }).catch(() => {});
    });

    await page.goto(`/track/order/${testOrderId}`);
    // The map is gated behind a tap (2026-11-12 cost fix), so reveal it first.
    await page.getByTestId('show-map-button').click();
    await page.waitForSelector('button[title="Recenter Map"]');

    // Wait 35s to capture load + 3 poll cycles at 10s cadence
    await page.waitForTimeout(35000);

    // VC6 assertion: <= 5 reads (initial load + mounted-twice dev mount + <=3 polls).
    // A regression to the pre-fix 2 parallel chains (getOrderById +
    // getRiderLocationForOrder) pushes this past 8.
    expect(trackingReads).toBeLessThanOrEqual(5);
  });
});
