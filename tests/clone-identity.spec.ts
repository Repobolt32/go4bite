import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { createE2EClient, ensureE2EMenu } from '../src/tests/e2e/e2eMenuSeed';

/**
 * Clone-identity gate: proves a fresh clone serves ITS OWN env/DB config,
 * not template fallbacks. All expectations come from the clone's env vars
 * and DB rows at runtime — no restaurant-specific values in this file.
 * Read-only: no orders placed, no global settings mutated.
 */

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabase = createClient(supabaseUrl, supabaseKey);

const BRAND = process.env.NEXT_PUBLIC_RESTO_NAME || 'Restaurant';
const RESTO_PHONE = process.env.NEXT_PUBLIC_RESTO_PHONE || '';

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test.beforeAll(async () => {
  await ensureE2EMenu(createE2EClient());
});

// Coordinates the clone actually serves: DB app_settings (clone-config.sql)
// wins, env is the fallback, defaults match the app's own fallback.
async function cloneCoords(): Promise<{ lat: number; lng: number; radiusKm: number }> {
  const { data } = await supabase.from('app_settings').select('resto_lat, resto_lng').eq('id', '1').single();
  const { data: global } = await supabase.from('app_settings').select('max_delivery_radius').eq('id', 'global').single();
  const lat = Number(data?.resto_lat ?? process.env.NEXT_PUBLIC_RESTO_LAT ?? 24.7975);
  const lng = Number(data?.resto_lng ?? process.env.NEXT_PUBLIC_RESTO_LNG ?? 85.01);
  const radiusKm = Number(global?.max_delivery_radius ?? 10);
  return { lat, lng, radiusKm };
}

async function seedCartCheckout(page: Page) {
  await page.goto('/');
  await page.waitForSelector('button[aria-label^="Add"]', { timeout: 30000 });
  await page.locator('button[aria-label^="Add"]').first().click();
  await page.waitForSelector('a[href="/checkout"]', { timeout: 15000 });
  await page.click('a[href="/checkout"]');
  await page.waitForURL('/checkout', { timeout: 15000 });
  await page.waitForSelector('#customer-name', { timeout: 15000 });
}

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

test.describe('clone identity: brand surfaces', () => {
  test('home page title carries the clone brand from env', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(new RegExp(escapeRegex(BRAND)));
  });

  test('admin login shows the clone brand', async ({ page }) => {
    await page.goto('/admin/login');
    await expect(page.getByText(new RegExp(`${escapeRegex(BRAND)} Secure Protocol`))).toBeVisible({ timeout: 30000 });
  });

  test('terms and privacy show clone brand, phone wired only when configured', async ({ page }) => {
    // The brand appears in both the intro and the contact paragraph; .first()
    // keeps the strict-mode locator unambiguous.
    await page.goto('/terms');
    await expect(page.getByText(new RegExp(escapeRegex(BRAND))).first()).toBeVisible({ timeout: 30000 });
    await page.goto('/privacy');
    await expect(page.getByText(new RegExp(escapeRegex(BRAND))).first()).toBeVisible({ timeout: 30000 });

    const telLinks = page.locator('a[href^="tel:"]');
    if (RESTO_PHONE) {
      await expect(telLinks.first()).toHaveAttribute('href', new RegExp(escapeRegex(RESTO_PHONE.replace(/\s/g, ''))));
    } else {
      await expect(telLinks).toHaveCount(0);
    }
  });
});

test.describe('clone identity: menu', () => {
  test('home renders the clone DB menu, not template leftovers', async ({ page }) => {
    const { data: dbItems } = await supabase.from('menu_items').select('name').eq('is_available', true);
    expect(dbItems?.length ?? 0).toBeGreaterThan(0);

    await page.goto('/');
    await page.waitForSelector('nav[aria-label="Customer navigation"]', { timeout: 30000 });

    // The Home tab shows only featured dishes; the full menu is the Menu tab.
    await page
      .locator('nav[aria-label="Customer navigation"]')
      .getByRole('button', { name: 'Menu' })
      .click();
    await expect(page.locator('section[aria-label="Menu"]')).toBeVisible({ timeout: 15000 });
    await page.waitForSelector('button[aria-label$=" to cart"]', { timeout: 30000 });

    const domNames = await page.locator('button[aria-label$=" to cart"]').evaluateAll((els) =>
      els
        .map((el) => (el.getAttribute('aria-label') || '').replace(/^Add /, '').replace(/ to cart$/, ''))
        .filter(Boolean),
    );
    expect(domNames.length).toBeGreaterThan(0);

    const dbNames = new Set(dbItems!.map((item) => item.name));
    // The real template-leftover check: nothing rendered may be absent from
    // the clone's own DB.
    const strays = domNames.filter((name) => !dbNames.has(name));
    expect(strays, `menu items not in the clone DB: ${strays.join(', ')}`).toEqual([]);

    const domSet = new Set(domNames);
    const missing = dbItems!.filter((item) => !domSet.has(item.name));
    expect(missing.map((item) => item.name)).toEqual([]);
  });
});

test.describe('clone identity: geofence', () => {
  test('checkout accepts a pin inside the clone radius, enables COD', async ({ page }) => {
    test.setTimeout(120000);
    const { lat, lng } = await cloneCoords();
    await seedCartCheckout(page);
    await page.fill('#customer-name', 'Clone Geo Near');
    await page.fill('#customer-phone', `93${Date.now().toString().slice(-8)}`);
    await page.fill('#delivery-address', 'Clone Test Road, Near Pin');
    await stubGeolocation(page, lat + 0.01, lng);
    await page.click('button:has-text("Detect Location")');
    await expect
      .poll(
        async () => {
          const el = page.locator('p.text-xs.font-bold.mt-2');
          const text = ((await el.textContent().catch(() => '')) || '').toLowerCase();
          if (text.includes("don't deliver")) return 'out-of-range';
          if (text.includes('verified') || text.includes('in range')) return 'verified';
          return text.slice(0, 80);
        },
        { timeout: 30000, intervals: [500] },
      )
      .toBe('verified');
    // E2E server runs with NEXT_PUBLIC_ENABLE_COD=true; the off-path server
    // rejection is unit-covered (vc-3.1), so here COD must be offered.
    await expect(page.locator('button:has-text("Cash on Delivery")')).toBeEnabled({ timeout: 15000 });
  });

  test('checkout rejects a pin beyond the clone radius from DB config', async ({ page }) => {
    test.setTimeout(120000);
    const { lat, lng, radiusKm } = await cloneCoords();
    // ~1.5x the configured radius (+1km margin) north of the clone pin,
    // computed so the test holds for any clone radius, not just the default.
    const farOffsetDeg = (radiusKm * 1.5 + 1) / 111;
    await seedCartCheckout(page);
    await page.fill('#customer-name', 'Clone Geo Far');
    await page.fill('#customer-phone', `94${Date.now().toString().slice(-8)}`);
    await page.fill('#delivery-address', 'Clone Test Road, Far Pin');
    await stubGeolocation(page, lat + farOffsetDeg, lng);
    await page.click('button:has-text("Detect Location")');
    await expect(page.locator('p.text-xs.font-bold.mt-2')).toContainText(/don't deliver in this area/i, {
      timeout: 30000,
    });
    await expect(page.locator('input[name="lat"]')).toHaveCount(0);
    await expect(page.locator('button:has-text("Cash on Delivery")')).toBeDisabled();
  });
});
