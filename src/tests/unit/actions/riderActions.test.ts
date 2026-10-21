import { describe, it, expect, vi, beforeEach } from 'vitest';

// Hoisted mock functions
const mocks = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockSingle: vi.fn(),
  mockMaybeSingle: vi.fn(),
  mockEq: vi.fn(),
  mockIs: vi.fn(),
  mockIn: vi.fn(),
  mockNot: vi.fn(),
  mockGte: vi.fn(),
  mockLte: vi.fn(),
  mockOrder: vi.fn(),
  mockLimit: vi.fn(),
  mockInsert: vi.fn(),
  mockUpdate: vi.fn(),
  mockUpsert: vi.fn(),
  mockDelete: vi.fn(),
  mockLt: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
  mockVerifyRiderToken: vi.fn(),
}));

const distanceMocks = vi.hoisted(() => ({
  getGoogleMapsRouteData: vi.fn(),
  getGoogleMapsTripRouteData: vi.fn(),
  getGoogleMapsRouteMatrixData: vi.fn(),
  fetchRoutePolyline: vi.fn(),
}));

const writeMocks = vi.hoisted(() => ({ recordRiderLocation: vi.fn() }));

vi.mock('@/lib/riderLocationWrite', () => ({
  recordRiderLocation: writeMocks.recordRiderLocation,
}));

const routeMocks = vi.hoisted(() => ({ ensureOrderRoutePolyline: vi.fn().mockResolvedValue(null) }));

vi.mock('@/lib/orderRoute', () => ({
  ensureOrderRoutePolyline: routeMocks.ensureOrderRoutePolyline,
}));

const revalidateMocks = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
}));

const validationMocks = vi.hoisted(() => ({
  getRestoCoordinates: vi.fn().mockReturnValue({ lat: 24.79, lng: 85.01 }),
  isValidUUID: (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
  isValidLatLng: (lat: unknown, lng: unknown) =>
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180,
}));

const cookiesMocks = vi.hoisted(() => ({
  set: vi.fn(),
  get: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: () => cookiesMocks,
}));

const authMocks = vi.hoisted(() => ({
  signRiderSession: vi.fn().mockResolvedValue('signed_token_123'),
  verifyRiderSession: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  verifyAdminSession: mocks.mockVerifyAdminSession,
  verifyRiderToken: mocks.mockVerifyRiderToken,
  verifyRiderSession: authMocks.verifyRiderSession,
  signRiderSession: authMocks.signRiderSession,
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: mocks.mockFrom,
    rpc: mocks.mockRpc,
  },
}));

vi.mock('@/app/actions/distanceActions', () => ({
  getGoogleMapsRouteData: distanceMocks.getGoogleMapsRouteData,
  getGoogleMapsTripRouteData: distanceMocks.getGoogleMapsTripRouteData,
  getGoogleMapsRouteMatrixData: distanceMocks.getGoogleMapsRouteMatrixData,
  fetchRoutePolyline: distanceMocks.fetchRoutePolyline,
}));

vi.mock('@/lib/validation', () => ({
  getRestoCoordinates: validationMocks.getRestoCoordinates,
  isValidUUID: validationMocks.isValidUUID,
  isValidLatLng: validationMocks.isValidLatLng,
}));

vi.mock('next/cache', () => ({
  revalidatePath: revalidateMocks.revalidatePath,
}));

vi.mock('@/lib/rateLimit', () => ({
  rateLimit: vi.fn(() => ({ allowed: true, remaining: 9 })),
}));

vi.mock('bcryptjs', () => ({
  default: {
    compare: vi.fn(),
  },
}));


import {
  loginRider,
  logoutRider,
  getRiderSession,
  acceptOrder,
  startRiding,
  markOrderAsDeliveredRider,
  setRiderOnline,
  updateLocation,
  getRiderStats,
  getRiderActiveOrder,
  getUnassignedOrders,
  getOffersForRider,
  rejectOffer,
  OFFER_REJECT_COOLDOWN_SECONDS,
  getRider24HHistory,
  getRiderEarningHistory,
} from '@/app/actions/riderActions';

import { calculateEarningBreakdown, calculateRiderEarning } from '@/lib/pricing';
import { clearTripRouteCaches, matrixLegKey } from '@/lib/tripRouteCache';
import { clearBatchMatrixCaches } from '@/lib/batchMatrix';
import { estimateRoadRoute } from '@/lib/batch';

import bcrypt from 'bcryptjs';

interface AcceptOrderSuccess {
  success: boolean;
  distanceKm?: number | null;
  durationSeconds?: number | null;
  earning?: number;
  error?: string;
}

