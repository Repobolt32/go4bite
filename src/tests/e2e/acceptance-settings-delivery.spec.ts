import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { mintAdminToken } from './authTokens';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
let supabase: ReturnType<typeof createClient>;

const FEE_COLUMNS = [
  'delivery_flat_upto_2_km',
  'delivery_per_km_above_2',
] as const;

const SAVE_NON_DEFAULT = {
  delivery_flat_upto_2_km: 30,
  delivery_per_km_above_2: 20,
};

let priorFees: Record<string, string | number | null> | null = null;
let priorHours: { open_time: string | null; close_time: string | null } | null = null;

async function writeFees(values: Record<string, string | number | null>) {
  const { error } = await supabase.from('app_settings').update(values).eq('id', 'global');
  if (error) throw new Error(`Failed to write app_settings fees: ${error.message}`);
}

test.beforeAll(async () => {
  if (!supabaseUrl || !supabaseKey) {
    throw new Error(
      'E2E env missing — NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY/SUPABASE_SERVICE_ROLE_KEY are required for the delivery settings acceptance spec.',
    );
  }
  supabase = createClient(supabaseUrl, supabaseKey);

  const { data: feeRow, error: feeErr } = await supabase
    .from('app_settings')
    .select(FEE_COLUMNS.join(', '))
    .eq('id', 'global')
    .single();
  if (feeErr || !feeRow) throw new Error(`Failed to snapshot app_settings fees: ${feeErr?.message ?? 'no row'}`);
  priorFees = Object.fromEntries(FEE_COLUMNS.map((col) => [col, feeRow[col] ?? null]));

  const { data: hoursRow, error: hoursErr } = await supabase
    .from('restaurant_settings')
    .select('open_time, close_time')
    .eq('id', 1)
    .single();
  if (hoursErr || !hoursRow) throw new Error(`Failed to snapshot restaurant hours: ${hoursErr?.message ?? 'no row'}`);
  priorHours = { open_time: hoursRow.open_time ?? null, close_time: hoursRow.close_time ?? null };

  await writeFees(SAVE_NON_DEFAULT);
});

test.afterAll(async () => {
  try {
    if (priorFees) await writeFees(priorFees);
  } finally {
    if (supabase && priorHours) {
      const { error } = await supabase.from('restaurant_settings').update(priorHours).eq('id', 1);
      if (error) throw new Error(`Failed to restore restaurant hours: ${error.message}`);
    }
  }
});

test('delivery settings: invalid boundary is rejected, valid save persists, DB reflects it', async ({ page, context }) => {
  test.setTimeout(180_000);

  await context.addCookies([
    { name: 'admin_session', value: await mintAdminToken(), domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' },
  ]);

  await page.goto('/admin/settings?tab=delivery');
  await expect(page.getByRole('button', { name: /save delivery settings/i })).toBeVisible();
  await expect(page.getByLabel('Flat charge up to 2 km (₹)')).toHaveValue('30', { timeout: 90_000 });
  await expect(page.getByLabel('Per-km rate above 2 km (₹/km)')).toHaveValue('20', { timeout: 90_000 });

  await page.getByLabel('Per-km rate above 2 km (₹/km)').fill('10');
  await page.getByRole('button', { name: /save delivery settings/i }).click();
  await expect(page.locator('p[role="alert"]')).toContainText(/at least ₹15\/km/i);
  await expect
    .poll(async () => {
      const { data } = await supabase
        .from('app_settings')
        .select('delivery_per_km_above_2')
        .eq('id', 'global')
        .single();
      return Number(data?.delivery_per_km_above_2);
    })
    .toBe(20);

  await page.getByLabel('Flat charge up to 2 km (₹)').fill('25');
  await page.getByLabel('Per-km rate above 2 km (₹/km)').fill('15');
  await page.getByRole('button', { name: /save delivery settings/i }).click();
  await expect(page.getByText('Delivery settings saved.')).toBeVisible({ timeout: 60_000 });

  const { data, error } = await supabase
    .from('app_settings')
    .select(FEE_COLUMNS.join(', '))
    .eq('id', 'global')
    .single();
  if (error) throw new Error(`Failed to read app_settings fees: ${error.message}`);
  expect({
    delivery_flat_upto_2_km: Number(data?.delivery_flat_upto_2_km),
    delivery_per_km_above_2: Number(data?.delivery_per_km_above_2),
  }).toEqual({
    delivery_flat_upto_2_km: 25,
    delivery_per_km_above_2: 15,
  });
});
