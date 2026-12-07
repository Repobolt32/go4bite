import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: { from: mocks.from },
}));

vi.mock('@/lib/auth', () => ({
  verifyCustomerSession: vi.fn(async () => ({
    success: true,
    session: { phone: '', orderIds: ['ce829371-28e3-4095-be54-7cbd25aa3ce7'], phoneVerified: false },
  })),
}));

vi.mock('@/lib/rateLimit', () => ({
  rateLimit: mocks.rateLimit,
}));

const refundMocks = vi.hoisted(() => ({ loadRazorpayClient: vi.fn() }));

vi.mock('@/lib/refundExecution', () => ({
  loadRazorpayClient: refundMocks.loadRazorpayClient,
}));

import { getCancelPreview } from '@/app/actions/trackActions';

const ORDER_ID = 'ce829371-28e3-4095-be54-7cbd25aa3ce7';
const TENANT_ID = '03726470-8ba5-452a-9857-736466f77c99';

function chain(result: unknown) {
  const q: Record<string, unknown> = {};
  q.select = vi.fn().mockReturnValue(q);
  q.eq = vi.fn().mockReturnValue(q);
  q.single = vi.fn().mockResolvedValue({ data: result, error: null });
  q.maybeSingle = vi.fn().mockResolvedValue({ data: result, error: null });
  return q;
}

function stubDb(orderOverrides: Record<string, unknown> = {}, settings?: { cancellation_fee: number }) {
  const order = {
    id: ORDER_ID,
    items: [{ name: 'Thali', quantity: 1, price: 500 }],
    total_amount: 545,
    payment_method: 'online',
    payment_status: 'paid',
    order_status: 'preparing',
    created_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    rider_id: 'rider-1',
    delivery_fee: 45,
    discount_amount: 0,
    restaurant_id: TENANT_ID,
    ...orderOverrides,
  };
  const profile = { tax_enabled: true, gst_rate: 5 };

  mocks.from.mockImplementation((table: string) => {
    if (table === 'orders') return chain(order);
    if (table === 'restaurant_profile') return chain(profile);
    if (table === 'restaurant_settings') return chain(settings ?? { cancellation_fee: 0 });
    return chain(null);
  });
}