describe('riderActions', () => {
  const VALID_RIDER_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const VALID_ORDER_ID = '11111111-2222-3333-4444-555555555555';

  beforeEach(() => {
    // Reset all mock functions to clear queued return values and call history
    mocks.mockSelect.mockReset();
    mocks.mockSingle.mockReset();
    mocks.mockMaybeSingle.mockReset();
    mocks.mockEq.mockReset();
    mocks.mockIs.mockReset();
    mocks.mockIn.mockReset();
    mocks.mockNot.mockReset();
    mocks.mockGte.mockReset();
    mocks.mockLte.mockReset();
    mocks.mockOrder.mockReset();
    mocks.mockLimit.mockReset();
    mocks.mockInsert.mockReset();
    mocks.mockUpdate.mockReset();
    mocks.mockUpsert.mockReset();
    mocks.mockDelete.mockReset();
    mocks.mockLt.mockReset();
    mocks.mockFrom.mockReset();
    mocks.mockRpc.mockReset();
    mocks.mockVerifyAdminSession.mockReset();
    mocks.mockVerifyRiderToken.mockReset();
    distanceMocks.getGoogleMapsRouteData.mockReset();
    distanceMocks.getGoogleMapsTripRouteData.mockReset();
    distanceMocks.getGoogleMapsRouteMatrixData.mockReset();
    distanceMocks.getGoogleMapsRouteMatrixData.mockResolvedValue(null);
    distanceMocks.fetchRoutePolyline.mockReset();
    distanceMocks.fetchRoutePolyline.mockResolvedValue(null);
    routeMocks.ensureOrderRoutePolyline.mockReset();
    routeMocks.ensureOrderRoutePolyline.mockResolvedValue(null);
    clearTripRouteCaches();
    clearBatchMatrixCaches();
    revalidateMocks.revalidatePath.mockReset();
    cookiesMocks.set.mockReset();
    cookiesMocks.get.mockReset();
    authMocks.signRiderSession.mockReset();
    authMocks.signRiderSession.mockResolvedValue('signed_token_123');
    authMocks.verifyRiderSession.mockReset();
    writeMocks.recordRiderLocation.mockReset();
    writeMocks.recordRiderLocation.mockResolvedValue({ success: true });

    // Default: admin session valid
    mocks.mockVerifyAdminSession.mockResolvedValue({ success: true, session: { role: 'admin' } });

    // Default: rider token valid
    mocks.mockVerifyRiderToken.mockResolvedValue({
      success: true,
      session: { id: VALID_RIDER_ID, name: 'Test Rider', phone: '9999999999' },
    });

    // Mock bcrypt compare by default
    vi.spyOn(bcrypt, 'compare').mockResolvedValue(true as never);

    // Default chain that resolves most queries
    const chain = {
      select: mocks.mockSelect,
      insert: mocks.mockInsert,
      update: mocks.mockUpdate,
      upsert: mocks.mockUpsert,
      delete: mocks.mockDelete,
      eq: mocks.mockEq,
      is: mocks.mockIs,
      in: mocks.mockIn,
      not: mocks.mockNot,
      gte: mocks.mockGte,
      lte: mocks.mockLte,
      lt: mocks.mockLt,
      order: mocks.mockOrder,
      limit: mocks.mockLimit,
      single: mocks.mockSingle,
      maybeSingle: mocks.mockMaybeSingle,
    };

    mocks.mockFrom.mockReturnValue(chain);
    mocks.mockSelect.mockReturnValue(chain);
    mocks.mockInsert.mockReturnValue(chain);
    mocks.mockUpdate.mockReturnValue(chain);
    mocks.mockUpsert.mockReturnValue(chain);
    mocks.mockDelete.mockReturnValue(chain);
    mocks.mockEq.mockReturnValue(chain);
    mocks.mockIs.mockReturnValue(chain);
    mocks.mockIn.mockReturnValue(chain);
    mocks.mockNot.mockReturnValue(chain);
    mocks.mockGte.mockReturnValue(chain);
    mocks.mockLte.mockReturnValue(chain);
    mocks.mockLt.mockReturnValue(chain);
    mocks.mockOrder.mockReturnValue(chain);
    mocks.mockLimit.mockReturnValue(chain);
    // Default single: resolve with a valid rider for verifyRiderExists
    mocks.mockSingle.mockResolvedValue({ data: { id: VALID_RIDER_ID }, error: null });
    mocks.mockMaybeSingle.mockResolvedValue({ data: null, error: null });
  });

  const mockRiderQuery = {
    select: () => ({
      eq: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: { id: VALID_RIDER_ID }, error: null })
        })
      })
    })
  };

  // VC-5.2: delivery now requires the rider's last known position at the drop.
  const mockRiderLocationQuery = {
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data: { current_location: { lat: 24.79, lng: 85.01 } }, error: null })
      })
    })
  };

  function mockCandidateQuery(data: unknown) {
    const chain: { is: () => typeof chain; in: () => { order: () => Promise<{ data: unknown; error: null }> } } = {
      is: () => chain,
      in: () => ({ order: () => Promise.resolve({ data, error: null }) }),
    };
    return { select: () => chain };
  }

  // Helper: prepend verifyRiderExists mock to a mockFrom chain
  function mockRiderExists() {
    return mocks.mockFrom.mockReturnValueOnce(mockRiderQuery);
  }

  // ─── loginRider ───────────────────────────────────────────────────
  describe('loginRider', () => {
    it('should return rider data on valid credentials', async () => {
      const mockRider = { id: VALID_RIDER_ID, phone: '9999999999', name: 'Test Rider', password_hash: 'hashed_pw_123' };
      mocks.mockSingle.mockResolvedValueOnce({ data: mockRider, error: null });

      const result = await loginRider('9999999999', 'hashed_pw_123');

      expect(result.success).toBe(true);
      const { password_hash, ...expectedRider } = mockRider;
      expect(result.rider).toEqual(expectedRider);
      expect(result.token).toBe('signed_token_123');
      expect(mocks.mockFrom).toHaveBeenCalledWith('riders');
      expect(authMocks.signRiderSession).toHaveBeenCalledWith({
        id: VALID_RIDER_ID,
        name: 'Test Rider',
        phone: '9999999999',
      }, 0);
    });

    it('should return error on invalid credentials', async () => {
      mocks.mockSingle.mockResolvedValueOnce({ data: null, error: { message: 'not found' } });

      const result = await loginRider('9999999999', 'wrong_pw');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid phone or password');
    });

    it('should return error when rider is deactivated', async () => {
      const mockRider = { id: VALID_RIDER_ID, phone: '9999999999', name: 'Test Rider', password_hash: 'some_hash', is_active: false };
      mocks.mockSingle.mockResolvedValueOnce({ data: mockRider, error: null });

      const result = await loginRider('9999999999', 'test123');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Rider account is deactivated');
    });

    it('should handle unexpected bcrypt errors gracefully', async () => {
      const mockRider = { id: VALID_RIDER_ID, phone: '9999999999', name: 'Test Rider', password_hash: 'some_hash' };
      mocks.mockSingle.mockResolvedValueOnce({ data: mockRider, error: null });
      vi.spyOn(bcrypt, 'compare').mockRejectedValueOnce(new Error('bcrypt internal error') as never);

      const result = await loginRider('9999999999', 'test123');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid phone or password');
    });

    it('should handle unexpected supabase query rejection gracefully', async () => {
      mocks.mockSingle.mockRejectedValueOnce(new Error('connection failed'));

      const result = await loginRider('9999999999', 'test123');

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('should return error when rider has no password_hash field', async () => {
      const mockRider = { id: VALID_RIDER_ID, phone: '9999999999', name: 'Test Rider' };
      mocks.mockSingle.mockResolvedValueOnce({ data: mockRider, error: null });

      const result = await loginRider('9999999999', 'test123');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid phone or password');
    });

    it('should accept plaintext password and compare against stored hash via bcrypt', async () => {
      const mockRider = { id: VALID_RIDER_ID, phone: '9999999999', name: 'Test Rider', password_hash: '$2b$10$hashed' };
      mocks.mockSingle.mockResolvedValueOnce({ data: mockRider, error: null });
      vi.spyOn(bcrypt, 'compare').mockResolvedValueOnce(true as never);

      const result = await loginRider('9999999999', 'plaintext_password');

      expect(result.success).toBe(true);
      expect(bcrypt.compare).toHaveBeenCalledWith('plaintext_password', '$2b$10$hashed');
    });

    it('BUG-011: embeds the rider token_version epoch in the signed JWT', async () => {
      const mockRider = { id: VALID_RIDER_ID, phone: '9999999999', name: 'Test Rider', password_hash: 'hashed_pw_123', token_version: 42 };
      mocks.mockSingle.mockResolvedValueOnce({ data: mockRider, error: null });

      const result = await loginRider('9999999999', 'hashed_pw_123');

      expect(result.success).toBe(true);
      expect(authMocks.signRiderSession).toHaveBeenCalledWith(
        { id: VALID_RIDER_ID, name: 'Test Rider', phone: '9999999999' },
        42
      );
    });
  });

  // ─── logoutRider (BUG-011: server-side invalidation) ──────────────
  describe('logoutRider', () => {
    it('BUG-011: bumps the rider token_version so outstanding JWTs die', async () => {
      mocks.mockUpdate.mockReturnValueOnce({
        eq: () => Promise.resolve({ error: null }),
      });

      const result = await logoutRider(VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(mocks.mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ token_version: expect.any(Number) })
      );
    });

    it('BUG-011: still returns success but skips the bump for invalid rider IDs', async () => {
      const result = await logoutRider('not-a-uuid');
      expect(result.success).toBe(false);
      expect(mocks.mockUpdate).not.toHaveBeenCalled();
    });

    it('BUG-011: clears the httpOnly rider_session cookie on logout', async () => {
      mocks.mockUpdate.mockReturnValueOnce({
        eq: () => Promise.resolve({ error: null }),
      });

      const result = await logoutRider(VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(cookiesMocks.set).toHaveBeenCalledWith('rider_session', '', expect.objectContaining({ httpOnly: true, maxAge: 0 }));
    });
  });

  // ─── BUG-011 (c): httpOnly cookie session, never localStorage ─────
  describe('BUG-011 rider cookie session', () => {
    it('loginRider sets the httpOnly rider_session cookie with the signed JWT', async () => {
      const mockRider = { id: VALID_RIDER_ID, phone: '9999999999', name: 'Test Rider', password_hash: 'hashed_pw_123' };
      mocks.mockSingle.mockResolvedValueOnce({ data: mockRider, error: null });

      await loginRider('9999999999', 'hashed_pw_123');

      expect(cookiesMocks.set).toHaveBeenCalledWith(
        'rider_session',
        'signed_token_123',
        expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/' })
      );
    });

    it('loginRider failure does not set a cookie', async () => {
      mocks.mockSingle.mockResolvedValueOnce({ data: null, error: { message: 'not found' } });

      await loginRider('9999999999', 'wrong_pw');

      expect(cookiesMocks.set).not.toHaveBeenCalled();
    });

    it('getRiderSession returns rider + token from a valid httpOnly cookie', async () => {
      authMocks.verifyRiderSession.mockResolvedValueOnce({
        success: true,
        session: { id: VALID_RIDER_ID, name: 'Test Rider', phone: '9999999999' },
      });
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({
        success: true,
        session: { id: VALID_RIDER_ID, name: 'Test Rider', phone: '9999999999' },
      });
      cookiesMocks.get.mockReturnValueOnce({ value: 'signed_token_123' });

      const result = await getRiderSession();

      expect(result.success).toBe(true);
      expect(result.rider).toEqual({ id: VALID_RIDER_ID, name: 'Test Rider', phone: '9999999999' });
      expect(result.token).toBe('signed_token_123');
    });

    it('getRiderSession fails when there is no valid cookie session', async () => {
      authMocks.verifyRiderSession.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

      const result = await getRiderSession();

      expect(result.success).toBe(false);
      expect(result.rider).toBeUndefined();
      expect(result.token).toBeUndefined();
    });

    it('getRiderSession fails when the cookie token fails epoch/is_active verification', async () => {
      authMocks.verifyRiderSession.mockResolvedValueOnce({
        success: true,
        session: { id: VALID_RIDER_ID, name: 'Test Rider', phone: '9999999999' },
      });
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

      const result = await getRiderSession();

      expect(result.success).toBe(false);
    });
  });

  // ─── acceptOrder ──────────────────────────────────────────────────
  describe('acceptOrder', () => {
    it('should reject when rider session is invalid', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized');
    });

    it('BUG-013: surfaces the DB cap trigger raise when the JS count raced past', async () => {
      const mockOrder = { distance_km: 2, duration_seconds: null, lat: null, lng: null, rider_earning: 40 };
      const mockRider = { phone: '8888888888' };

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) }) // early check: rider_id is null
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }) // order details
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: null, error: null }) }) }) }) }) // JS count raced: saw < 2
        .mockReturnValueOnce({ // FCFS update rejected by trg_enforce_rider_active_cap
          update: () => ({
            eq: () => ({
              is: () => ({
                is: () => ({
                  in: () => ({
                    select: () => Promise.resolve({ data: null, error: { message: `Rider ${VALID_RIDER_ID} already has 2 active orders` } }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toContain('already has 2 active orders');
    });

    it('should reject when the session token is empty', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

      const result = await acceptOrder('', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized');
    });

    it('should reject when rider session ID does not match riderId param', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({
        success: true,
        session: { id: 'different-rider-id', name: 'Other', phone: '1111111111' },
      });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized: rider session does not match');
    });

    it('should reject invalid UUID for orderId', async () => {
      const result = await acceptOrder('valid_token', 'not-a-uuid', VALID_RIDER_ID);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid order or rider ID');
    });

    it('should reject invalid UUID for riderId', async () => {
      const result = await acceptOrder('valid_token', VALID_ORDER_ID, 'bad-id');
      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid order or rider ID');
    });

    it('should accept order with existing distance_km and compute earning', async () => {
      const mockOrder = { distance_km: 5.2, duration_seconds: 600, lat: 24.79, lng: 85.01 };
      const mockRider = { phone: '8888888888' };
      const mockUpdatedRows = [{ id: VALID_ORDER_ID }];

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }) // order details
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: null, error: null }) }) }) }) }) // active orders check
        .mockReturnValueOnce({ // FCFS update
          update: () => ({
            eq: () => ({
              is: () => ({
                is: () => ({
                  in: () => ({
                    select: () => Promise.resolve({ data: mockUpdatedRows, error: null }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect((result as unknown as AcceptOrderSuccess).distanceKm).toBe(5.2);
      // fee(5.2km)=15 + ceil(5.2)*7 = 15+42 = 57 per canonical doc; earning=57 + ceil(5.2)*2 = 57+12 = 69
      expect((result as unknown as AcceptOrderSuccess).earning).toBe(69);
    });

    it('should use estimateRoadRoute when distance_km is missing (zero Google calls)', async () => {
      const mockOrder = { distance_km: null, duration_seconds: null, lat: 24.79, lng: 85.01, prep_deadline: null, created_at: new Date().toISOString(), rider_earning: null };
      const mockRider = { phone: '8888888888', is_online: true };
      const mockUpdatedRows = [{ id: VALID_ORDER_ID }];

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null, rapido_booked_at: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }) // order details
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) }) // active orders check
        .mockReturnValueOnce({ // FCFS update
          update: () => ({
            eq: () => ({
              is: () => ({
                is: () => ({
                  in: () => ({
                    select: () => Promise.resolve({ data: mockUpdatedRows, error: null }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(distanceMocks.getGoogleMapsRouteData).not.toHaveBeenCalled();
      expect(distanceMocks.getGoogleMapsTripRouteData).not.toHaveBeenCalled();
      // estimateRoadRoute from resto (24.79,85.01) to order (24.79,85.01) is ~0 (proximity override not in estimate, but haversine 0)
      const est = estimateRoadRoute({ lat: 24.79, lng: 85.01 }, { lat: 24.79, lng: 85.01 });
      expect((result as unknown as AcceptOrderSuccess).distanceKm).toBeCloseTo(est.distanceKm, 2);
      expect((result as unknown as AcceptOrderSuccess).durationSeconds).toBeCloseTo(est.durationSeconds, 0);
      expect((result as unknown as AcceptOrderSuccess).earning).toBe(calculateRiderEarning(est.distanceKm));
      // second accept within TTL reuses same estimate without extra Google
      expect(distanceMocks.getGoogleMapsRouteData).not.toHaveBeenCalled();
    });

    it('P18: refuses an accept when distance cannot be derived and no prior earning exists', async () => {
      const mockOrder = { distance_km: null, duration_seconds: null, lat: null, lng: null, rider_earning: null };

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery)
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null, rapido_booked_at: null }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/route unavailable/i);
      expect(mocks.mockFrom).toHaveBeenCalledTimes(3);
    });

    it('P18: preserves a stored earning when the route cannot be derived', async () => {
      const mockOrder = { distance_km: null, duration_seconds: null, lat: null, lng: null, rider_earning: 55 };
      let capturedUpdate: Record<string, unknown> | null = null;

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery)
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null, rapido_booked_at: null }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { phone: '8888888888', is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) })
        .mockReturnValueOnce({
          update: (payload: Record<string, unknown>) => {
            capturedUpdate = payload;
            return {
              eq: () => ({ is: () => ({ is: () => ({ in: () => ({ select: () => Promise.resolve({ data: [{ id: VALID_ORDER_ID }], error: null }) }) }) }) }),
            };
          },
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect((result as unknown as AcceptOrderSuccess).earning).toBe(55);
      expect((capturedUpdate as unknown as { rider_earning: number }).rider_earning).toBe(55);
      expect((capturedUpdate as Record<string, unknown>)).not.toHaveProperty('distance_km');
    });

    it('BUG: estimate accept publishes INTEGER duration_seconds (DB column is integer)', async () => {
      const mockOrder = { distance_km: null, duration_seconds: null, lat: 24.795, lng: 85.015, prep_deadline: null, created_at: new Date().toISOString(), rider_earning: null };
      const mockRider = { phone: '8888888888', is_online: true };
      let updatePayload: Record<string, unknown> | null = null;

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null, rapido_booked_at: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }) // order details
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) }) // active orders check
        .mockReturnValueOnce({ // FCFS update — capture payload
          update: (payload: Record<string, unknown>) => {
            updatePayload = payload;
            return {
              eq: () => ({
                is: () => ({
                  is: () => ({
                    in: () => ({
                      select: () => Promise.resolve({ data: [{ id: VALID_ORDER_ID }], error: null }),
                    }),
                  }),
                }),
              }),
            };
          },
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(updatePayload).not.toBeNull();
      expect(Number.isInteger(updatePayload!.duration_seconds)).toBe(true);
    });

    it('should return error when order is already taken (zero rows updated)', async () => {
      const mockOrder = { distance_km: 2, duration_seconds: null, lat: null, lng: null, rider_earning: 40 };
      const mockRider = { phone: '8888888888' };

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }) // order details
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: null, error: null }) }) }) }) }) // active orders check
        .mockReturnValueOnce({ // FCFS update returns empty
          update: () => ({
            eq: () => ({
              is: () => ({
                is: () => ({
                  in: () => ({
                    select: () => Promise.resolve({ data: [], error: null }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Order already taken or no longer available');
    });

    it('should reject immediately if order already has a rider_id (early race check)', async () => {
      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: 'some-other-rider' }, error: null }) }) }) }); // early rider_id check shows taken

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Order already taken or no longer available');
    });

    it('should return error when FCFS update has DB error', async () => {
      const mockOrder = { distance_km: 2, duration_seconds: null, lat: null, lng: null, rider_earning: 40 };
      const mockRider = { phone: '8888888888' };

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }) // order details
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: null, error: null }) }) }) }) }) // active orders check
        .mockReturnValueOnce({ // FCFS update with DB error
          update: () => ({
            eq: () => ({
              is: () => ({
                is: () => ({
                  in: () => ({
                    select: () => Promise.resolve({ data: null, error: { message: 'DB failure' } }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('DB failure');
    });

    it('F22: does NOT null-out distance or earning when the order row fetch fails', async () => {
      const mockRider = { phone: '8888888888' };
      const updateMock = vi.fn(() => ({
        eq: () => ({
          is: () => ({
            is: () => ({
              in: () => ({
                select: () => Promise.resolve({ data: [{ id: VALID_ORDER_ID }], error: null }),
              }),
            }),
          }),
        }),
      }));

      mockRiderExists();
      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null, rapido_booked_at: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: { message: 'temporary' } }) }) }) }) // detail fetch fails
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone (must NOT be reached)
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: null, error: null }) }) }) }) }) // active orders check (must NOT be reached)
        .mockReturnValueOnce({ update: updateMock }); // FCFS update (must NOT be reached)

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(updateMock).not.toHaveBeenCalled();
    });

    it('F22: with lat/lng present, uses estimateRoadRoute (zero Google) and publishes computed earning', async () => {
      const mockRider = { phone: '9000000000', is_online: true };
      const updateMock = vi.fn(() => ({
        eq: () => ({
          is: () => ({
            is: () => ({
              in: () => ({
                select: () => Promise.resolve({ data: [{ id: VALID_ORDER_ID }], error: null }),
              }),
            }),
          }),
        }),
      }));

      mockRiderExists();
      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null, rapido_booked_at: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { distance_km: null, duration_seconds: null, lat: 24.8, lng: 85.0, prep_deadline: null, created_at: new Date().toISOString(), rider_earning: 60 }, error: null }) }) }) }) // order details: no stored route, prior earning 60 but lat/lng present
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) }) // active orders check
        .mockReturnValueOnce({ update: updateMock }); // FCFS update

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(distanceMocks.getGoogleMapsRouteData).not.toHaveBeenCalled();
      const est = estimateRoadRoute({ lat: 24.79, lng: 85.01 }, { lat: 24.8, lng: 85.0 });
      const expectedEarning = calculateRiderEarning(est.distanceKm);
      expect(updateMock).toHaveBeenCalledWith(
        expect.objectContaining({ rider_earning: expectedEarning, distance_km: expect.any(Number), duration_seconds: expect.any(Number) }),
      );
    });

    it('F22: preserves prior rider_earning when distance and coords are absent (no recompute)', async () => {
      const mockRider = { phone: '9000000000', is_online: true };
      const updateMock = vi.fn(() => ({
        eq: () => ({
          is: () => ({
            is: () => ({
              in: () => ({
                select: () => Promise.resolve({ data: [{ id: VALID_ORDER_ID }], error: null }),
              }),
            }),
          }),
        }),
      }));

      mockRiderExists();
      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null, rapido_booked_at: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { distance_km: null, duration_seconds: null, lat: null, lng: null, prep_deadline: null, created_at: new Date().toISOString(), rider_earning: 60 }, error: null }) }) }) }) // order details: no coords, no distance, prior earning 60
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) }) // active orders check
        .mockReturnValueOnce({ update: updateMock }); // FCFS update

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(updateMock).toHaveBeenCalledWith(
        expect.objectContaining({ rider_earning: 60 }),
      );
      expect(updateMock).toHaveBeenCalledWith(
        expect.not.objectContaining({ distance_km: expect.anything() }),
      );
    });

    it('should reject via FCFS guard when early check passes but order taken before update', async () => {
      const mockOrder = { distance_km: 2, duration_seconds: null, lat: null, lng: null, rider_earning: 40 };
      const mockRider = { phone: '8888888888' };

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) }) // early check: rider_id is null
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }) // order details
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: null, error: null }) }) }) }) }) // active orders check
        .mockReturnValueOnce({ // FCFS update: returns empty (another rider claimed it first)
          update: () => ({
            eq: () => ({
              is: () => ({
                is: () => ({
                  in: () => ({
                    select: () => Promise.resolve({ data: [], error: null }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Order already taken or no longer available');
    });

    // Phase 0: solo-only FCFS — acceptOrder must never create a batch.
    it('should never write batch_id on accept (solo-only FCFS)', async () => {
      const mockOrder = { distance_km: 2.5, duration_seconds: 600, lat: null, lng: null };
      const mockRider = { phone: '8888888888' };
      const mockUpdatedRows = [{ id: VALID_ORDER_ID }];
      let capturedUpdate: Record<string, unknown> | null = null;

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }) // order details
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => Promise.resolve({ data: [], error: null }) }) }) }) // active orders: none
        .mockReturnValueOnce({ // FCFS update — capture payload
          update: (payload: Record<string, unknown>) => {
            capturedUpdate = payload;
            return {
              eq: () => ({
                is: () => ({
                  is: () => ({
                    in: () => ({
                      select: () => Promise.resolve({ data: mockUpdatedRows, error: null }),
                    }),
                  }),
                }),
              }),
            };
          },
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(capturedUpdate).not.toBeNull();
      expect(capturedUpdate as Record<string, unknown>).not.toHaveProperty('batch_id');
    });

    it('should keep full solo earning on 2nd accept with 1 active order (no batch discount)', async () => {
      const mockOrder = { distance_km: 2.5, duration_seconds: 600, lat: 24.795, lng: 85.015 };
      const mockRider = { phone: '8888888888', is_online: true };
      const mockUpdatedRows = [{ id: VALID_ORDER_ID }];
      let capturedUpdate: Record<string, unknown> | null = null;

      distanceMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce({ distanceKm: 4.0, durationSeconds: 600, legs: [] });

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }) // order details
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => Promise.resolve({ data: [{ id: 'other-order-id', lat: 24.793, lng: 85.013, distance_km: 2.0, order_status: 'preparing' }], error: null }) }) }) }) // active orders: 1 batchable
        .mockReturnValueOnce({ // FCFS update — capture payload
          update: (payload: Record<string, unknown>) => {
            capturedUpdate = payload;
            return {
              eq: () => ({
                is: () => ({
                  is: () => ({
                    in: () => ({
                      select: () => Promise.resolve({ data: mockUpdatedRows, error: null }),
                    }),
                  }),
                }),
              }),
            };
          },
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect((result as unknown as AcceptOrderSuccess).earning).toBe(41); // full solo earning, no batch discount
      expect(capturedUpdate as Record<string, unknown>).not.toHaveProperty('batch_id');
      expect((capturedUpdate as unknown as { rider_earning: number }).rider_earning).toBe(41);
    });

    it('should reject 3rd accept when rider already has 2 active orders', async () => {
      const mockOrder = { distance_km: 2.5, duration_seconds: 600, lat: null, lng: null };
      const mockRider = { phone: '8888888888' };

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }) // order details
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => Promise.resolve({ data: [{ id: 'order-a' }, { id: 'order-b' }], error: null }) }) }) }); // active orders: 2 → cap

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Rider already has 2 active orders. Complete one first.');
    });

    it('Gap3: 0 active orders → accepts any valid unassigned order (no distance gate)', async () => {
      const mockOrder = { distance_km: 5.0, duration_seconds: 600, lat: 24.79, lng: 85.06 };
      const mockRider = { phone: '8888888888', is_online: true };
      const mockUpdatedRows = [{ id: VALID_ORDER_ID }];

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery)
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => Promise.resolve({ data: [], error: null }) }) }) })
        .mockReturnValueOnce({
          update: () => ({
            eq: () => ({
              is: () => ({
                is: () => ({
                  in: () => ({
                    select: () => Promise.resolve({ data: mockUpdatedRows, error: null }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(distanceMocks.getGoogleMapsTripRouteData).not.toHaveBeenCalled();
    });

    it('Gap3: batchable pair accepts (delay within promise)', async () => {
      const mockOrder = { distance_km: 5.0, duration_seconds: 600, lat: 24.795, lng: 85.06, prep_deadline: '2099-01-01T00:00:00.000Z', created_at: new Date().toISOString(), rider_earning: null };
      const mockRider = { phone: '8888888888', is_online: true };
      const mockUpdatedRows = [{ id: VALID_ORDER_ID }];

      // 7km at 22km/h => 1145s (19min) but still within promise 15? Actually need feasible: use small trip 3km 491s (8min) < promise 15
      distanceMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce({ distanceKm: 3.0, durationSeconds: Math.round(3.0 / 22 * 3600), legs: [] });

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery)
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => Promise.resolve({ data: [{ id: 'active-1', lat: 24.793, lng: 85.02, distance_km: 3.0, order_status: 'preparing' }], error: null }) }) }) })
        .mockReturnValueOnce({
          update: () => ({
            eq: () => ({
              is: () => ({
                is: () => ({
                  in: () => ({
                    select: () => Promise.resolve({ data: mockUpdatedRows, error: null }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(distanceMocks.getGoogleMapsTripRouteData).not.toHaveBeenCalled();
    });

    it('Gap3: non-batchable pair rejects (batched ETA exceeds promise)', async () => {
      const mockOrder = { distance_km: 5.0, duration_seconds: 600, lat: 24.79, lng: 85.06, prep_deadline: '2099-01-01T00:00:00.000Z', created_at: new Date().toISOString(), rider_earning: null };
      const mockRider = { phone: '8888888888', is_online: true };

      // 25km at 22km/h => 4090s (68min) >> promise 15min => non-batchable
      distanceMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce({ distanceKm: 25.0, durationSeconds: Math.round(25.0 / 22 * 3600), legs: [] });

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery)
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => Promise.resolve({ data: [{ id: 'active-1', lat: 24.75, lng: 84.97, distance_km: 3.0, order_status: 'preparing' }], error: null }) }) }) });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Order too far to batch with your current order');
      expect(mocks.mockUpdate).not.toHaveBeenCalled();
    });

    it('Gap3: route null falls back to estimate and still rejects when estimate exceeds promise', async () => {
      // far candidate makes estimate trip huge (~30km => 4909s >> promise)
      const mockOrder = { distance_km: 5.0, duration_seconds: 600, lat: 24.95, lng: 85.15, prep_deadline: '2099-01-01T00:00:00.000Z', created_at: new Date().toISOString(), rider_earning: null };
      const mockRider = { phone: '8888888888', is_online: true };

      distanceMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce(null);

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery)
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => Promise.resolve({ data: [{ id: 'active-1', lat: 24.793, lng: 85.02, distance_km: 3.0, order_status: 'ready' }], error: null }) }) }) });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Order too far to batch with your current order');
    });

    it('Gap3: out_for_delivery active order always rejects second accept', async () => {
      const mockOrder = { distance_km: 5.0, duration_seconds: 600, lat: 24.79, lng: 85.06 };
      const mockRider = { phone: '8888888888', is_online: true };

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery)
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => Promise.resolve({ data: [{ id: 'active-1', lat: 24.793, lng: 85.02, distance_km: 3.0, order_status: 'out_for_delivery' }], error: null }) }) }) });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Finish your current delivery first — new orders unlock right after');
      expect(distanceMocks.getGoogleMapsTripRouteData).not.toHaveBeenCalled();
    });

    it('Gap3: missing distance_km uses estimateRoadRoute (zero Google) then batchable accepts', async () => {
      const mockOrder = { distance_km: null, duration_seconds: null, lat: 24.795, lng: 85.06, prep_deadline: '2099-01-01T00:00:00.000Z', created_at: new Date().toISOString(), rider_earning: null };
      const mockRider = { phone: '8888888888', is_online: true };
      const mockUpdatedRows = [{ id: VALID_ORDER_ID }];

      distanceMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce({ distanceKm: 3.0, durationSeconds: Math.round(3.0 / 22 * 3600), legs: [] });

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery)
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => Promise.resolve({ data: [{ id: 'active-1', lat: 24.793, lng: 85.02, distance_km: 3.0, order_status: 'preparing' }], error: null }) }) }) })
        .mockReturnValueOnce({
          update: () => ({
            eq: () => ({
              is: () => ({
                is: () => ({
                  in: () => ({
                    select: () => Promise.resolve({ data: mockUpdatedRows, error: null }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
    });

    it('GAP-7 [C7.2]: should reject accept when order is stale past prep_deadline + grace with no DB write', async () => {
      const now = Date.now();
      const mockOrder = {
        distance_km: 2.5,
        duration_seconds: 600,
        lat: 24.79,
        lng: 85.05,
        prep_deadline: new Date(now - 30 * 60 * 1000).toISOString(),
      };

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }); // order details returns stale order

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/stale/i);
      expect(mocks.mockUpdate).not.toHaveBeenCalled();
    });

    it('GAP-7 [C7.3]: should reject accept when rider is_online is false with clear error and no DB write', async () => {
      const mockOrder = { distance_km: 2.5, duration_seconds: 600, lat: 24.79, lng: 85.05 };
      const mockRider = { phone: '8888888888', is_online: false };

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null }, error: null }) }) }) }) // early rider_id check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }) // order details
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }); // rider details: is_online = false

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/offline/i);
      expect(mocks.mockUpdate).not.toHaveBeenCalled();
    });

    it('should reject accept when order is booked for Rapido', async () => {
      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery)
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null, rapido_booked_at: '2026-09-21T18:00:00Z' }, error: null }) }) }) });

      const result = await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/already taken or no longer available/i);
      expect(mocks.mockUpdate).not.toHaveBeenCalled();
    });

    it('acceptOrder final update atomically refuses Rapido-booked orders', async () => {
      const mockOrder = { distance_km: 5.2, duration_seconds: 600, lat: 24.79, lng: 85.01 };
      const mockRider = { phone: '8888888888', is_online: true };
      const mockUpdatedRows = [{ id: VALID_ORDER_ID }];
      const selectMock = vi.fn().mockResolvedValue({ data: mockUpdatedRows, error: null });
      const inMock = vi.fn().mockReturnValue({ select: selectMock });
      const isSpy = vi.fn();
      const isChain = { is: isSpy, in: inMock } as unknown as ReturnType<typeof isSpy>;
      isSpy.mockReturnValue(isChain);

      const finalUpdateChain = {
        update: () => ({
          eq: () => ({
            is: isSpy,
          }),
        }),
      };

      mocks.mockFrom
        .mockReturnValueOnce(mockRiderQuery) // verifyRiderExists
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rider_id: null, rapido_booked_at: null }, error: null }) }) }) }) // early check
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockOrder, error: null }) }) }) }) // order details
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockRider, error: null }) }) }) }) // rider phone
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) }) // active orders
        .mockReturnValueOnce(finalUpdateChain as unknown as ReturnType<typeof mocks.mockFrom>);

      await acceptOrder('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(isSpy).toHaveBeenCalledWith('rapido_booked_at', null);
    });
  });

  // ─── startRiding ──────────────────────────────────────────────────
  describe('startRiding', () => {
    it('should reject when rider session is invalid', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

      const result = await startRiding('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized');
    });

    it('should reject when rider session ID does not match riderId param', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({
        success: true,
        session: { id: 'different-rider-id', name: 'Other', phone: '1111111111' },
      });

      const result = await startRiding('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized: rider session does not match');
    });

    it('should reject invalid UUID', async () => {
      const result = await startRiding('valid_token', 'bad-id', VALID_RIDER_ID);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid order or rider ID');
    });

    it('should return error when order belongs to a different rider', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({
              data: { rider_id: 'other-rider-id', order_status: 'ready' },
              error: null,
            }),
          }),
        }),
      });

      const result = await startRiding('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Not your order');
    });

    it('should succeed when order is already out_for_delivery', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({
              data: { rider_id: VALID_RIDER_ID, order_status: 'out_for_delivery' },
              error: null,
            }),
          }),
        }),
      });

      const result = await startRiding('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
    });

    it('should update status to out_for_delivery on valid request', async () => {
      mockRiderExists();
      // 1st call: fetch order
      mocks.mockFrom
        .mockReturnValueOnce({
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({
                data: { rider_id: VALID_RIDER_ID, order_status: 'ready', manual_dispatch: true },
                error: null,
              }),
            }),
          }),
        })
        // 2nd call: update order
        .mockReturnValueOnce({
          update: () => ({
            eq: () => ({
              eq: () => ({
                in: () => ({
                  eq: () => ({
                    select: () => Promise.resolve({ data: [{ id: VALID_ORDER_ID }], error: null }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await startRiding('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(revalidateMocks.revalidatePath).toHaveBeenCalledWith('/admin/orders');
    });

    it('should write presence + history through the shared writer when lat/lng are provided', async () => {
      mockRiderExists();
      mocks.mockFrom
        // 1st call: fetch order
        .mockReturnValueOnce({
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({
                data: { rider_id: VALID_RIDER_ID, order_status: 'ready', manual_dispatch: true },
                error: null,
              }),
            }),
          }),
        })
        // 2nd call: update order status
        .mockReturnValueOnce({
          update: () => ({
            eq: () => ({
              eq: () => ({
                in: () => ({
                  eq: () => ({
                    select: () => Promise.resolve({ data: [{ id: VALID_ORDER_ID }], error: null }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await startRiding('valid_token', VALID_ORDER_ID, VALID_RIDER_ID, 28.6139, 77.209);

      expect(result.success).toBe(true);
      expect(writeMocks.recordRiderLocation).toHaveBeenCalledWith(VALID_RIDER_ID, 28.6139, 77.209);
      expect(mocks.mockFrom.mock.calls.map((c) => c[0])).toEqual(['riders', 'orders', 'orders']);
      // Route ensuring is delegated to the shared helper (owner dispatch uses it too).
      expect(routeMocks.ensureOrderRoutePolyline).toHaveBeenCalledWith(VALID_ORDER_ID);
    });

    it('ensures the road route once at trip start via the shared helper', async () => {
      routeMocks.ensureOrderRoutePolyline.mockResolvedValueOnce('ENCODED_ROUTE');
      mockRiderExists();
      mocks.mockFrom
        // 1st call: fetch order
        .mockReturnValueOnce({
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({
                data: { rider_id: VALID_RIDER_ID, order_status: 'ready', manual_dispatch: true, lat: 24.8, lng: 85.0 },
                error: null,
              }),
            }),
          }),
        })
        // 2nd call: update order status
        .mockReturnValueOnce({
          update: () => ({
            eq: () => ({
              eq: () => ({
                in: () => ({
                  eq: () => ({
                    select: () => Promise.resolve({ data: [{ id: VALID_ORDER_ID }], error: null }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await startRiding('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      // Fetch + persist live in the shared helper (covered by orderRoute.test.ts);
      // startRiding only needs to delegate exactly once for this order.
      expect(routeMocks.ensureOrderRoutePolyline).toHaveBeenCalledWith(VALID_ORDER_ID);
      expect(routeMocks.ensureOrderRoutePolyline).toHaveBeenCalledTimes(1);
      expect(writeMocks.recordRiderLocation).not.toHaveBeenCalled();
    });

    it('should return error on DB update failure', async () => {
      mockRiderExists();
      mocks.mockFrom
        .mockReturnValueOnce({
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({
                data: { rider_id: VALID_RIDER_ID, order_status: 'ready', manual_dispatch: true },
                error: null,
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          update: () => ({
            eq: () => ({
              eq: () => ({
                in: () => ({
                  eq: () => ({
                    select: () => Promise.resolve({ data: null, error: { message: 'Update failed' } }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await startRiding('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Update failed');
    });

    it('BUG-012: should fail when the update matches zero rows (order flipped mid-race)', async () => {
      mockRiderExists();
      mocks.mockFrom
        .mockReturnValueOnce({
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({
                data: { rider_id: VALID_RIDER_ID, order_status: 'ready', manual_dispatch: true },
                error: null,
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          update: () => ({
            eq: () => ({
              eq: () => ({
                in: () => ({
                  eq: () => ({
                    select: () => Promise.resolve({ data: [], error: null }),
                  }),
                }),
              }),
            }),
          }),
        });

      const result = await startRiding('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toMatch(/no longer eligible|state/i);
    });
  });

  // ─── markOrderAsDeliveredRider ─────────────────────────────────────
  describe('markOrderAsDeliveredRider', () => {
    it('should reject when rider session is invalid', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

      const result = await markOrderAsDeliveredRider('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized');
    });

    it('should reject when rider session ID does not match riderId param', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({
        success: true,
        session: { id: 'different-rider-id', name: 'Other', phone: '1111111111' },
      });

      const result = await markOrderAsDeliveredRider('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized: rider session does not match');
    });

    it('should reject invalid UUID', async () => {
      const result = await markOrderAsDeliveredRider('valid_token', 'bad-id', VALID_RIDER_ID);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid order or rider ID');
    });

    it('should return error when order belongs to a different rider', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({
              data: { rider_id: 'other-rider', order_status: 'out_for_delivery', rider_earning: 500 },
              error: null,
            }),
          }),
        }),
      });

      const result = await markOrderAsDeliveredRider('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Not your order');
    });

    it('should return error when order status is not out_for_delivery', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({
              data: { rider_id: VALID_RIDER_ID, order_status: 'ready', rider_earning: 500 },
              error: null,
            }),
          }),
        }),
      });

      const result = await markOrderAsDeliveredRider('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Order must be out for delivery');
    });

    it('should call deliver_order RPC on valid request', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({
              data: { rider_id: VALID_RIDER_ID, order_status: 'out_for_delivery', rider_earning: 650, lat: 24.79, lng: 85.01, pickup_otp_verified_at: '2026-10-19T10:00:00.000Z' },
              error: null,
            }),
          }),
        }),
      });
      mocks.mockFrom.mockReturnValueOnce(mockRiderLocationQuery);

      mocks.mockRpc.mockResolvedValueOnce({ error: null });

      const result = await markOrderAsDeliveredRider('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(mocks.mockRpc).toHaveBeenCalledWith('deliver_order', {
        p_order_id: VALID_ORDER_ID,
        p_rider_id: VALID_RIDER_ID,
        p_rider_earning: 650,
      });
    });

    it('should default rider_earning to 41 when not set', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({
              data: { rider_id: VALID_RIDER_ID, order_status: 'out_for_delivery', rider_earning: null, lat: 24.79, lng: 85.01, pickup_otp_verified_at: '2026-10-19T10:00:00.000Z' },
              error: null,
            }),
          }),
        }),
      });
      mocks.mockFrom.mockReturnValueOnce(mockRiderLocationQuery);

      mocks.mockRpc.mockResolvedValueOnce({ error: null });

      await markOrderAsDeliveredRider('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(mocks.mockRpc).toHaveBeenCalledWith('deliver_order', {
        p_order_id: VALID_ORDER_ID,
        p_rider_id: VALID_RIDER_ID,
        p_rider_earning: 41,
      });
    });

    it('should return error on RPC failure', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({
              data: { rider_id: VALID_RIDER_ID, order_status: 'out_for_delivery', rider_earning: 600, lat: 24.79, lng: 85.01, pickup_otp_verified_at: '2026-10-19T10:00:00.000Z' },
              error: null,
            }),
          }),
        }),
      });
      mocks.mockFrom.mockReturnValueOnce(mockRiderLocationQuery);

      mocks.mockRpc.mockResolvedValueOnce({ error: { message: 'RPC failed' } });

      const result = await markOrderAsDeliveredRider('valid_token', VALID_ORDER_ID, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('RPC failed');
    });

    it('rejects delivering batch stop 2 before stop 1 is delivered (F11)', async () => {
      const orderId2 = '22222222-2222-3333-4444-555555555555';
      const batchId = 'b1-aaaa-bbbb-cccc-dddddddddddd';
      mockRiderExists();
      // order is stop 2
      mocks.mockFrom.mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({
              data: { rider_id: VALID_RIDER_ID, order_status: 'out_for_delivery', rider_earning: 60, batch_id: batchId, batch_index: 2, lat: 24.79, lng: 85.01, pickup_otp_verified_at: '2026-10-19T10:00:00.000Z' },
              error: null,
            }),
          }),
        }),
      });
      mocks.mockFrom.mockReturnValueOnce(mockRiderLocationQuery);
      // first stop not delivered
      mocks.mockFrom.mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            eq: () => ({
              single: () => Promise.resolve({
                data: { order_status: 'out_for_delivery' },
                error: null,
              }),
            }),
          }),
        }),
      });
      mocks.mockRpc.mockResolvedValueOnce({ error: null });

      const result = await markOrderAsDeliveredRider('valid_token', orderId2, VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Batch: deliver stop 1 first');
      expect(mocks.mockRpc).not.toHaveBeenCalled();
    });

    it('allows stop 2 when stop 1 is delivered', async () => {
      const orderId2 = '22222222-2222-3333-4444-555555555555';
      const batchId = 'b1-aaaa-bbbb-cccc-dddddddddddd';
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({
              data: { rider_id: VALID_RIDER_ID, order_status: 'out_for_delivery', rider_earning: 60, batch_id: batchId, batch_index: 2, lat: 24.79, lng: 85.01, pickup_otp_verified_at: '2026-10-19T10:00:00.000Z' },
              error: null,
            }),
          }),
        }),
      });
      mocks.mockFrom.mockReturnValueOnce(mockRiderLocationQuery);
      mocks.mockFrom.mockReturnValueOnce({
        select: () => ({
          eq: () => ({
            eq: () => ({
              single: () => Promise.resolve({
                data: { order_status: 'delivered' },
                error: null,
              }),
            }),
          }),
        }),
      });
      mocks.mockRpc.mockResolvedValueOnce({ error: null });

      const result = await markOrderAsDeliveredRider('valid_token', orderId2, VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(mocks.mockRpc).toHaveBeenCalledWith('deliver_order', {
        p_order_id: orderId2,
        p_rider_id: VALID_RIDER_ID,
        p_rider_earning: 60,
      });
    });
  });

  // ─── updateLocation ──────────────────────────────────────────────
  describe('updateLocation', () => {
    it('should reject invalid UUID', async () => {
      const result = await updateLocation('valid_token', 'bad-id', 28.61, 77.20);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid rider ID');
    });

    it('should reject when rider session is invalid', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

      const result = await updateLocation('valid_token', VALID_RIDER_ID, 28.61, 77.20);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized');
    });

    it('should reject when rider session ID does not match riderId', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({
        success: true,
        session: { id: 'different-rider-id', name: 'Other', phone: '1111111111' },
      });

      const result = await updateLocation('valid_token', VALID_RIDER_ID, 28.61, 77.20);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized: rider session does not match');
    });

    it('should write through the shared recordRiderLocation writer with a valid session', async () => {
      writeMocks.recordRiderLocation.mockResolvedValueOnce({ success: true });

      const result = await updateLocation('valid_token', VALID_RIDER_ID, 28.6139, 77.209);

      expect(result.success).toBe(true);
      expect(writeMocks.recordRiderLocation).toHaveBeenCalledWith(VALID_RIDER_ID, 28.6139, 77.209);
    });

    it('should surface the shared writer error when the write fails', async () => {
      writeMocks.recordRiderLocation.mockResolvedValueOnce({ success: false, error: 'DB down' });

      const result = await updateLocation('valid_token', VALID_RIDER_ID, 28.6139, 77.209);

      expect(result).toEqual({ success: false, error: 'DB down' });
    });
  });

  // ─── setRiderOnline ──────────────────────────────────────────────
  describe('setRiderOnline', () => {
    it('should reject invalid UUID', async () => {
      const result = await setRiderOnline('valid_token', 'bad-id', true);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid rider ID');
    });

    it('should reject when rider session is invalid', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

      const result = await setRiderOnline('valid_token', VALID_RIDER_ID, true);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized');
    });

    it('should reject when rider session ID does not match riderId', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({
        success: true,
        session: { id: 'different-rider-id', name: 'Other', phone: '1111111111' },
      });

      const result = await setRiderOnline('valid_token', VALID_RIDER_ID, true);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized: rider session does not match');
    });

    it('should update is_online to true with valid session', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce({
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
        }),
      });

      const result = await setRiderOnline('valid_token', VALID_RIDER_ID, true);

      expect(result.success).toBe(true);
      expect(mocks.mockFrom).toHaveBeenCalledWith('riders');
    });

    it('should update is_online to false with valid session', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce({
        update: () => ({
          eq: () => Promise.resolve({ error: null }),
        }),
      });

      const result = await setRiderOnline('valid_token', VALID_RIDER_ID, false);

      expect(result.success).toBe(true);
    });

    it('should return error on DB failure', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce({
        update: () => ({
          eq: () => Promise.resolve({ error: { message: 'Update failed' } }),
        }),
      });

      const result = await setRiderOnline('valid_token', VALID_RIDER_ID, true);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Update failed');
    });
  });

  // ─── getRiderStats ────────────────────────────────────────────────
  describe('getRiderStats', () => {
    it('should return zero stats for invalid UUID', async () => {
      const result = await getRiderStats('bad-id');

      expect(result.totalDeliveries).toBe(0);
      expect(result.totalEarnings).toBe(0);
      expect(result.todayDeliveries).toBe(0);
      expect(result.todayEarnings).toBe(0);
      expect(result.todayDistanceKm).toBe(0);
    });

    it('should return total stats from riders table and today stats from orders', async () => {
      mockRiderExists();
      mocks.mockSingle.mockResolvedValueOnce({
        data: { total_deliveries: 42, total_earnings: 25000 },
        error: null,
      });
      mocks.mockGte.mockResolvedValueOnce({ count: 3, error: null });
      mocks.mockGte.mockResolvedValueOnce({
        data: [
          { rider_earning: 550, distance_km: 5.0 },
          { rider_earning: 600, distance_km: 10.0 },
        ],
        error: null,
      });

      const result = await getRiderStats(VALID_RIDER_ID, 'valid_token');

      expect(result.totalDeliveries).toBe(42);
      expect(result.totalEarnings).toBe(25000);
      expect(result.todayDeliveries).toBe(3);
      expect(result.todayEarnings).toBe(1150);
      expect(result.todayDistanceKm).toBe(15);
      expect(result.todayNightlyBonus).toBe(0);
    });

    it('should calculate nightly bonus for riders with >=6 and >=10 deliveries', async () => {
      // Test 6 deliveries (₹100 bonus)
      mockRiderExists();
      mocks.mockSingle.mockResolvedValueOnce({
        data: { total_deliveries: 10, total_earnings: 5000 },
        error: null,
      });
      mocks.mockGte.mockResolvedValueOnce({ count: 6, error: null });
      mocks.mockGte.mockResolvedValueOnce({
        data: Array(6).fill({ rider_earning: 50, distance_km: 2.0 }),
        error: null,
      });

      const result6 = await getRiderStats(VALID_RIDER_ID, 'valid_token');
      expect(result6.todayDeliveries).toBe(6);
      expect(result6.todayNightlyBonus).toBe(100);
      expect(result6.todayEarnings).toBe(300 + 100); // 6 * 50 + 100
      expect(result6.totalEarnings).toBe(5000 + 100);

      // Test 10 deliveries (₹200 bonus)
      mockRiderExists();
      mocks.mockSingle.mockResolvedValueOnce({
        data: { total_deliveries: 20, total_earnings: 10000 },
        error: null,
      });
      mocks.mockGte.mockResolvedValueOnce({ count: 10, error: null });
      mocks.mockGte.mockResolvedValueOnce({
        data: Array(10).fill({ rider_earning: 50, distance_km: 2.0 }),
        error: null,
      });

      const result10 = await getRiderStats(VALID_RIDER_ID, 'valid_token');
      expect(result10.todayDeliveries).toBe(10);
      expect(result10.todayNightlyBonus).toBe(200);
      expect(result10.todayEarnings).toBe(500 + 200); // 10 * 50 + 200
      expect(result10.totalEarnings).toBe(10000 + 200);
    });

    it('should handle null rider data gracefully', async () => {
      mockRiderExists();
      mocks.mockSingle.mockResolvedValueOnce({ data: null, error: null });
      mocks.mockGte.mockResolvedValueOnce({ count: 0, error: null });
      mocks.mockGte.mockResolvedValueOnce({ data: [], error: null });
      mocks.mockGte.mockResolvedValueOnce({ count: 0, error: null });
      mocks.mockGte.mockResolvedValueOnce({ data: [], error: null });

      const result = await getRiderStats(VALID_RIDER_ID, 'valid_token');

      expect(result.totalDeliveries).toBe(0);
      expect(result.totalEarnings).toBe(0);
      expect(result.todayDeliveries).toBe(0);
      expect(result.todayEarnings).toBe(0);
    });

    it('should count a batched trip as one nightly-bonus step', async () => {
      mockRiderExists();
      mocks.mockSingle.mockResolvedValueOnce({
        data: { total_deliveries: 10, total_earnings: 5000 },
        error: null,
      });
      // Head count sees all 6 delivered stops …
      mocks.mockGte.mockResolvedValueOnce({ count: 6, error: null });
      // … but two share a batch, so only 5 bonus steps (< 6 ⇒ no bonus)
      mocks.mockGte.mockResolvedValueOnce({
        data: [
          { rider_earning: 50, distance_km: 2.0, batch_id: 'batch-xyz' },
          { rider_earning: 50, distance_km: 2.0, batch_id: 'batch-xyz' },
          { rider_earning: 50, distance_km: 2.0, batch_id: null },
          { rider_earning: 50, distance_km: 2.0, batch_id: null },
          { rider_earning: 50, distance_km: 2.0, batch_id: null },
          { rider_earning: 50, distance_km: 2.0, batch_id: null },
        ],
        error: null,
      });

      const result = await getRiderStats(VALID_RIDER_ID, 'valid_token');

      expect(result.todayDeliveries).toBe(6);
      expect(result.todayEarnings).toBe(300);
      expect(result.todayNightlyBonus).toBe(0);
    });

    it('should not double-count dead miles in the fee breakdown for batched stops', async () => {
      mockRiderExists();
      mocks.mockSingle.mockResolvedValueOnce({
        data: { total_deliveries: 2, total_earnings: 94 },
        error: null,
      });
      mocks.mockGte.mockResolvedValueOnce({ count: 2, error: null });
      mocks.mockGte.mockResolvedValueOnce({
        data: [
          { rider_earning: 53, distance_km: 3.5, batch_id: 'batch-xyz' },
          { rider_earning: 41, distance_km: 2.0, batch_id: 'batch-xyz' },
        ],
        error: null,
      });

      const result = await getRiderStats(VALID_RIDER_ID, 'valid_token');
      // 7 km fee is now 64: 15 + ceil(7)*7 = 15+49=64 (F2) — recomputed: 3.5km fee 45 (UPTO_5KM) + remainder 8 = 53 matches solo; batched first row uses fee + remainder, not full solo breakdown
      const expected = calculateEarningBreakdown(3.5);
      // fee = calculateDeliveryFee(3.5)=45, pickup = max(0,53-45)=8 → same as solo pickup 8 for this distance
      expect(result.todayEarnings).toBe(94);
      // Second stop of the trip carries no separate pickup pay
      expect(result.todayPickupPay).toBe(expected.pickupPay);
      expect(result.todayDeliveryFees).toBe(expected.deliveryFee + 41);
      // column reconciliation (F17): Delivery + Pickup must equal ledger total
      expect(result.todayDeliveryFees + result.todayPickupPay).toBe(result.todayEarnings);
    });

    it('column reconciliation (F17): rider Delivery + Pickup equals ledger for batched rows', async () => {
      mockRiderExists();
      mocks.mockSingle.mockResolvedValueOnce({
        data: { total_deliveries: 2, total_earnings: 94 },
        error: null,
      });
      mocks.mockGte.mockResolvedValueOnce({ count: 2, error: null });
      mocks.mockGte.mockResolvedValueOnce({
        data: [
          // 7 km fee is now 64: 15 + ceil(7)*7 = 15+49=64 (F2). First batched leg earns fee only (64), second 30 => ledger 94
          // Old code would invent solo pickup 14 (ceil7*2) making columns 108 vs 94
          { rider_earning: 64, distance_km: 7, batch_id: 'batch-xyz' },
          { rider_earning: 30, distance_km: 2.0, batch_id: 'batch-xyz' },
        ],
        error: null,
      });

      const result = await getRiderStats(VALID_RIDER_ID, 'valid_token');
      expect(result.todayDeliveryFees + result.todayPickupPay).toBe(result.todayEarnings);
      expect(result.todayPickupPay).toBeLessThan(14); // solo 7km pickup 14 must not be invented
      // fee 64 + remainder 0 = 64, second duplicate 30 → delivery 94 pickup 0
      expect(result.todayDeliveryFees).toBe(94);
      expect(result.todayPickupPay).toBe(0);
    });
  });

  // ─── getRiderEarningHistory ─────────────────────────────────────
  describe('getRiderEarningHistory', () => {
    const nowIso = new Date().toISOString();
    // history query: select → eq → eq → gte → order(promise)
    const historyChain = (data: unknown) => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            gte: () => ({
              order: () => Promise.resolve({ data, error: null }),
            }),
          }),
        }),
      }),
    });

    it('should count a batched trip as one nightly-bonus step in the week total', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce(historyChain([
        { rider_earning: 50, distance_km: 2.0, delivered_at: nowIso, batch_id: 'batch-xyz' },
        { rider_earning: 50, distance_km: 2.0, delivered_at: nowIso, batch_id: 'batch-xyz' },
        { rider_earning: 50, distance_km: 2.0, delivered_at: nowIso, batch_id: null },
        { rider_earning: 50, distance_km: 2.0, delivered_at: nowIso, batch_id: null },
        { rider_earning: 50, distance_km: 2.0, delivered_at: nowIso, batch_id: null },
        { rider_earning: 50, distance_km: 2.0, delivered_at: nowIso, batch_id: null },
      ]));

      const result = await getRiderEarningHistory(VALID_RIDER_ID, 'valid_token');

      expect(result.weekTotal.deliveries).toBe(6);
      expect(result.weekTotal.earnings).toBe(300);
      // 5 bonus steps (< 6 ⇒ no nightly bonus)
      expect(result.weekTotal.bonus).toBe(0);
      expect(result.weekTotal.total).toBe(300);
    });

    it('should not double-count pickup pay for the duplicate batch stop', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce(historyChain([
        { rider_earning: 53, distance_km: 3.5, delivered_at: nowIso, batch_id: 'batch-xyz' },
        { rider_earning: 41, distance_km: 2.0, delivered_at: nowIso, batch_id: 'batch-xyz' },
      ]));

      const result = await getRiderEarningHistory(VALID_RIDER_ID, 'valid_token');
      // 7 km fee is now 64: 15 + ceil(7)*7 = 15+49=64 (F2) — recomputed: 3.5km fee 45 + remainder 8 = 53 matches solo; batched first row uses fee + remainder
      const expected = calculateEarningBreakdown(3.5);
      const day = result.weekly.find((d) => d.deliveries === 2);

      expect(result.weekTotal.deliveries).toBe(2);
      expect(result.weekTotal.earnings).toBe(94);
      expect(day).toBeDefined();
      expect(day!.pickupPay).toBe(expected.pickupPay);
      expect(day!.deliveryFees).toBe(expected.deliveryFee + 41);
      // column reconciliation (F17): Delivery + Pickup must equal ledger (bonus 0 → total == earnings)
      expect(day!.deliveryFees + day!.pickupPay).toBe(day!.total);
    });

    it('column reconciliation (F17): history Delivery + Pickup equals ledger for batched rows', async () => {
      mockRiderExists();
      mocks.mockFrom.mockReturnValueOnce(historyChain([
        // 7 km fee is now 64: 15 + ceil(7)*7 = 15+49=64 (F2). First batched leg earns fee only (64), second 30 => ledger 94
        { rider_earning: 64, distance_km: 7, delivered_at: nowIso, batch_id: 'batch-xyz' },
        { rider_earning: 30, distance_km: 2.0, delivered_at: nowIso, batch_id: 'batch-xyz' },
      ]));

      const result = await getRiderEarningHistory(VALID_RIDER_ID, 'valid_token');
      const day = result.weekly.find((d) => d.deliveries === 2);
      expect(day).toBeDefined();
      expect(day!.deliveryFees + day!.pickupPay).toBe(day!.total);
      expect(day!.pickupPay).toBeLessThan(14); // solo 7km pickup 14 must not be invented
      expect(day!.deliveryFees).toBe(94);
      expect(day!.pickupPay).toBe(0);
    });
  });

  // ─── getRiderActiveOrder ──────────────────────────────────────────
  describe('getRiderActiveOrder', () => {
    it('should return null for invalid UUID', async () => {
      const result = await getRiderActiveOrder('bad-id');
      expect(result).toBeNull();
    });

    it('should return active order when one exists', async () => {
      const mockOrder = { id: VALID_ORDER_ID, order_status: 'out_for_delivery', rider_id: VALID_RIDER_ID };
      mocks.mockLimit.mockResolvedValueOnce({ data: [mockOrder], error: null });

      const result = await getRiderActiveOrder(VALID_RIDER_ID, 'valid_token');

      expect(result).toEqual(mockOrder);
    });

    it('should return null when no active order exists', async () => {
      mocks.mockLimit.mockResolvedValueOnce({ data: [], error: null });

      const result = await getRiderActiveOrder(VALID_RIDER_ID, 'valid_token');

      expect(result).toBeNull();
    });

    it('BUG-011: returns null when the rider has been deactivated', async () => {
      // verifyRiderExists gates on .eq('is_active', true) in SQL — a deactivated
      // rider yields the NOT-FOUND shape: { data: null, error }.
      mocks.mockSingle.mockReturnValueOnce(Promise.resolve({ data: null, error: { message: 'Rider not found' } }));

      const result = await getRiderActiveOrder(VALID_RIDER_ID, 'valid_token');

      expect(result).toBeNull();
      expect(mocks.mockFrom).not.toHaveBeenCalledWith('orders');
    });
  });

  // ─── getUnassignedOrders ──────────────────────────────────────────
  describe('getUnassignedOrders', () => {
    it('should return unassigned orders ordered by created_at', async () => {
      const mockOrders = [
        { id: '33333333-3333-3333-3333-333333333333', order_status: 'preparing', rider_id: null, lat: 24.79, lng: 85.01, created_at: new Date().toISOString(), prep_deadline: null },
        { id: '44444444-4444-4444-4444-444444444444', order_status: 'ready', rider_id: null, lat: 24.79, lng: 85.02, created_at: new Date().toISOString(), prep_deadline: null },
      ];
      // rider is_online true, 0 active, candidates = mockOrders, no rejections
      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) })
        .mockReturnValueOnce(mockCandidateQuery(mockOrders))
        .mockReturnValueOnce({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) });

      const result = await getUnassignedOrders('valid_token');

      expect(result).toEqual(mockOrders);
      expect(mocks.mockFrom).toHaveBeenCalledWith('orders');
    });

    it('should return empty array when no unassigned orders', async () => {
      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) })
        .mockReturnValueOnce(mockCandidateQuery([]))
        .mockReturnValueOnce({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) });

      const result = await getUnassignedOrders('valid_token');

      expect(result).toEqual([]);
    });

    it('should return empty array when rider is deactivated in database', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({ success: false, error: 'Invalid session' });

      const result = await getUnassignedOrders('valid_token');

      expect(result).toEqual([]);
    });

    it('GAP-7 [C7.1]: should exclude stale orders past prep_deadline + grace', async () => {
      const now = Date.now();
      const freshOrder = {
        id: '55555555-5555-5555-5555-555555555555',
        order_status: 'ready',
        rider_id: null,
        lat: 24.79,
        lng: 85.01,
        prep_deadline: new Date(now + 10 * 60 * 1000).toISOString(),
        created_at: new Date().toISOString(),
      };
      const staleOrder = {
        id: '66666666-6666-6666-6666-666666666666',
        order_status: 'ready',
        rider_id: null,
        lat: 24.79,
        lng: 85.02,
        prep_deadline: new Date(now - 25 * 60 * 1000).toISOString(),
        created_at: new Date().toISOString(),
      };
      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) })
        .mockReturnValueOnce(mockCandidateQuery([freshOrder, staleOrder]))
        .mockReturnValueOnce({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) });

      const result = await getUnassignedOrders('valid_token');

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('55555555-5555-5555-5555-555555555555');
    });
  });

  // ─── getOffersForRider (Gap 2) ─────────────────────────────────
  describe('getOffersForRider', () => {
    it('should return { success: false } on invalid token', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({ success: false, error: 'Invalid session' });

      const result = await getOffersForRider('bad_token');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid session');
    });

    it('offline rider → []', async () => {
      mocks.mockFrom.mockReturnValueOnce({
        select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: false }, error: null }) }) }),
      });

      const result = await getOffersForRider('valid_token');

      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
    });

    it('2 active orders → []', async () => {
      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({
          select: () => ({
            eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [{ id: 'a' }, { id: 'b' }], error: null }) }) }),
          }),
        });

      const result = await getOffersForRider('valid_token');

      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
    });

    it('1 active out_for_delivery → []', async () => {
      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({
          select: () => ({
            eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [{ id: 'active-1', order_status: 'out_for_delivery', lat: 24.79, lng: 85.01, distance_km: 2 }], error: null }) }) }),
          }),
        });

      const result = await getOffersForRider('valid_token');

      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
    });

    it('0 active → all candidates (non-stale, with lat/lng)', async () => {
      const candidates = [
        { id: '77777777-7777-7777-7777-777777777777', order_status: 'preparing', rider_id: null, lat: 24.79, lng: 85.01, distance_km: 2, prep_deadline: null, created_at: new Date().toISOString() },
        { id: '88888888-8888-8888-8888-888888888888', order_status: 'ready', rider_id: null, lat: 24.79, lng: 85.02, distance_km: 3, prep_deadline: null, created_at: new Date().toISOString() },
      ];
      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) })
        .mockReturnValueOnce(mockCandidateQuery(candidates))
        .mockReturnValueOnce({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) });

      const result = await getOffersForRider('valid_token');

      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(2);
    });

    it('1 active + non-batchable candidate → excluded', async () => {
      const active = [{ id: 'active-1', order_status: 'preparing', lat: 24.793, lng: 85.02, distance_km: 3.0, duration_seconds: 500, prep_deadline: '2099-01-01T00:00:00.000Z' }];
      const candidates = [
        { id: '99999999-9999-9999-9999-999999999999', order_status: 'preparing', rider_id: null, lat: 24.95, lng: 85.15, distance_km: 5.0, duration_seconds: 500, prep_deadline: '2099-01-01T00:00:00.000Z', created_at: new Date().toISOString() },
      ];
      const resto = { lat: 24.79, lng: 85.01 };
      const first = { lat: 24.793, lng: 85.02 };
      const second = { lat: 24.95, lng: 85.15 };
      const m = new Map<string, { distanceKm: number; durationSeconds: number }>();
      m.set(matrixLegKey(resto, first), { distanceKm: 3.0, durationSeconds: Math.round(3.0 / 22 * 3600) });
      m.set(matrixLegKey(first, second), { distanceKm: 20.0, durationSeconds: Math.round(20.0 / 22 * 3600) });
      m.set(matrixLegKey(resto, second), { distanceKm: 5.0, durationSeconds: Math.round(5.0 / 22 * 3600) });
      distanceMocks.getGoogleMapsRouteMatrixData.mockResolvedValueOnce(m);

      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: active, error: null }) }) }) }) })
        .mockReturnValueOnce(mockCandidateQuery(candidates))
        .mockReturnValueOnce({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) });

      const result = await getOffersForRider('valid_token');

      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
    });

    it('1 active + batchable candidate → included', async () => {
      const active = [{ id: 'active-1', order_status: 'preparing', lat: 24.793, lng: 85.02, distance_km: 3.0, duration_seconds: 500, prep_deadline: '2099-01-01T00:00:00.000Z' }];
      const candidates = [
        { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', order_status: 'preparing', rider_id: null, lat: 24.795, lng: 85.06, distance_km: 2.0, duration_seconds: 500, prep_deadline: '2099-01-01T00:00:00.000Z', created_at: new Date().toISOString() },
      ];
      const resto = { lat: 24.79, lng: 85.01 };
      const first = { lat: 24.793, lng: 85.02 };
      const second = { lat: 24.795, lng: 85.06 };
      const m = new Map<string, { distanceKm: number; durationSeconds: number }>();
      m.set(matrixLegKey(resto, first), { distanceKm: 1.0, durationSeconds: Math.round(1.0 / 22 * 3600) });
      m.set(matrixLegKey(first, second), { distanceKm: 1.5, durationSeconds: Math.round(1.5 / 22 * 3600) });
      m.set(matrixLegKey(resto, second), { distanceKm: 2.0, durationSeconds: Math.round(2.0 / 22 * 3600) });
      distanceMocks.getGoogleMapsRouteMatrixData.mockResolvedValueOnce(m);

      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: active, error: null }) }) }) }) })
        .mockReturnValueOnce(mockCandidateQuery(candidates))
        .mockReturnValueOnce({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) });

      const result = await getOffersForRider('valid_token');

      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(1);
      expect(result.data![0].id).toBe('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
    });

    it('rejected within cooldown → excluded', async () => {
      const candidates = [
        { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', order_status: 'preparing', rider_id: null, lat: 24.79, lng: 85.01, distance_km: 2, prep_deadline: null, created_at: new Date().toISOString() },
      ];
      const rejections = [{ order_id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', rejected_at: new Date().toISOString() }];

      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) })
        .mockReturnValueOnce(mockCandidateQuery(candidates))
        .mockReturnValueOnce({ select: () => ({ eq: () => Promise.resolve({ data: rejections, error: null }) }) });

      const result = await getOffersForRider('valid_token');

      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
    });

    it('rejection older than cooldown → included', async () => {
      const candidates = [
        { id: 'cccccccc-cccc-cccc-cccc-cccccccccccc', order_status: 'preparing', rider_id: null, lat: 24.79, lng: 85.01, distance_km: 2, prep_deadline: null, created_at: new Date().toISOString() },
      ];
      const oldRejectedAt = new Date(Date.now() - (OFFER_REJECT_COOLDOWN_SECONDS + 10) * 1000).toISOString();
      const rejections = [{ order_id: 'cccccccc-cccc-cccc-cccc-cccccccccccc', rejected_at: oldRejectedAt }];

      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) })
        .mockReturnValueOnce(mockCandidateQuery(candidates))
        .mockReturnValueOnce({ select: () => ({ eq: () => Promise.resolve({ data: rejections, error: null }) }) });

      const result = await getOffersForRider('valid_token');

      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(1);
    });

    it('excludes candidates with null lat/lng', async () => {
      const candidates = [
        { id: 'dddddddd-dddd-dddd-dddd-dddddddddddd', order_status: 'preparing', rider_id: null, lat: null, lng: null, distance_km: 2, prep_deadline: null, created_at: new Date().toISOString() },
        { id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', order_status: 'preparing', rider_id: null, lat: 24.79, lng: 85.01, distance_km: 2, prep_deadline: null, created_at: new Date().toISOString() },
      ];
      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) })
        .mockReturnValueOnce(mockCandidateQuery(candidates))
        .mockReturnValueOnce({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) });

      const result = await getOffersForRider('valid_token');

      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(1);
      expect(result.data![0].id).toBe('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
    });

    it('matrix snapshot cache avoids second Google call for same pair within TTL', async () => {
      const active = [{ id: 'active-cache-1', order_status: 'preparing', lat: 24.793, lng: 85.02, distance_km: 3.0, duration_seconds: 500, prep_deadline: '2099-01-01T00:00:00.000Z' }];
      const candidates = [
        { id: 'ffff0000-ffff-ffff-ffff-ffffffffffff', order_status: 'preparing', rider_id: null, lat: 24.795, lng: 85.06, distance_km: 2.0, duration_seconds: 500, prep_deadline: '2099-01-01T00:00:00.000Z', created_at: new Date().toISOString() },
      ];
      const resto = { lat: 24.79, lng: 85.01 };
      const first = { lat: 24.793, lng: 85.02 };
      const secondPt = { lat: 24.795, lng: 85.06 };
      const m = new Map<string, { distanceKm: number; durationSeconds: number }>();
      m.set(matrixLegKey(resto, first), { distanceKm: 1.0, durationSeconds: Math.round(1.0 / 22 * 3600) });
      m.set(matrixLegKey(first, secondPt), { distanceKm: 1.5, durationSeconds: Math.round(1.5 / 22 * 3600) });
      m.set(matrixLegKey(resto, secondPt), { distanceKm: 2.0, durationSeconds: Math.round(2.0 / 22 * 3600) });
      distanceMocks.getGoogleMapsRouteMatrixData.mockResolvedValueOnce(m);

      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: active, error: null }) }) }) }) })
        .mockReturnValueOnce(mockCandidateQuery(candidates))
        .mockReturnValueOnce({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) });

      const firstRes = await getOffersForRider('valid_token');
      expect(firstRes.success).toBe(true);
      expect(firstRes.data).toHaveLength(1);
      expect(distanceMocks.getGoogleMapsRouteMatrixData).not.toHaveBeenCalled();

      // second call with same pair should hit snapshot cache (no new matrix fetch)
      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: active, error: null }) }) }) }) })
        .mockReturnValueOnce(mockCandidateQuery(candidates))
        .mockReturnValueOnce({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) });

      const second = await getOffersForRider('valid_token');
      expect(second.success).toBe(true);
      expect(second.data).toHaveLength(1);
      expect(distanceMocks.getGoogleMapsRouteMatrixData).not.toHaveBeenCalled();
    });

    it('excludes candidates that are booked for Rapido', async () => {
      const candidates = [
        { id: '11110000-1111-1111-1111-111111111111', order_status: 'preparing', rider_id: null, rapido_booked_at: '2026-09-21T18:00:00Z', lat: 24.79, lng: 85.01, distance_km: 2, prep_deadline: null, created_at: new Date().toISOString() },
        { id: '22220000-2222-2222-2222-222222222222', order_status: 'preparing', rider_id: null, rapido_booked_at: null, lat: 24.79, lng: 85.02, distance_km: 2, prep_deadline: null, created_at: new Date().toISOString() },
      ];
      mocks.mockFrom
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { is_online: true }, error: null }) }) }) })
        .mockReturnValueOnce({ select: () => ({ eq: () => ({ not: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) })
        .mockReturnValueOnce(mockCandidateQuery(candidates))
        .mockReturnValueOnce({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) });

      const result = await getOffersForRider('valid_token');

      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(1);
      expect(result.data![0].id).toBe('22220000-2222-2222-2222-222222222222');
    });
  });

  // ─── rejectOffer ───────────────────────────────────────────────
  describe('rejectOffer', () => {
    it('should upsert rejection and delete old rows on valid input', async () => {
      mocks.mockFrom
        .mockReturnValueOnce({ upsert: () => Promise.resolve({ error: null }) })
        .mockReturnValueOnce({ delete: () => ({ lt: () => Promise.resolve({ error: null }) }) });

      const result = await rejectOffer('valid_token', VALID_ORDER_ID);

      expect(result.success).toBe(true);
      expect(mocks.mockFrom).toHaveBeenCalledWith('rider_offer_rejections');
    });

    it('should return { success: false } on invalid token', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({ success: false, error: 'Invalid session' });

      const result = await rejectOffer('bad_token', VALID_ORDER_ID);

      expect(result.success).toBe(false);
    });

    it('should return { success: false } on invalid orderId UUID', async () => {
      const result = await rejectOffer('valid_token', 'not-a-uuid');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid order ID');
      expect(mocks.mockFrom).not.toHaveBeenCalledWith('rider_offer_rejections');
    });

    it('should return error when upsert fails', async () => {
      mocks.mockFrom.mockReturnValueOnce({ upsert: () => Promise.resolve({ error: { message: 'upsert failed' } }) });

      const result = await rejectOffer('valid_token', VALID_ORDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('upsert failed');
    });

    it('should still succeed when delete old rows fails (best-effort)', async () => {
      mocks.mockFrom
        .mockReturnValueOnce({ upsert: () => Promise.resolve({ error: null }) })
        .mockReturnValueOnce({ delete: () => ({ lt: () => Promise.reject(new Error('delete failed')) }) });

      const result = await rejectOffer('valid_token', VALID_ORDER_ID);

      expect(result.success).toBe(true);
    });
  });

  // ─── getRider24HHistory ───────────────────────────────────────────
  describe('getRider24HHistory', () => {
    it('should reject when rider session is invalid', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

      const result = await getRider24HHistory('valid_token', VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized');
    });

    it('should reject when rider session ID does not match riderId param', async () => {
      mocks.mockVerifyRiderToken.mockResolvedValueOnce({
        success: true,
        session: { id: 'different-rider-id', name: 'Other', phone: '1111111111' },
      });

      const result = await getRider24HHistory('valid_token', VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized: rider session does not match');
    });

    it('should reject invalid UUID', async () => {
      const result = await getRider24HHistory('valid_token', 'bad-id');
      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid rider ID');
    });

    it('should fetch delivered orders from last 24 hours', async () => {
      mockRiderExists();
      const mockOrders = [
        { id: 'order-1', friendly_id: 'F1', customer_name: 'John', delivery_address: 'Addr 1', distance_km: 1.5, rider_earning: 41, delivered_at: new Date().toISOString() }
      ];
      mocks.mockLimit.mockResolvedValueOnce({ data: mockOrders, error: null });

      const result = await getRider24HHistory('valid_token', VALID_RIDER_ID);

      expect(result.success).toBe(true);
      expect(result.data).toEqual(mockOrders);
    });

    it('should return error on query failure', async () => {
      mockRiderExists();
      mocks.mockLimit.mockResolvedValueOnce({ data: null, error: { message: 'Database error' } });

      const result = await getRider24HHistory('valid_token', VALID_RIDER_ID);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Database error');
    });
  });
});
