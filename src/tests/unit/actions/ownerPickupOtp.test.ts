// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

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
vi.mock('@/lib/razorpay', () => ({ getRazorpayClient: vi.fn() }));

const single = vi.fn();
vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: () => ({ select: () => ({ eq: () => ({ single }) }) }),
    rpc: vi.fn(),
  },
}));

import { getOrderPickupOtp } from '@/app/actions/ownerActions';

const ORDER = '22222222-2222-4222-8222-222222222222';

beforeEach(() => vi.clearAllMocks());

describe('getOrderPickupOtp', () => {
  it('returns nulls when no OTP exists', async () => {
    single.mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
    const res = await getOrderPickupOtp(ORDER);
    expect(res.success).toBe(true);
    expect(res.data?.otp).toBeNull();
    expect(res.data?.attempts).toBe(0);
  });

  it('returns the code and attempt count when present', async () => {
    single.mockResolvedValue({
      data: { otp_code: '123456', otp_code_enc: null, expires_at: '2026-10-18T10:05:00.000Z', attempts: 1, locked_until: null },
      error: null,
    });
    const res = await getOrderPickupOtp(ORDER);
    expect(res.success).toBe(true);
    expect(res.data?.otp).toBe('123456');
    expect(res.data?.attempts).toBe(1);
  });

  it('decrypts the sealed copy while the stored hash stays unreadable (VC-2.4a)', async () => {
    const { encryptPickupOtp, hashPickupOtp } = await import('@/lib/pickupOtp');
    single.mockResolvedValue({
      data: {
        otp_code: hashPickupOtp('654321', ORDER),
        otp_code_enc: encryptPickupOtp('654321'),
        expires_at: '2026-10-18T10:05:00.000Z',
        attempts: 0,
        locked_until: null,
      },
      error: null,
    });
    const res = await getOrderPickupOtp(ORDER);
    expect(res.data?.otp).toBe('654321');
  });
});
