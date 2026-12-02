import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockSingle: vi.fn(),
  mockMaybeSingle: vi.fn(),
  mockRpc: vi.fn(),
  mockVerifyCustomerSession: vi.fn(),
  mockDissolve: vi.fn(),
  mockClosePickupCode: vi.fn(),
}));

vi.mock('@/lib/batchDissolution', () => ({
  dissolveBatchForOrder: mocks.mockDissolve,
}));

vi.mock('@/lib/auth', () => ({
  verifyAdminSession: vi.fn().mockResolvedValue({ success: true, session: { role: 'admin' } }),
  verifyCustomerSession: mocks.mockVerifyCustomerSession,
  signCustomerSession: vi.fn(),
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: mocks.mockFrom,
    rpc: mocks.mockRpc,
  },
}));

vi.mock('@/lib/riderPayoutConfig', () => ({
  getRiderPayoutConfig: vi.fn().mockResolvedValue({ upTo2Km: 30, upTo3_5Km: 40, perKmRate: 12 }),
}));

vi.mock('@/lib/pickupCode', () => ({
  closePickupCode: mocks.mockClosePickupCode,
  mintPickupCode: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock('@/lib/distanceRoutes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/distanceRoutes')>()),
  getGoogleMapsRouteData: vi.fn().mockResolvedValue(null),
  getGoogleMapsRouteDataForAddress: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/validation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/validation')>()),
  getRestoCoordinates: vi.fn().mockReturnValue({ lat: 24.79, lng: 85.01 }),
  isValidUUID: (id: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

import { cancelOrder } from '@/app/actions/orderActions';

const ORDER_ID = '11111111-2222-3333-4444-555555555555';
const BATCH_ID = '22222222-3333-4444-5555-666666666666';
const RIDER_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const CUSTOMER_PHONE = '9999999999';

function chain() {
  const c: Record<string, unknown> = {};
  c.select = () => c;
  c.update = () => c;
  c.insert = () => c;
  c.eq = () => c;
  c.is = () => c;
  c.in = () => c;
  c.neq = () => c;
  c.not = () => c;
  c.gte = () => c;
  c.lte = () => c;
  c.order = () => c;
  c.single = mocks.mockSingle;
  c.maybeSingle = mocks.mockMaybeSingle;
  return c;
}

function orderSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    id: ORDER_ID,
    order_status: 'ready',
    customer_phone: CUSTOMER_PHONE,
    payment_status: 'pending',
    payment_method: 'cod',
    created_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    rider_id: RIDER_ID,
    total_amount: 240,
    items: [{ price: 240, quantity: 1 }],
    delivery_fee: 0,
    discount_amount: 0,
    restaurant_id: '33333333-4444-5555-6666-777777777777',
    distance_km: 2.5,
    batch_id: BATCH_ID,
    razorpay_payment_id: null,
    delivered_at: null,
    tax_amount: 5,
    tax_rate: 5,
    ...overrides,
  };
}

function updatedRow() {
  return {
    id: ORDER_ID,
    order_status: 'cancelled',
    cancelled_by: 'customer',
    payment_status: 'pending',
    razorpay_payment_id: null,
  };
}

describe('cancelOrder batch dissolution contract (BF-01)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mockFrom.mockImplementation(() => chain());
    mocks.mockMaybeSingle.mockResolvedValue({ data: null, error: null });
    mocks.mockVerifyCustomerSession.mockResolvedValue({
      success: true,
      session: { phone: CUSTOMER_PHONE, orderIds: [ORDER_ID] },
    });
    mocks.mockDissolve.mockResolvedValue({ success: true });
  });

  it('dissolves the batch when a pre-dispatch batched order is cancelled', async () => {
    mocks.mockSingle
      .mockResolvedValueOnce({ data: orderSnapshot(), error: null })
      .mockResolvedValueOnce({ data: updatedRow(), error: null });

    const result = await cancelOrder(ORDER_ID, 'Changed my mind');

    expect(result.success).toBe(true);
    expect(mocks.mockDissolve).toHaveBeenCalledTimes(1);
    expect(mocks.mockDissolve).toHaveBeenCalledWith(ORDER_ID, BATCH_ID);
  });

  it('does not dissolve when the cancelled order has no batch', async () => {
    mocks.mockSingle
      .mockResolvedValueOnce({ data: orderSnapshot({ batch_id: null }), error: null })
      .mockResolvedValueOnce({ data: updatedRow(), error: null });

    const result = await cancelOrder(ORDER_ID, 'Changed my mind');

    expect(result.success).toBe(true);
    expect(mocks.mockDissolve).not.toHaveBeenCalled();
  });

  it('still cancels, with a human warning, when dissolution fails (never raw RPC text)', async () => {
    mocks.mockDissolve.mockResolvedValueOnce({
      success: false,
      error: 'dissolve_batch: batch already dispatched',
    });
    mocks.mockSingle
      .mockResolvedValueOnce({ data: orderSnapshot(), error: null })
      .mockResolvedValueOnce({ data: updatedRow(), error: null });

    const result = await cancelOrder(ORDER_ID, 'Changed my mind');

    expect(result.success).toBe(true);
    expect(result.warning).toBeTruthy();
    expect(result.warning).not.toMatch(/dissolve_batch|rider [0-9a-f-]{36}/i);
  });
});
