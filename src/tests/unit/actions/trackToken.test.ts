import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockVerifyCustomerSession: vi.fn(),
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: mocks.mockFrom,
    rpc: mocks.mockRpc,
  },
}));

vi.mock('@/lib/auth', () => ({
  verifyCustomerSession: mocks.mockVerifyCustomerSession,
}));

vi.mock('@/lib/rateLimit', () => ({
  rateLimit: vi.fn(() => ({ allowed: true })),
}));

vi.mock('next/headers', () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
  cookies: vi.fn().mockResolvedValue({
    get: vi.fn(),
    set: vi.fn(),
  }),
}));

import { getOrderTrackingData, getTrackingLink } from '@/app/actions/trackActions';
import { signTrackingToken } from '@/lib/trackingToken';

describe('trackActions token authorization (VC-2.3)', () => {
  const ORDER_X = '123e4567-e89b-12d3-a456-426614174001';
  const ORDER_Y = '123e4567-e89b-12d3-a456-426614174002';

  const mockOrderRow = {
    id: ORDER_X,
    friendly_id: 'F-101',
    customer_name: 'Amit Patel',
    customer_phone: '+919876543210',
    delivery_address: '10 Marine Drive',
    items: [{ name: 'Pav Bhaji', quantity: 2, price: 150 }],
    total_amount: 300,
    payment_method: 'cod',
    payment_status: 'pending',
    order_status: 'out_for_delivery',
    delivery_code_required: true,
    delivery_code_encrypted: null,
    delivery_code_verified_at: null,
    created_at: new Date().toISOString(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('JWT_SECRET', 'test-jwt-secret-must-be-at-least-32-chars-long');
    vi.stubEnv('NEXT_PUBLIC_RESTO_APP_URL', 'https://resto.example.com');

    mocks.mockRpc.mockResolvedValue({ data: new Date().toISOString(), error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('authorizes session holder and returns viewer: "session"', async () => {
    mocks.mockVerifyCustomerSession.mockResolvedValue({
      success: true,
      session: { orderIds: [ORDER_X], phone: '+919876543210', phoneVerified: true },
    });

    mocks.mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: mockOrderRow, error: null }),
        }),
      }),
    });

    const res = await getOrderTrackingData(ORDER_X);
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.viewer).toBe('session');
      expect(res.order.id).toBe(ORDER_X);
    }
  });

  it('authorizes valid tracking token for order X and returns viewer: "link"', async () => {
    // No session
    mocks.mockVerifyCustomerSession.mockResolvedValue({ success: false });

    mocks.mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: mockOrderRow, error: null }),
        }),
      }),
    });

    const tokenX = await signTrackingToken(ORDER_X);
    const res = await getOrderTrackingData(ORDER_X, tokenX);

    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.viewer).toBe('link');
      expect(res.order.id).toBe(ORDER_X);
    }
  });

  it('rejects token for order X when requesting order Y without querying DB', async () => {
    mocks.mockVerifyCustomerSession.mockResolvedValue({ success: false });

    const tokenX = await signTrackingToken(ORDER_X);
    const res = await getOrderTrackingData(ORDER_Y, tokenX);

    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.reason).toBe('not_found');
    }
    // Database was never queried for order Y
    expect(mocks.mockFrom).not.toHaveBeenCalled();
  });

  it('rejects tampered or invalid token with no DB query', async () => {
    mocks.mockVerifyCustomerSession.mockResolvedValue({ success: false });

    const res = await getOrderTrackingData(ORDER_X, 'invalid-token-string');
    expect(res.success).toBe(false);
    expect(mocks.mockFrom).not.toHaveBeenCalled();
  });

  it('reveals delivery code to link viewer during out_for_delivery', async () => {
    mocks.mockVerifyCustomerSession.mockResolvedValue({ success: false });

    const { buildDeliveryCode } = await import('@/lib/deliveryCode');
    const { code, encrypted } = buildDeliveryCode(ORDER_X);

    mocks.mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({
              data: {
                ...mockOrderRow,
                delivery_code_required: true,
                delivery_code_encrypted: encrypted,
                order_status: 'out_for_delivery',
              },
              error: null,
            }),
        }),
      }),
    });

    const tokenX = await signTrackingToken(ORDER_X);
    const res = await getOrderTrackingData(ORDER_X, tokenX);

    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.deliveryCode).toBe(code);
      // order object does not leak ciphertext
      expect((res.order as Record<string, unknown>).delivery_code_encrypted).toBeUndefined();
    }
  });

  it('getTrackingLink succeeds for authorized session', async () => {
    mocks.mockVerifyCustomerSession.mockResolvedValue({
      success: true,
      session: { orderIds: [ORDER_X] },
    });

    const res = await getTrackingLink(ORDER_X);
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.url).toMatch(/^https:\/\/resto\.example\.com\/t\/.+/);
    }
  });

  it('getTrackingLink refuses unauthorized caller', async () => {
    mocks.mockVerifyCustomerSession.mockResolvedValue({ success: false });

    const res = await getTrackingLink(ORDER_X);
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error).toBe('Unauthorized');
    }
  });
});
