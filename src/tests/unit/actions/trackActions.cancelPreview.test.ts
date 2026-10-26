import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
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

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => ({ get: () => null })),
}));

import { getOrderTrackingData } from '@/app/actions/trackActions';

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

function stubDb(orderOverrides: Record<string, unknown> = {}) {
  const order = {
    id: ORDER_ID,
    friendly_id: 'G4B-1',
    customer_name: 'Test',
    customer_phone: '9876543210',
    delivery_address: 'Test address',
    items: [{ name: 'Thali', quantity: 1, price: 500 }],
    total_amount: 545,
    payment_method: 'online',
    payment_status: 'paid',
    order_status: 'preparing',
    created_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    rider_id: 'rider-1',
    rider_phone: '9876543210',
    delivery_fee: 45,
    discount_amount: 0,
    restaurant_id: TENANT_ID,
    cancellation_stage: null,
    cancellation_refund_amount: null,
    ...orderOverrides,
  };
  const profile = { tax_enabled: true, gst_rate: 5 };

  mocks.from.mockImplementation((table: string) => {
    if (table === 'orders') return chain(order);
    if (table === 'restaurant_profile') return chain(profile);
    if (table === 'riders') return chain({ current_location: null, location_updated_at: null });
    return chain(null);
  });
  mocks.rpc.mockResolvedValue({ data: new Date().toISOString(), error: null });
}

describe('getOrderTrackingData — cancel refund preview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rateLimit.mockReturnValue({ allowed: true, remaining: 39 });
  });

  it('returns the exact stage-2 refund and retained delivery fee before the customer cancels', async () => {
    stubDb();

    const res = await getOrderTrackingData(ORDER_ID);

    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.cancelPreview).toEqual({
      stage: 2,
      refundAmount: 500,
      keptDeliveryFee: 45,
      foodGst: 23.81,
      totalAmount: 545,
    });
  });

  it('returns a stage-3 preview that retains delivery fee and food GST', async () => {
    stubDb({ order_status: 'out_for_delivery' });

    const res = await getOrderTrackingData(ORDER_ID);

    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.cancelPreview).toEqual({
      stage: 3,
      refundAmount: 476.19,
      keptDeliveryFee: 45,
      foodGst: 23.81,
      totalAmount: 545,
    });
  });

  it('returns no preview for an already-cancelled order', async () => {
    stubDb({ order_status: 'cancelled', cancellation_stage: 2, cancellation_refund_amount: 500 });

    const res = await getOrderTrackingData(ORDER_ID);

    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.cancelPreview).toBeNull();
    expect(res.order.cancellation_refund_amount).toBe(500);
  });
});
