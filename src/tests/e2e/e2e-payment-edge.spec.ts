import { test, expect, type Locator, type Page, type Frame } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { ensureE2EMenu } from './e2eMenuSeed';
import { openCheckout } from './checkoutHelpers';

/**
 * Phase 1 payment edge cases (manual_testing.md Part 1: H-PAY-01..05, C-MONEY-05).
 * - Card method end-to-end capture (H-PAY-01).
 * - Declined card keeps order retryable; UPI retry completes the SAME row (H-PAY-02/03).
 * - Dismiss + retry reuses one order row and the same Razorpay order id.
 * - Dismiss + cart change creates a second order; the first stays pending.
 * - Checkout method tabs render (Card + UPI).
 *
 * NOTE: Razorpay checkout iframe internals (method tabs / card inputs) are the
 * least stable selectors in this suite â€” treat failures here as selector drift
 * first, app bugs second.
 */

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabase = createClient(supabaseUrl, supabaseKey);

const RAZORPAY_KEY_ID = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '';
const RAZORPAY_SKIP_REASON =
  'requires RAZORPAY_* test keys (online payment is disabled without them)';

const SUCCESS_CARD = '4100280000001007';
const DECLINE_CARD = '4000000000000002';
const CARD_EXPIRY = '12/30';
const CARD_CVV = '123';

const phonesUsed: string[] = [];

test.beforeAll(async () => {
  await ensureE2EMenu(supabase);
});

test.afterAll(async () => {
  for (const phone of phonesUsed) {
    const { data } = await supabase.from('orders').select('id').eq('customer_phone', phone);
    for (const row of data ?? []) {
      await supabase.from('order_items').delete().eq('order_id', row.id);
      await supabase.from('orders').delete().eq('id', row.id);
    }
  }
});

type RzpCall = { order_id?: string; amount?: number; key?: string };

async function readRzpCalls(page: Page): Promise<RzpCall[]> {
  return page.evaluate(() => {
    const calls = (window as unknown as { __rzpCalls?: RzpCall[] }).__rzpCalls;
    return calls ?? [];
  });
}

