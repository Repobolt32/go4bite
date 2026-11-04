// @vitest-environment node
/**
 * VC-2.4a — a DB dump must not reveal usable pickup codes: store a keyed hash
 * (plus an encrypted copy for the owner panel) and never the plaintext.
 * VC-2.4b — the stable code is only returned to an authorized owner/rider
 * session and never changes across reads.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { RIDER, OTHER_RIDER, ORDER, RESTAURANT } = vi.hoisted(() => ({
  RIDER: '11111111-1111-4111-8111-111111111111',
  OTHER_RIDER: '55555555-5555-4555-8555-555555555555',
  ORDER: '22222222-2222-4222-8222-222222222222',
  RESTAURANT: '66666666-6666-4666-8666-666666666666',
}));

const mocks = vi.hoisted(() => ({
  ordersSingle: vi.fn(),
  upsert: vi.fn(),
  codeRowSingle: vi.fn(),
  from: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/orderRoute', () => ({ ensureOrderRoutePolyline: vi.fn(async () => undefined) }));
vi.mock('@/lib/auth', () => ({
  verifyAdminSession: vi.fn(async () => ({ success: true })),
  verifyRiderToken: vi.fn(async (tok: string) =>
    tok === 'rider-tok'
      ? { success: true, session: { id: RIDER } }
      : { success: false, error: 'Unauthorized' },
  ),
  verifyRiderSession: vi.fn(async () => ({ success: true })),
  signRiderSession: vi.fn(async () => 'tok'),
}));
vi.mock('@/lib/validation', () => ({
  isValidUUID: (id: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
  isValidLatLng: () => true,
  getRestoCoordinates: () => ({ lat: 24.79, lng: 85.01 }),
}));
vi.mock('@/lib/supabaseAdmin', () => ({ supabaseAdmin: { from: mocks.from } }));

import { getRiderPickupOtp } from '@/app/actions/riderActions.server';
import { getOrderPickupCode } from '@/app/actions/ownerActions';
import { mintPickupCode } from '@/lib/pickupCode';
import { decryptPickupOtp } from '@/lib/pickupOtp';
import { verifyAdminSession } from '@/lib/auth';

function installFromMock() {
  mocks.from.mockImplementation((table: string) => {
    if (table === 'orders') {
      return {
        select: () => ({ eq: () => ({ single: mocks.ordersSingle }) }),
      } as never;
    }
    if (table === 'order_pickup_codes') {
      return {
        select: (_cols: string, opts?: { head?: boolean }) => {
          if (opts?.head) {
            const chain = {
              eq: () => chain,
              is: () => chain,
              then: (resolve: (v: { count: number }) => void) => resolve({ count: 0 }),
            };
            return chain;
          }
          return { eq: () => ({ maybeSingle: mocks.codeRowSingle }) };
        },
        upsert: (row: unknown) => mocks.upsert(row),
      } as never;
    }
    throw new Error(`unexpected table: ${table}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.PICKUP_OTP_SECRET = 'test_pickup_otp_secret_32_bytes_long!';
  mocks.upsert.mockResolvedValue({ error: null });
  mocks.ordersSingle.mockResolvedValue({
    data: { rider_id: RIDER, order_status: 'ready' },
    error: null,
  });
  installFromMock();
});

describe('VC-2.4a stable pickup code storage', () => {
  it('stores a hash + encrypted copy, never the plaintext code', async () => {
    const res = await mintPickupCode(ORDER, RESTAURANT);
    expect(res.success).toBe(true);

    const row = mocks.upsert.mock.calls[0][0] as {
      order_id: string;
      restaurant_id: string;
      code_hash: string;
      code_enc: string;
      [key: string]: unknown;
    };
    const plaintext = decryptPickupOtp(row.code_enc);

    expect(plaintext).toMatch(/^\d{6}$/);
    expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/i);
    expect(row.code_hash).not.toBe(plaintext);
    expect(row.order_id).toBe(ORDER);
    expect(row.restaurant_id).toBe(RESTAURANT);
    expect(row.code).toBeUndefined();
    expect(row.otp_code).toBeUndefined();
    expect(row.plaintext).toBeUndefined();
  });

  it('mints without a restaurant assignment when the order has none', async () => {
    const res = await mintPickupCode(ORDER, null);
    expect(res.success).toBe(true);
    const row = mocks.upsert.mock.calls[0][0] as { restaurant_id: unknown };
    expect(row.restaurant_id).toBeNull();
  });
});

describe('VC-2.4b stable pickup code access', () => {
  it('does not return the code to an unauthorized rider session', async () => {
    const res = await getRiderPickupOtp('bad-tok', ORDER, RIDER);
    expect(res.success).toBe(false);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('does not return the code to a session for a different rider', async () => {
    const res = await getRiderPickupOtp('rider-tok', ORDER, OTHER_RIDER);
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error).toMatch(/unauthorized/i);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('does not return the code to an unauthorized owner session', async () => {
    vi.mocked(verifyAdminSession).mockResolvedValueOnce({
      success: false,
      error: 'Unauthorized',
    } as never);

    const res = await getOrderPickupCode(ORDER);
    expect(res.success).toBe(false);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('returns the same code to the assigned rider across repeated reads', async () => {
    let row: { code_enc: string; closed_at: string | null } | null = null;
    mocks.upsert.mockImplementation(async (payload: { code_enc: string }) => {
      row = { code_enc: payload.code_enc, closed_at: null };
      return { error: null };
    });
    await mintPickupCode(ORDER, RESTAURANT);

    mocks.codeRowSingle.mockImplementation(async () => ({ data: row, error: null }));
    mocks.ordersSingle.mockResolvedValue({
      data: { rider_id: RIDER, order_status: 'ready' },
      error: null,
    });

    const first = await getRiderPickupOtp('rider-tok', ORDER, RIDER);
    const second = await getRiderPickupOtp('rider-tok', ORDER, RIDER);

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    const firstCode = first.success ? first.data.otp : null;
    const secondCode = second.success ? second.data.otp : null;
    expect(firstCode).toMatch(/^\d{6}$/);
    expect(secondCode).toBe(firstCode);
    expect(firstCode).toBe(decryptPickupOtp(row!.code_enc));
  });

  it('returns no code once the pickup code is closed', async () => {
    mocks.codeRowSingle.mockResolvedValue({
      data: { code_enc: 'sealed', closed_at: '2026-11-01T00:00:00.000Z' },
      error: null,
    });

    const res = await getRiderPickupOtp('rider-tok', ORDER, RIDER);
    expect(res.success).toBe(false);
  });
});