describe('getCancelPreview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rateLimit.mockReturnValue({ allowed: true, remaining: 9 });
    refundMocks.loadRazorpayClient.mockResolvedValue(null);
  });

  function stubProviderPayment(payment: Record<string, unknown> | null) {
    refundMocks.loadRazorpayClient.mockResolvedValue({
      payments: {
        fetch: payment
          ? vi.fn().mockResolvedValue(payment)
          : vi.fn().mockRejectedValue(new Error('provider unavailable')),
      },
    });
  }

  it('returns the exact stage-2 refund (keeping delivery fee, refunding food GST) and itemised breakdown', async () => {
    stubDb();
    const res = await getCancelPreview(ORDER_ID);
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data).toEqual({
      stage: 2,
      refundAmount: 500,
      keptDeliveryFee: 45,
      foodGst: 23.81,
      cancellationFee: 0,
      totalAmount: 545,
      gatewayFee: 0,
      itemsSubtotal: 500,
      discountAmount: 0,
      deliveryFee: 45,
      taxEnabled: true,
      taxRate: 5,
    });
  });

  it('returns a stage-3 preview that retains delivery fee and refunds food GST', async () => {
    stubDb({ order_status: 'out_for_delivery' });
    const res = await getCancelPreview(ORDER_ID);
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data).toEqual({
      stage: 3,
      refundAmount: 500,
      keptDeliveryFee: 45,
      foodGst: 23.81,
      cancellationFee: 0,
      totalAmount: 545,
      gatewayFee: 0,
      itemsSubtotal: 500,
      discountAmount: 0,
      deliveryFee: 45,
      taxEnabled: true,
      taxRate: 5,
    });
  });

  it('returns null preview for a COD order — no refund exists', async () => {
    stubDb({ payment_method: 'cod' });
    const res = await getCancelPreview(ORDER_ID);
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data).toBeNull();
  });

  it('skips the tax query when the order has no restaurant_id', async () => {
    stubDb({ restaurant_id: null });
    const res = await getCancelPreview(ORDER_ID);
    expect(res.success).toBe(true);
    const profileCalls = mocks.from.mock.calls.filter((t: string) => t[0] === 'restaurant_profile');
    expect(profileCalls.length).toBe(0);
  });

  it('returns not_found for an order outside the session', async () => {
    const { verifyCustomerSession } = await import('@/lib/auth');
    vi.mocked(verifyCustomerSession).mockResolvedValueOnce({
      success: true,
      session: { phone: '', orderIds: [], phoneVerified: false },
    } as never);
    const res = await getCancelPreview(ORDER_ID);
    expect(res.success).toBe(false);
  });

  it('uses stored tax in exclusive mode and keeps delivery fee for stage 2 without querying profile', async () => {
    stubDb({
      items: [{ name: 'Thali', quantity: 1, price: 200 }],
      total_amount: 250,
      delivery_fee: 40,
      tax_amount: 10,
      tax_rate: 5,
    });
    const res = await getCancelPreview(ORDER_ID);
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data).toEqual({
      stage: 2,
      refundAmount: 210,
      keptDeliveryFee: 40,
      foodGst: 10,
      cancellationFee: 0,
      totalAmount: 250,
      gatewayFee: 0,
      itemsSubtotal: 200,
      discountAmount: 0,
      deliveryFee: 40,
      taxEnabled: true,
      taxRate: 5,
    });
    const profileCalls = mocks.from.mock.calls.filter((t: string) => t[0] === 'restaurant_profile');
    expect(profileCalls.length).toBe(0);
  });

  it('uses stored tax in exclusive mode and keeps delivery fee (refunding GST) for stage 3 without querying profile', async () => {
    stubDb({
      items: [{ name: 'Thali', quantity: 1, price: 200 }],
      total_amount: 250,
      delivery_fee: 40,
      tax_amount: 10,
      tax_rate: 5,
      order_status: 'out_for_delivery',
    });
    const res = await getCancelPreview(ORDER_ID);
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data).toEqual({
      stage: 3,
      refundAmount: 210,
      keptDeliveryFee: 40,
      foodGst: 10,
      cancellationFee: 0,
      totalAmount: 250,
      gatewayFee: 0,
      itemsSubtotal: 200,
      discountAmount: 0,
      deliveryFee: 40,
      taxEnabled: true,
      taxRate: 5,
    });
    const profileCalls = mocks.from.mock.calls.filter((t: string) => t[0] === 'restaurant_profile');
    expect(profileCalls.length).toBe(0);
  });

  it('hides GST in preview when tax is off (tax_amount = 0)', async () => {
    stubDb({
      items: [{ name: 'Thali', quantity: 1, price: 200 }],
      total_amount: 240,
      delivery_fee: 40,
      tax_amount: 0,
      tax_rate: 0,
    });
    const res = await getCancelPreview(ORDER_ID);
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data).toEqual({
      stage: 2,
      refundAmount: 200,
      keptDeliveryFee: 40,
      foodGst: 0,
      cancellationFee: 0,
      totalAmount: 240,
      gatewayFee: 0,
      itemsSubtotal: 200,
      discountAmount: 0,
      deliveryFee: 40,
      taxEnabled: false,
      taxRate: 0,
    });
  });

  it('preview subtracts the configured fee and delivery fee (stage 2)', async () => {
    stubDb(undefined, { cancellation_fee: 45 });
    const res = await getCancelPreview(ORDER_ID);
    expect(res).toMatchObject({
      success: true,
      data: { stage: 2, refundAmount: 455, keptDeliveryFee: 45, foodGst: 23.81, cancellationFee: 45, totalAmount: 545 },
    });
  });

  it('shows the provider gateway fee and nets it once from the display refund (stage 2)', async () => {
    stubDb({ razorpay_payment_id: 'pay_preview' });
    stubProviderPayment({ amount: 54500, amount_refunded: 0, fee: 1498 });

    const res = await getCancelPreview(ORDER_ID);

    expect(res).toEqual({
      success: true,
      data: {
        stage: 2,
        refundAmount: 485.02,
        keptDeliveryFee: 45,
        foodGst: 23.81,
        cancellationFee: 0,
        totalAmount: 545,
        gatewayFee: 14.98,
        itemsSubtotal: 500,
        discountAmount: 0,
        deliveryFee: 45,
        taxEnabled: true,
        taxRate: 5,
      },
    });
  });

  it('does not deduct a gateway fee at stage 0 (inside the free-cancel window)', async () => {
    stubDb({
      razorpay_payment_id: 'pay_preview',
      created_at: new Date().toISOString(),
      rider_id: null,
    });
    stubProviderPayment({ amount: 54500, amount_refunded: 0, fee: 1498 });

    const res = await getCancelPreview(ORDER_ID);

    expect(res).toMatchObject({
      success: true,
      data: { stage: 0, refundAmount: 545, gatewayFee: 0 },
    });
    expect(refundMocks.loadRazorpayClient).not.toHaveBeenCalled();
  });

  it('shows the gross refund when the provider fee is missing or the fetch fails', async () => {
    stubDb({ razorpay_payment_id: 'pay_preview' });
    stubProviderPayment(null);

    const res = await getCancelPreview(ORDER_ID);

    expect(res).toMatchObject({
      success: true,
      data: { stage: 2, refundAmount: 500, gatewayFee: 0 },
    });
  });

  it('treats a zero provider fee as no deduction', async () => {
    stubDb({ razorpay_payment_id: 'pay_preview' });
    stubProviderPayment({ amount: 54500, amount_refunded: 0, fee: 0 });

    const res = await getCancelPreview(ORDER_ID);

    expect(res).toMatchObject({
      success: true,
      data: { stage: 2, refundAmount: 500, gatewayFee: 0 },
    });
  });

  it('does not query the provider for a COD order — COD has no gateway fee', async () => {
    stubDb({ payment_method: 'cod', razorpay_payment_id: 'pay_preview' });

    const res = await getCancelPreview(ORDER_ID);

    expect(res).toEqual({ success: true, data: null });
    expect(refundMocks.loadRazorpayClient).not.toHaveBeenCalled();
  });
});
