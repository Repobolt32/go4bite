import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { mintAdminToken } from './authTokens';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabase = createClient(supabaseUrl, supabaseKey);

const SAVE_NON_DEFAULT = {
  delivery_fee_upto_2_km: '40',
  delivery_fee_upto_3_km: '50',
  delivery_fee_upto_5_km: '60',
  delivery_fee_after_5_base: '20',
  delivery_fee_after_5_per_km: '9',
};
const RESET_DEFAULTS = {
  delivery_fee_upto_2_km: '30',
  delivery_fee_upto_3_km: '35',
  delivery_fee_upto_5_km: '45',
  delivery_fee_after_5_base: '15',
  delivery_fee_after_5_per_km: '7',
};

async function writeFees(values: Record<string, string>) {
  const { error } = await supabase.from('app_settings').update(values).eq('id', 'global');
  if (error) throw new Error(`Failed to write app_settings fees: ${error.message}`);
}

test.beforeAll(async () => {
  if (!supabaseUrl || !supabaseKey) {
    throw new Error(
      'E2E env missing — NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY/SUPABASE_SERVICE_ROLE_KEY are required for the delivery settings acceptance spec.',
    );
  }
  await writeFees(SAVE_NON_DEFAULT);
});

test.afterAll(async () => {
  await writeFees(RESET_DEFAULTS);
});

test('delivery settings: invalid cadence is rejected, valid save persists, DB reflects it', async ({ page, context }) => {
  test.setTimeout(120_000);

  await context.addCookies([
    { name: 'admin_session', value: await mintAdminToken(), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' },
  ]);

  await page.goto('/admin/settings?tab=delivery');
  await expect(page.getByRole('button', { name: /save delivery settings/i })).toBeVisible();
  await expect(page.getByLabel('Delivery fee up to 3 km')).toHaveValue('50');

  await page.getByLabel('Delivery fee up to 2 km').fill('90');
  await page.getByRole('button', { name: /save delivery settings/i }).click();
  await expect(page.locator('p[role="alert"]')).toContainText(/monotonic|non-decreasing|Fee slabs/i);
  await expect
    .poll(async () => {
      const { data } = await supabase
        .from('app_settings')
        .select('delivery_fee_upto_2_km')
        .eq('id', 'global')
        .single();
      return Number(data?.delivery_fee_upto_2_km);
    })
    .toBe(40);

  await page.getByLabel('Delivery fee up to 2 km').fill('40');
  await page.getByRole('button', { name: /save delivery settings/i }).click();
  await expect(page.getByText('Delivery settings saved.')).toBeVisible();

  const { data, error } = await supabase
    .from('app_settings')
    .select(
      'delivery_fee_upto_2_km, delivery_fee_upto_3_km, delivery_fee_upto_5_km, delivery_fee_after_5_base, delivery_fee_after_5_per_km',
    )
    .eq('id', 'global')
    .single();
  if (error) throw new Error(`Failed to read app_settings fees: ${error.message}`);
  expect({
    delivery_fee_upto_2_km: Number(data?.delivery_fee_upto_2_km),
    delivery_fee_upto_3_km: Number(data?.delivery_fee_upto_3_km),
    delivery_fee_upto_5_km: Number(data?.delivery_fee_upto_5_km),
    delivery_fee_after_5_base: Number(data?.delivery_fee_after_5_base),
    delivery_fee_after_5_per_km: Number(data?.delivery_fee_after_5_per_km),
  }).toEqual({
    delivery_fee_upto_2_km: 40,
    delivery_fee_upto_3_km: 50,
    delivery_fee_upto_5_km: 60,
    delivery_fee_after_5_base: 20,
    delivery_fee_after_5_per_km: 9,
  });
});