async function stubGeolocationSuccess(page: Page) {
  const lat = Number(process.env.NEXT_PUBLIC_RESTO_LAT ?? 24.7975) + 0.01;
  const lng = Number(process.env.NEXT_PUBLIC_RESTO_LNG ?? 85.01) + 0.01;
  await page.evaluate(
    ({ lat, lng }) => {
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
    { lat, lng },
  );
}

async function openCheckoutViaMenu(page: Page) {
  await openCheckout(page);
}

async function fillContact(page: Page, phone: string, name = 'E2E Payment Edge') {
  await page.fill('#customer-name', name);
  await page.fill('#customer-phone', phone);
  await page.fill('#delivery-address', '789 Edge Road, Test City');
}

async function verifyLocation(page: Page) {
  await stubGeolocationSuccess(page);
  await page.click('button:has-text("Detect Location")');
  await expect(page.locator('input[name="lat"]')).toHaveCount(1, { timeout: 20000 });
}

async function payButton(page: Page) {
  const button = page.locator('button:has-text("Pay & Order")');
  await expect(button).toBeEnabled({ timeout: 30000 });
  return button;
}

async function openRazorpayFrame(page: Page) {
  const confirm = page.locator('[data-testid="price-confirm"]');
  await confirm.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  if (await confirm.isVisible()) await confirm.click();
  await expect
    .poll(() => page.frames().some((frame) => frame.url().includes('razorpay')), {
      timeout: 30000,
      intervals: [500],
    })
    .toBe(true);
  const frame = page.frames().find((f) => f.url().includes('razorpay'));
  expect(frame).toBeTruthy();
  return frame!;
}

async function payWithCard(page: Page, frame: Frame, card: string, bankResult: 'Success' | 'Failure' = 'Success') {
  await frame.locator('[role="button"][data-testid="card"]').click();
  const number = frame.locator('input[name="card.number"]');
  await expect(number).toBeVisible({ timeout: 15000 });
  await number.fill(card);
  await frame.locator('input[name="card.expiry"]').fill(CARD_EXPIRY);
  await frame.locator('input[name="card.cvv"]').fill(CARD_CVV);
  const email = frame.locator('input[name="email"]');
  await email.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  if (await email.isVisible().catch(() => false)) await email.fill('e2e-payment-edge@example.com');
  await submitCard(page, frame, bankResult);
}

async function submitCard(page: Page, frame: Frame, bankResult: 'Success' | 'Failure') {
  let popup: Page | null = null;
  page.waitForEvent('popup', { timeout: 45000 }).then((p) => { popup = p; }).catch(() => {});
  await frame.getByRole('button', { name: 'Continue', exact: true }).last().click();
  const maybeLater = frame.getByRole('button', { name: 'Maybe later' }).first();
  await maybeLater.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  if (await maybeLater.isVisible().catch(() => false)) await maybeLater.click();

  if (bankResult === 'Failure') {
    // A declined card is rejected inline: Razorpay shows a visible terminal
    // error instead of the bank simulator's Failure button. Match visible text
    // only — the frame's textContent also contains hidden script/bootstrap copy
    // (e.g. "failed" in an error-handler string) and matches immediately.
    const decline = frame
      .getByText(/payment could not be completed|international cards are not supported|payment failed|declined/i)
      .filter({ visible: true })
      .first();
    await expect(decline).toBeVisible({ timeout: 45000 });
    return;
  }

  // Razorpay's bank-result control can appear in a popup or a nested frame.
  let target: Locator | null = null;
  await expect
    .poll(
      async () => {
        const surfaces: Array<Page | Frame> = popup ? [popup, ...page.frames()] : page.frames();
        for (const surface of surfaces) {
          const bankButton = surface.getByRole('button', { name: bankResult, exact: true }).first();
          if (await bankButton.isVisible().catch(() => false)) {
            target = bankButton;
            return true;
          }
        }
        return false;
      },
      { timeout: 45000, intervals: [500] },
    )
    .toBe(true);

  // Clicking tears down Razorpay's frame as soon as the result is accepted, so
  // a navigation error here is not a delivery failure; the caller asserts the
  // resulting payment state.
  if (target) await target.click({ timeout: 15000 }).catch(() => {});
}

/**
 * Razorpay checkout v2 dismiss path: the top-right control is
 * `[data-testid="checkout-close"]` (`title="Close Checkout"`), followed by an
 * "Are you sure you want to exit?" confirmation with "Yes, exit".
 *
 * A pointer click on the close control never lands: Razorpay's own layout layer
 * (`div.z-[60]` content columns) covers it, so Playwright reports the descendant
 * as intercepting pointer events for the full action timeout. Dispatching the
 * click event on the element skips hit-testing and still fires the handler.
 */
async function dismissRazorpayModal(page: Page, frame: Frame) {
  const close = frame.locator('[data-testid="checkout-close"]');
  await expect(close).toBeVisible({ timeout: 15000 });
  await close.dispatchEvent('click');
  const exit = frame.getByRole('button', { name: 'Yes, exit', exact: true });
  await expect(exit).toBeVisible({ timeout: 15000 });
  await exit.click();
  // Razorpay keeps its frame's DOM after exit, so assert on the page: the
  // overlay iframe must stop covering the app's Pay & Order button.
  await expect(page.locator('iframe.razorpay-checkout-frame')).toBeHidden({ timeout: 15000 });
}

async function readOrder(orderId: string) {
  const { data } = await supabase
    .from('orders')
    .select(
      'id, order_status, payment_status, razorpay_order_id, razorpay_payment_id, total_amount, payment_method',
    )
    .eq('id', orderId)
    .maybeSingle();
  return data as
    | {
        id: string;
        order_status: string;
        payment_status: string;
        razorpay_order_id: string | null;
        razorpay_payment_id: string | null;
        total_amount: number;
        payment_method: string;
      }
    | null;
}

async function ordersByPhone(phone: string) {
  const { data } = await supabase
    .from('orders')
    .select('id, payment_status, order_status, razorpay_order_id')
    .eq('customer_phone', phone);
  return (data ?? []) as Array<{
    id: string;
    payment_status: string;
    order_status: string;
    razorpay_order_id: string | null;
  }>;
}

test.describe('e2e payment edge cases', () => {
  test.skip(!RAZORPAY_KEY_ID, RAZORPAY_SKIP_REASON);

  test('H-PAY-01 card capture completes end to end', async ({ page }) => {
    test.setTimeout(180000);
    const phone = `91${Date.now().toString().slice(-8)}`;
    phonesUsed.push(phone);

    await openCheckoutViaMenu(page);
    await fillContact(page, phone);
    await verifyLocation(page);
    await (await payButton(page)).click();

    const frame = await openRazorpayFrame(page);
    await payWithCard(page, frame, SUCCESS_CARD);

    await page.waitForURL(/\/checkout\/success/, { timeout: 120000 });
    const orderIdFromUrl = new URL(page.url()).searchParams.get('order_id');
    expect(orderIdFromUrl).toBeTruthy();

    await expect.poll(async () => (await readOrder(orderIdFromUrl!))?.payment_status, { timeout: 30000 }).toBe('paid');
    const row = await readOrder(orderIdFromUrl!);
    expect(row?.order_status).toBe('confirmed');
    expect(row?.payment_method).toBe('online');
    expect(row?.razorpay_payment_id).toMatch(/^pay_/);
    expect(row?.razorpay_order_id).toMatch(/^order_/);

    phonesUsed.splice(phonesUsed.indexOf(phone), 1);
    await supabase.from('order_items').delete().eq('order_id', row!.id);
    await supabase.from('orders').delete().eq('id', row!.id);
  });

  test('H-PAY-02 declined card is retryable; card retry completes the same order', async ({ page }) => {
    test.setTimeout(240000);
    const phone = `92${Date.now().toString().slice(-8)}`;
    phonesUsed.push(phone);

    await openCheckoutViaMenu(page);
    await fillContact(page, phone);
    await verifyLocation(page);
    await (await payButton(page)).click();

    const frame = await openRazorpayFrame(page);
    await payWithCard(page, frame, DECLINE_CARD, 'Failure');

    await expect(page.locator('input[name="lat"]')).toHaveCount(1, { timeout: 20000 });
    await dismissRazorpayModal(page, frame);

    // The app's payment.failed handler must surface the decline and unlock a
    // retry on the same order row.
    await expect(
      page
        .getByText(/international cards are not supported|payment could not be completed|payment failed|declined/i)
        .filter({ visible: true })
        .first(),
    ).toBeVisible({ timeout: 45000 });
    await (await payButton(page)).click();
    const retryFrame = await openRazorpayFrame(page);
    await payWithCard(page, retryFrame, SUCCESS_CARD);

    await page.waitForURL(/\/checkout\/success/, { timeout: 120000 });
    const orderIdFromUrl = new URL(page.url()).searchParams.get('order_id');
    expect(orderIdFromUrl).toBeTruthy();

    await expect.poll(async () => (await readOrder(orderIdFromUrl!))?.payment_status, { timeout: 30000 }).toBe('paid');
    const rows = await ordersByPhone(phone);
    expect(rows.length).toBe(1);
    expect(rows[0].payment_status).toBe('paid');
    expect(rows[0].order_status).toBe('confirmed');

    phonesUsed.splice(phonesUsed.indexOf(phone), 1);
    await supabase.from('order_items').delete().eq('order_id', rows[0].id);
    await supabase.from('orders').delete().eq('id', rows[0].id);
  });

  test('H-PAY-03 dismissed popup + retry reuses one order and one razorpay_order_id', async ({ page }) => {
    test.setTimeout(120000);
    const phone = `93${Date.now().toString().slice(-8)}`;
    phonesUsed.push(phone);

    await page.route('https://checkout.razorpay.com/**', async (route) => {
      await route.fulfill({
        contentType: 'application/javascript',
        body: `window.__rzpCalls=[];window.Razorpay=function(o){window.__rzpCalls.push(o);this.on=function(){};this.open=function(){var m=o&&o.modal&&o.modal.ondismiss;if(m)setTimeout(m,300);};};`,
      });
    });

    await openCheckoutViaMenu(page);
    await fillContact(page, phone);
    await verifyLocation(page);
    await (await payButton(page)).click();
    await expect(page.locator('input[name="lat"]')).toHaveCount(1, { timeout: 20000 });

    await expect
      .poll(async () => (await readRzpCalls(page)).length, { timeout: 30000, intervals: [500] })
      .toBeGreaterThanOrEqual(1);
    await (await payButton(page)).click();
    await expect
      .poll(async () => (await readRzpCalls(page)).length, { timeout: 30000, intervals: [500] })
      .toBeGreaterThanOrEqual(2);

    const rows = await ordersByPhone(phone);
    const calls = await readRzpCalls(page);
    expect(rows.length).toBe(1);
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls[0].order_id).toBeTruthy();
    expect(calls[0].order_id).toBe(calls[1].order_id);
    expect(rows[0].razorpay_order_id).toBe(calls[0].order_id);

    phonesUsed.splice(phonesUsed.indexOf(phone), 1);
    await supabase.from('order_items').delete().eq('order_id', rows[0].id);
    await supabase.from('orders').delete().eq('id', rows[0].id);
  });

  test('C-PAY-04 dismissed popup + changed cart creates a second order', async ({ page }) => {
    test.setTimeout(120000);
    const phone = `94${Date.now().toString().slice(-8)}`;
    phonesUsed.push(phone);

    await page.route('https://checkout.razorpay.com/**', async (route) => {
      await route.fulfill({
        contentType: 'application/javascript',
        body: `window.__rzpCalls=[];window.Razorpay=function(o){window.__rzpCalls.push(o);this.on=function(){};this.open=function(){var m=o&&o.modal&&o.modal.ondismiss;if(m)setTimeout(m,300);};};`,
      });
    });

    await openCheckoutViaMenu(page);
    await fillContact(page, phone);
    await verifyLocation(page);
    await (await payButton(page)).click();
    await expect(page.locator('input[name="lat"]')).toHaveCount(1, { timeout: 20000 });
    await expect
      .poll(async () => (await ordersByPhone(phone)).length, { timeout: 30000, intervals: [500] })
      .toBeGreaterThanOrEqual(1);

    // Add a different item so the cart change creates a second order.
    await openCheckout(page, { itemIndex: 1 });
    await fillContact(page, phone);
    await verifyLocation(page);
    await (await payButton(page)).click();
    await expect(page.locator('input[name="lat"]')).toHaveCount(1, { timeout: 20000 });
    await expect
      .poll(async () => (await ordersByPhone(phone)).length, { timeout: 30000, intervals: [500] })
      .toBeGreaterThanOrEqual(2);

    const rows = await ordersByPhone(phone);
    expect(rows.length).toBe(2);
    for (const row of rows) {
      expect(row.order_status).toBe('created');
      expect(row.payment_status).toBe('pending');
    }

    phonesUsed.splice(phonesUsed.indexOf(phone), 1);
    for (const row of rows) {
      await supabase.from('order_items').delete().eq('order_id', row.id);
      await supabase.from('orders').delete().eq('id', row.id);
    }
  });

  test('H-PAY-05 checkout offers Card and UPI methods', async ({ page }) => {
    test.setTimeout(120000);
    const phone = `95${Date.now().toString().slice(-8)}`;
    phonesUsed.push(phone);

    await openCheckoutViaMenu(page);
    await fillContact(page, phone);
    await verifyLocation(page);
    await (await payButton(page)).click();

    const frame = await openRazorpayFrame(page);
    await expect(frame.locator('[role="button"][data-testid="card"]')).toBeVisible({ timeout: 20000 });
    await expect(frame.locator('[role="button"][data-testid="upi"]').first()).toBeVisible({ timeout: 10000 });

    await page.goto('/checkout');
    const rows = await ordersByPhone(phone);
    phonesUsed.splice(phonesUsed.indexOf(phone), 1);
    for (const row of rows) {
      await supabase.from('order_items').delete().eq('order_id', row.id);
      await supabase.from('orders').delete().eq('id', row.id);
    }
  });
});
