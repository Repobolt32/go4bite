import { describe, it, expect, vi, beforeEach } from 'vitest';

const { refund, fetchPayment } = vi.hoisted(() => ({
  refund: vi.fn(async () => ({ id: 'rfnd_1' })),
  fetchPayment: vi.fn(async () => ({ amount: 24000, amount_refunded: 0 })),
}));

const orderSingle = vi.fn();

vi.mock('@/lib/auth', () => ({ verifyAdminSession: vi.fn(async () => ({ success: true })) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/validation', () => ({
  getRestoCoordinates: () => ({ lat: 24.79, lng: 85.01 }),
  isValidUUID: (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
}));
vi.mock('@/app/actions/distanceActions', () => ({
  getGoogleMapsRouteData: vi.fn(),
  getGoogleMapsTripRouteData: vi.fn(),
  getGoogleMapsRouteMatrixData: vi.fn(),
}));
vi.mock('@/lib/orderRoute', () => ({ ensureOrderRoutePolyline: vi.fn() }));
vi.mock('@/lib/razorpay', () => ({
  getRazorpayClient: vi.fn(async () => ({ payments: { fetch: fetchPayment, refund } })),
}));
vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => ({ eq: () => ({ single: orderSingle }) }),
      update: () => {
        const chain = {
          eq: () => chain,
          in: () => chain,
          select: () => ({ single: async () => ({ data: { id: 'o1' }, error: null }) }),
          then: (resolve: (v: unknown) => void) => resolve({ data: null, error: null }),
        };
        return chain;
      },
    }),
    rpc: vi.fn(),
  },
}));

import { initiateRefund } from '@/app/actions/ownerActions';

const ORDER = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  vi.clearAllMocks();
  orderSingle.mockResolvedValue({
    data: { id: 'o1', payment_status: 'paid', razorpay_payment_id: 'pay_1', restaurant_id: 't' },
    error: null,
  });
});

describe('initiateRefund amount override', () => {
  it('refunds only the override amount converted to paise', async () => {
    const res = await initiateRefund(ORDER, 190.48);
    expect(res.success).toBe(true);
    expect(refund).toHaveBeenCalledWith('pay_1', expect.objectContaining({ amount: 19048 }));
  });

  it('clamps the override to the captured amount', async () => {
    const res = await initiateRefund(ORDER, 1000);
    expect(res.success).toBe(true);
    expect(refund).toHaveBeenCalledWith('pay_1', expect.objectContaining({ amount: 24000 }));
  });
});
