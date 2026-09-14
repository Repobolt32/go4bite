import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

/**
 * Hardened re-run of §2.5a (double-click COD).
 * The batch version asserted the row count immediately after the success
 * redirect — possibly before a trailing duplicate insert committed.
 * This version waits 6s AFTER success, then recounts. Ground truth = DB rows.
 */

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabase = createClient(supabaseUrl, supabaseKey);

const uniqPhone = (prefix: string) => `${prefix}${Date.now().toString().slice(-8)}`;

async function stubGeolocation(page: Page, latitude: number, longitude: number) {
  await page.evaluate(
    ([lat, lng]) => {
      const mockPosition = {
        coords: {
          latitude: lat,
          longitude: lng,
          accuracy: 10,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
        timestamp: Date.now(),
      };
      navigator.geolocation.getCurrentPosition = (success) => {
        success(mockPosition as GeolocationPosition);
      };
      navigator.geolocation.watchPosition = (success) => {
        success(mockPosition as GeolocationPosition);
        return 1;
      };
      navigator.geolocation.clearWatch = () => {};
    },
    [latitude, longitude] as const,
  );
}

const GEO_NEAR = { latitude: 24.7975, longitude: 85.01 } as const;

test('repro: rapid double-click on COD creates exactly one order (recounted after settle)', async ({
  page,
  context,
}: {
  page: Page;
  context: BrowserContext;
}) => {
  test.setTimeout(150000);
  const phone = uniqPhone('96');
  try {
    await context.grantPermissions(['geolocation']);
    await page.goto('/');
    await page.waitForSelector('button[aria-label^="Add"]', { timeout: 30000 });
    await page.locator('button[aria-label^="Add"]').first().click();
    await page.waitForSelector('a[href="/checkout"]', { timeout: 15000 });
    await page.click('a[href="/checkout"]');
    await page.waitForURL('/checkout', { timeout: 15000 });
    await page.waitForSelector('#customer-name', { timeout: 15000 });
    await page.fill('#customer-name', 'Repro 2.5a');
    await page.fill('#customer-phone', phone);
    await page.fill('#delivery-address', '456 Sweep Road, Test City');
    await stubGeolocation(page, GEO_NEAR.latitude, GEO_NEAR.longitude);
    await page.click('button:has-text("Detect Location")');
    await expect
      .poll(
        async () => {
          const el = page.locator('p.text-xs.font-bold.mt-2');
          const text = ((await el.textContent().catch(() => '')) || '').toLowerCase();
          if (text.includes('verified') || text.includes('in range')) return 'verified';
          return text.slice(0, 80);
        },
        { timeout: 30000, intervals: [500] },
      )
      .toBe('verified');
    const cod = page.locator('button:has-text("Cash on Delivery")');
    await expect(cod).toBeEnabled({ timeout: 30000 });
    await cod.dblclick();
    await page.waitForURL(/\/checkout\/success/, { timeout: 60000 });
    // Let any trailing duplicate insert land before counting.
    await page.waitForTimeout(6000);
    const { data } = await supabase
      .from('orders')
      .select('id, created_at')
      .eq('customer_phone', phone)
      .order('created_at', { ascending: true });
    console.log(`REPRO phone=${phone} rows=${JSON.stringify(data)}`);
    expect(data ?? []).toHaveLength(1);
  } finally {
    const { data } = await supabase.from('orders').select('id').eq('customer_phone', phone);
    for (const row of data ?? []) {
      await supabase.from('order_items').delete().eq('order_id', (row as { id: string }).id);
      await supabase.from('orders').delete().eq('id', (row as { id: string }).id);
    }
  }
});
