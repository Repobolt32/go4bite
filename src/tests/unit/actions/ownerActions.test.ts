import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockEq: vi.fn(),
  mockNot: vi.fn(),
  mockIs: vi.fn(),
  mockGte: vi.fn(),
  mockLt: vi.fn(),
  mockOrder: vi.fn(),
  mockIn: vi.fn(),
  mockUpdate: vi.fn(),
  mockSingle: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  verifyAdminSession: mocks.mockVerifyAdminSession,
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: mocks.mockFrom,
    rpc: mocks.mockRpc,
  },
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

vi.mock('@/lib/validation', () => ({
  getRestoCoordinates: vi.fn().mockReturnValue({ lat: 24.79, lng: 85.01 }),
  isValidUUID: (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
}));

const razorpayMocks = vi.hoisted(() => ({
  payments: {
    fetch: vi.fn(),
    refund: vi.fn(),
  },
}));

vi.mock('@/lib/razorpay', () => ({
  razorpay: razorpayMocks,
}));

const tripMocks = vi.hoisted(() => ({
  getGoogleMapsRouteData: vi.fn(),
  getGoogleMapsTripRouteData: vi.fn(),
}));

vi.mock('@/app/actions/distanceActions', () => ({
  getGoogleMapsRouteData: tripMocks.getGoogleMapsRouteData,
  getGoogleMapsTripRouteData: tripMocks.getGoogleMapsTripRouteData,
}));

import { getWeeklyRiderPayouts, toggleOnlineStatus, updatePrepTime, recoverStuckRefunds, getBatchRecommendations, combineAndDispatch } from '@/app/actions/ownerActions';
import { calculateDeliveryFee, DEAD_MILES_PER_KM } from '@/lib/pricing';

describe('ownerActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mockVerifyAdminSession.mockResolvedValue({ success: true, session: { role: 'admin' } });

    const chain = {
      select: mocks.mockSelect,
      eq: mocks.mockEq,
      not: mocks.mockNot,
      is: mocks.mockIs,
      gte: mocks.mockGte,
      lt: mocks.mockLt,
      order: mocks.mockOrder,
      in: mocks.mockIn,
      update: mocks.mockUpdate,
      single: mocks.mockSingle,
    };

    mocks.mockFrom.mockReturnValue(chain);
    mocks.mockSelect.mockReturnValue(chain);
    mocks.mockEq.mockReturnValue(chain);
    mocks.mockNot.mockReturnValue(chain);
    mocks.mockIs.mockReturnValue(chain);
    mocks.mockGte.mockReturnValue(chain);
    mocks.mockLt.mockReturnValue(chain);
    mocks.mockIn.mockReturnValue(chain);
    mocks.mockUpdate.mockReturnValue(chain);
  });

  describe('getWeeklyRiderPayouts', () => {
    it('should return empty array when no orders exist', async () => {
      mocks.mockOrder.mockResolvedValueOnce({ data: [], error: null });

      const result = await getWeeklyRiderPayouts();
      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
    });

    it('should return empty array when orders is null', async () => {
      mocks.mockOrder.mockResolvedValueOnce({ data: null, error: null });

      const result = await getWeeklyRiderPayouts();
      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
    });

    it('should return rider payouts grouped by rider', async () => {
      const mockOrders = [
        { rider_id: 'rider-1', rider_earning: 500, distance_km: 3.0, delivered_at: '2026-05-31T10:00:00.000Z' },
        { rider_id: 'rider-1', rider_earning: 600, distance_km: 8.0, delivered_at: '2026-05-31T14:00:00.000Z' },
        { rider_id: 'rider-2', rider_earning: 400, distance_km: 2.0, delivered_at: '2026-05-31T12:00:00.000Z' },
      ];
      const mockRiders = [
        { id: 'rider-1', name: 'Rider A', phone: '1111111111' },
        { id: 'rider-2', name: 'Rider B', phone: '2222222222' },
      ];

      mocks.mockOrder.mockResolvedValueOnce({ data: mockOrders, error: null });
      mocks.mockIn.mockResolvedValueOnce({ data: mockRiders, error: null });

      const result = await getWeeklyRiderPayouts();
      const payouts = result.data!;
      expect(payouts.length).toBe(2);
      expect(payouts[0].riderName).toBe('Rider A');
      expect(payouts[0].weekDeliveries).toBe(2);
      expect(payouts[0].weekTotalDue).toBe(1100);
      expect(payouts[1].riderName).toBe('Rider B');
      expect(payouts[1].weekDeliveries).toBe(1);
      expect(payouts[1].weekTotalDue).toBe(400);
    });

    it('should handle orders without distance_km', async () => {
      const mockOrders = [
        { rider_id: 'rider-1', rider_earning: 500, distance_km: null, delivered_at: '2026-05-31T10:00:00.000Z' },
      ];
      const mockRiders = [{ id: 'rider-1', name: 'Rider A', phone: '1111111111' }];

      mocks.mockOrder.mockResolvedValueOnce({ data: mockOrders, error: null });
      mocks.mockIn.mockResolvedValueOnce({ data: mockRiders, error: null });

      const result = await getWeeklyRiderPayouts();
      expect(result.data![0].weekDeliveryFees).toBe(500);
      expect(result.data![0].weekPickupPay).toBe(0);
    });

    it('should handle rider with no name/phone gracefully', async () => {
      const mockOrders = [
        { rider_id: 'rider-unknown', rider_earning: 300, distance_km: 1.5, delivered_at: '2026-05-31T10:00:00.000Z' },
      ];

      mocks.mockOrder.mockResolvedValueOnce({ data: mockOrders, error: null });
      mocks.mockIn.mockResolvedValueOnce({ data: [], error: null });

      const result = await getWeeklyRiderPayouts();
      expect(result.data![0].riderName).toBe('Unknown');
      expect(result.data![0].riderPhone).toBe('');
    });

    it('should calculate nightly bonus across multiple days', async () => {
      const mockOrders = Array.from({ length: 6 }, () => ({
        rider_id: 'rider-1', rider_earning: 50, distance_km: 2.0, delivered_at: '2026-05-31T10:00:00.000Z',
      })).concat(
        Array.from({ length: 4 }, () => ({
          rider_id: 'rider-1', rider_earning: 50, distance_km: 2.0, delivered_at: '2026-05-30T10:00:00.000Z',
        }))
      );
      const mockRiders = [{ id: 'rider-1', name: 'Bonus Rider', phone: '9999999999' }];

      mocks.mockOrder.mockResolvedValueOnce({ data: mockOrders, error: null });
      mocks.mockIn.mockResolvedValueOnce({ data: mockRiders, error: null });

      const result = await getWeeklyRiderPayouts();
      const payout = result.data![0];
      expect(payout.weekBonus).toBe(100);
      expect(payout.weekDeliveries).toBe(10);
      expect(payout.weekTotalDue).toBe(600);
    });

    it('should deduplicate batch orders to avoid double-counting dead miles', async () => {
      const mockOrders = [
        { rider_id: 'rider-1', rider_earning: 53, distance_km: 3.5, delivered_at: '2026-05-31T10:00:00.000Z', batch_id: 'batch-abc' },
        { rider_id: 'rider-1', rider_earning: 41, distance_km: 2.0, delivered_at: '2026-05-31T10:30:00.000Z', batch_id: 'batch-abc' },
      ];
      const mockRiders = [{ id: 'rider-1', name: 'Batch Rider', phone: '7777777777' }];

      mocks.mockOrder.mockResolvedValueOnce({ data: mockOrders, error: null });
      mocks.mockIn.mockResolvedValueOnce({ data: mockRiders, error: null });

      const result = await getWeeklyRiderPayouts();
      const payout = result.data![0];
      // First order: full breakdown (deliveryFee + pickupPay)
      // Second order (same batch): pickupPay=0, deliveryFee=rider_earning
      // Total earnings = 53 + 41 = 94
      expect(payout.weekDeliveries).toBe(2);
      expect(payout.weekTotalDue).toBe(94);
    });

    it('should include settlement status for already-settled riders', async () => {
      // Use mockImplementation to handle multiple tables properly
      const mockOrders = [
        { rider_id: 'rider-1', rider_earning: 300, distance_km: 2.0, delivered_at: '2026-06-16T10:00:00.000Z' },
        { rider_id: 'rider-2', rider_earning: 400, distance_km: 2.0, delivered_at: '2026-06-16T12:00:00.000Z' },
      ];
      const mockRiders = [
        { id: 'rider-1', name: 'Settled Rider', phone: '1111111111' },
        { id: 'rider-2', name: 'Unsettled Rider', phone: '2222222222' },
      ];
      const mockSettlements = [
        { rider_id: 'rider-1', week_start: '2026-06-15', total_amount: 300 },
      ];

      const ordersChain = {
        select: () => ordersChain,
        is: () => ordersChain,
        eq: () => ordersChain,
        not: () => ordersChain,
        gte: () => ordersChain,
        order: () => Promise.resolve({ data: mockOrders, error: null }),
      };

      const settlementChain = {
        select: () => settlementChain,
        in: () => settlementChain,
        eq: () => Promise.resolve({ data: mockSettlements, error: null }),
      };

      const ridersChain = {
        select: () => ridersChain,
        in: () => Promise.resolve({ data: mockRiders, error: null }),
      };

      mocks.mockFrom.mockImplementation((table: string) => {
        if (table === 'orders') return ordersChain;
        if (table === 'rider_settlements') return settlementChain;
        if (table === 'riders') return ridersChain;
        return {};
      });

      const result = await getWeeklyRiderPayouts();
      expect(result.success).toBe(true);
      const payouts = result.data!;
      expect(payouts.length).toBe(2);

      const settled = payouts.find(p => p.riderId === 'rider-1')!;
      expect(settled.isSettled).toBe(true);
      expect(settled.weekTotalDue).toBeGreaterThan(0);

      const unsettled = payouts.find(p => p.riderId === 'rider-2')!;
      expect(unsettled.isSettled).toBe(false);
    });
  });

  describe('toggleOnlineStatus', () => {
    it('should update online status to true', async () => {
      mocks.mockSingle.mockResolvedValueOnce({ data: { online_status: true }, error: null });

      const result = await toggleOnlineStatus(true);
      expect(result.success).toBe(true);
      expect(mocks.mockFrom).toHaveBeenCalledWith('restaurant_settings');
      expect(mocks.mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ online_status: true })
      );
    });

    it('should update online status to false', async () => {
      mocks.mockSingle.mockResolvedValueOnce({ data: { online_status: false }, error: null });

      const result = await toggleOnlineStatus(false);
      expect(result.success).toBe(true);
      expect(mocks.mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ online_status: false })
      );
    });

    it('should return error on DB failure', async () => {
      mocks.mockSingle.mockResolvedValueOnce({ data: null, error: { message: 'DB error' } });

      const result = await toggleOnlineStatus(true);
      expect(result.success).toBe(false);
      expect(result.error).toBe('DB error');
    });
  });

  describe('updatePrepTime', () => {
    it('should update prep time with valid value', async () => {
      mocks.mockEq.mockResolvedValueOnce({ error: null });

      const result = await updatePrepTime(25);
      expect(result.success).toBe(true);
      expect(mocks.mockUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ prep_time_minutes: 25 })
      );
    });

    it('should reject without admin session', async () => {
      mocks.mockVerifyAdminSession.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

      const result = await updatePrepTime(25);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized');
    });

    it('should reject negative prep time', async () => {
      const result = await updatePrepTime(-5);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Prep time must be between 5 and 120 minutes.');
    });

    it('should reject prep time of zero', async () => {
      const result = await updatePrepTime(0);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Prep time must be between 5 and 120 minutes.');
    });

    it('should reject prep time exceeding 120 minutes', async () => {
      const result = await updatePrepTime(999);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Prep time must be between 5 and 120 minutes.');
    });

    it('should accept boundary values (5 and 120)', async () => {
      mocks.mockEq.mockResolvedValueOnce({ error: null });
      const result5 = await updatePrepTime(5);
      expect(result5.success).toBe(true);

      mocks.mockEq.mockResolvedValueOnce({ error: null });
      const result120 = await updatePrepTime(120);
      expect(result120.success).toBe(true);
    });

    it('should return error on DB failure', async () => {
      mocks.mockEq.mockResolvedValueOnce({ error: { message: 'Update failed' } });

      const result = await updatePrepTime(25);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Update failed');
    });
  });

  describe('recoverStuckRefunds', () => {
    it('should reject without admin session', async () => {
      mocks.mockVerifyAdminSession.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

      const result = await recoverStuckRefunds();
      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized');
    });

    it('should return zero recovered when no stuck refunds exist', async () => {
      mocks.mockFrom.mockReturnValueOnce({
        select: mocks.mockSelect.mockReturnValueOnce({
          eq: () => Promise.resolve({ data: [], error: null }),
        }),
      });

      const result = await recoverStuckRefunds();
      expect(result.success).toBe(true);
      expect(result.recovered).toBe(0);
    });

    it('should recover stuck refund when Razorpay confirms refund exists', async () => {
      const stuckOrder = { id: 'order-1', razorpay_payment_id: 'pay_abc123', total_amount: 500 };

      mocks.mockFrom
        .mockReturnValueOnce({ // query stuck orders
          select: mocks.mockSelect.mockReturnValueOnce({
            eq: () => Promise.resolve({ data: [stuckOrder], error: null }),
          }),
        })
        .mockReturnValueOnce({ // update to refunded
          update: mocks.mockUpdate.mockReturnValueOnce({
            eq: () => Promise.resolve({ error: null }),
          }),
        });

      razorpayMocks.payments.fetch.mockResolvedValueOnce({
        id: 'pay_abc123',
        amount: 50000,
        amount_refunded: 50000,
      });

      const result = await recoverStuckRefunds();
      expect(result.success).toBe(true);
      expect(result.recovered).toBe(1);
      expect(razorpayMocks.payments.fetch).toHaveBeenCalledWith('pay_abc123');
    });

    it('should revert to paid when Razorpay has no refund', async () => {
      const stuckOrder = { id: 'order-2', razorpay_payment_id: 'pay_xyz789', total_amount: 300 };

      mocks.mockFrom
        .mockReturnValueOnce({
          select: mocks.mockSelect.mockReturnValueOnce({
            eq: () => Promise.resolve({ data: [stuckOrder], error: null }),
          }),
        })
        .mockReturnValueOnce({ // revert to paid
          update: mocks.mockUpdate.mockReturnValueOnce({
            eq: () => Promise.resolve({ error: null }),
          }),
        });

      razorpayMocks.payments.fetch.mockResolvedValueOnce({
        id: 'pay_xyz789',
        amount: 30000,
        amount_refunded: 0,
      });

      const result = await recoverStuckRefunds();
      expect(result.success).toBe(true);
      expect(result.recovered).toBe(0);
      expect(result.reverted).toBe(1);
    });

    it('should sweep stale requires_refund orders: auto-refund via Razorpay and mark refunded', async () => {
      const staleOrder = {
        id: 'order-rr1',
        razorpay_payment_id: 'pay_rr1',
        total_amount: 500,
      };

      // 1st from(): sweep refund_processing (empty)
      // 2nd from(): sweep requires_refund (one stale order)
      // 3rd from(): atomic claim requires_refund -> refund_processing (won)
      // 4th from(): mark refunded after Razorpay refund
      mocks.mockFrom
        .mockReturnValueOnce({
          select: mocks.mockSelect.mockReturnValueOnce({
            eq: () => Promise.resolve({ data: [], error: null }),
          }),
        })
        .mockReturnValueOnce({
          select: mocks.mockSelect.mockReturnValueOnce({
            eq: () => ({ lt: () => Promise.resolve({ data: [staleOrder], error: null }) }),
          }),
        })
        .mockReturnValueOnce({
          update: mocks.mockUpdate.mockReturnValueOnce({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  single: () => Promise.resolve({ data: { id: 'order-rr1' }, error: null }),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          update: mocks.mockUpdate.mockReturnValueOnce({
            eq: () => Promise.resolve({ error: null }),
          }),
        });

      razorpayMocks.payments.fetch.mockResolvedValueOnce({
        id: 'pay_rr1',
        amount: 50000,
        amount_refunded: 0,
      });
      razorpayMocks.payments.refund.mockResolvedValueOnce({
        id: 'rfnd_rr1',
        amount: 50000,
      });

      const result = await recoverStuckRefunds();
      expect(result.success).toBe(true);
      expect(result.autoRefunded).toBe(1);
      expect(razorpayMocks.payments.refund).toHaveBeenCalledWith('pay_rr1', { amount: 50000, speed: 'normal' });
      expect(mocks.mockUpdate).toHaveBeenCalledWith({ payment_status: 'refunded' });
    });

    it('should skip fresh requires_refund orders (within the grace window)', async () => {
      // 1st from(): sweep refund_processing (empty)
      // 2nd from(): sweep requires_refund (fresh order — filtered out by the query)
      mocks.mockFrom
        .mockReturnValueOnce({
          select: mocks.mockSelect.mockReturnValueOnce({
            eq: () => Promise.resolve({ data: [], error: null }),
          }),
        })
        .mockReturnValueOnce({
          select: mocks.mockSelect.mockReturnValueOnce({
            eq: () => ({ lt: () => Promise.resolve({ data: [], error: null }) }),
          }),
        });

      const result = await recoverStuckRefunds();
      expect(result.success).toBe(true);
      expect(result.autoRefunded).toBe(0);
      expect(razorpayMocks.payments.refund).not.toHaveBeenCalled();
    });

    it('should flag requires_refund for manual follow-up when the auto sweep refund fails', async () => {
      const staleOrder = {
        id: 'order-rr2',
        razorpay_payment_id: 'pay_rr2',
        total_amount: 250,
      };

      // 1st from(): sweep refund_processing (empty)
      // 2nd from(): sweep requires_refund (one stale order)
      // 3rd from(): atomic claim requires_refund -> refund_processing (won)
      // 4th from(): keep requires_refund (refund call failed)
      mocks.mockFrom
        .mockReturnValueOnce({
          select: mocks.mockSelect.mockReturnValueOnce({
            eq: () => Promise.resolve({ data: [], error: null }),
          }),
        })
        .mockReturnValueOnce({
          select: mocks.mockSelect.mockReturnValueOnce({
            eq: () => ({ lt: () => Promise.resolve({ data: [staleOrder], error: null }) }),
          }),
        })
        .mockReturnValueOnce({
          update: mocks.mockUpdate.mockReturnValueOnce({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  single: () => Promise.resolve({ data: { id: 'order-rr2' }, error: null }),
                }),
              }),
            }),
          }),
        })
        .mockReturnValueOnce({
          update: mocks.mockUpdate.mockReturnValueOnce({
            eq: () => Promise.resolve({ error: null }),
          }),
        });

      razorpayMocks.payments.fetch.mockResolvedValueOnce({
        id: 'pay_rr2',
        amount: 25000,
        amount_refunded: 0,
      });
      razorpayMocks.payments.refund.mockRejectedValueOnce(new Error('Razorpay down'));

      const result = await recoverStuckRefunds();
      expect(result.success).toBe(true);
      expect(result.autoRefunded).toBe(0);
      expect(mocks.mockUpdate).toHaveBeenCalledWith({ payment_status: 'requires_refund' });
    });
  });

  describe('getBatchRecommendations', () => {
    const ORDER_A_ID = '11111111-2222-3333-4444-555555555555';
    const ORDER_B_ID = '22222222-3333-4444-5555-666666666666';
    const RIDER_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

    const orderBRow = {
      id: ORDER_B_ID,
      order_status: 'ready',
      rider_id: null,
      batch_id: null,
      lat: 24.806,
      lng: 85.026,
      distance_km: 2.2,
      rider_accepted_at: null,
      food_ready_at: null,
    };
    const anchorRow = {
      id: ORDER_A_ID,
      order_status: 'ready',
      rider_id: RIDER_ID,
      batch_id: null,
      lat: 24.80,
      lng: 85.02,
      distance_km: 1.5,
      rider_accepted_at: '2026-05-31T10:00:00.000Z',
      food_ready_at: null,
    };
    const riderRow = {
      id: RIDER_ID,
      name: 'Rider X',
      current_location: { lat: 24.791, lng: 85.011 },
      is_online: true,
      is_active: true,
    };

    // candidates: select → eq → is → is → is(promise)
    const candidatesChain = (data: unknown) => ({
      select: () => ({
        eq: () => ({
          is: () => ({
            is: () => ({
              is: () => Promise.resolve({ data, error: null }),
            }),
          }),
        }),
      }),
    });
    // anchors: select → in → not → is → is(promise)
    const anchorsChain = (data: unknown) => ({
      select: () => ({
        in: () => ({
          not: () => ({
            is: () => ({
              is: () => Promise.resolve({ data, error: null }),
            }),
          }),
        }),
      }),
    });
    // riders: select → in(promise)
    const ridersChain = (data: unknown) => ({
      select: () => ({
        in: () => Promise.resolve({ data, error: null }),
      }),
    });

    it('should reject without admin session', async () => {
      mocks.mockVerifyAdminSession.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

      const result = await getBatchRecommendations();
      expect(result.success).toBe(false);
      expect(result.error).toBe('Unauthorized');
    });

    it('should return empty array when no B-candidates exist', async () => {
      mocks.mockFrom.mockReturnValueOnce(candidatesChain([]));

      const result = await getBatchRecommendations();
      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
    });

    it('should return a recommendation wiring engine output for a batchable pair', async () => {
      mocks.mockFrom
        .mockReturnValueOnce(candidatesChain([orderBRow]))
        .mockReturnValueOnce(anchorsChain([anchorRow]))
        .mockReturnValueOnce(ridersChain([riderRow]));

      const result = await getBatchRecommendations();
      expect(result.success).toBe(true);
      expect(result.data).toHaveLength(1);
      const rec = result.data![0];
      expect(rec.orderBId).toBe(ORDER_B_ID);
      expect(rec.orderAId).toBe(ORDER_A_ID);
      expect(rec.riderId).toBe(RIDER_ID);
      expect(rec.riderName).toBe('Rider X');
      expect(typeof rec.angularDiffDeg).toBe('number');
      expect(typeof rec.tripKm).toBe('number');
      expect(typeof rec.ownerSaving).toBe('number');
      expect(rec.ownerSaving).toBeGreaterThanOrEqual(0);
    });

    it('should return empty when the anchor rider is offline', async () => {
      mocks.mockFrom
        .mockReturnValueOnce(candidatesChain([orderBRow]))
        .mockReturnValueOnce(anchorsChain([anchorRow]))
        .mockReturnValueOnce(ridersChain([{ ...riderRow, is_online: false }]));

      const result = await getBatchRecommendations();
      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
    });

    // BUG-017: chip priced from the SAME source as the combine (Google route +
    // unclamped priceTrip), never clamped haversine estimateOwnerSaving.
    it('should price the chip from the real Google route (BUG-017, unclamped priceTrip)', async () => {
      mocks.mockFrom
        .mockReturnValueOnce(candidatesChain([orderBRow]))
        .mockReturnValueOnce(anchorsChain([anchorRow]))
        .mockReturnValueOnce(ridersChain([riderRow]));
      // Route says the real trip is much longer than haversine suggests — the
      // clamped chip used to hide this as ₹0; unclamped priceTrip goes negative.
      tripMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce({
        distanceKm: 99,
        durationSeconds: 6000,
        legs: [],
      });

      const result = await getBatchRecommendations();
      expect(result.success).toBe(true);
      expect(tripMocks.getGoogleMapsTripRouteData).toHaveBeenCalled();
      // Loss must be suppressed, never rendered as "₹0 saving" (BUG-001).
      expect(result.data).toEqual([]);
    });

    it('BUG-001: suppresses chips failing the detour guard (trip > 1.4x longest solo leg)', async () => {
      mocks.mockFrom
        .mockReturnValueOnce(candidatesChain([orderBRow]))
        .mockReturnValueOnce(anchorsChain([anchorRow]))
        .mockReturnValueOnce(ridersChain([riderRow]));
      // Longest solo leg = 2.2 km; 1.4 × 2.2 = 3.08. A 5 km trip fails the guard
      // even if the (unclamped) saving were still positive.
      tripMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce({
        distanceKm: 5,
        durationSeconds: 900,
        legs: [],
      });

      const result = await getBatchRecommendations();
      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
    });

    it('BUG-017: suppresses chips when route is unavailable and no stored distance basis exists', async () => {
      mocks.mockFrom
        .mockReturnValueOnce(candidatesChain([{ ...orderBRow, distance_km: null }]))
        .mockReturnValueOnce(anchorsChain([anchorRow]))
        .mockReturnValueOnce(ridersChain([riderRow]));
      tripMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce(null);

      const result = await getBatchRecommendations();
      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
    });
  });

  describe('combineAndDispatch', () => {
    const ORDER_A_ID = '11111111-2222-3333-4444-555555555555';
    const ORDER_B_ID = '22222222-3333-4444-5555-666666666666';
    const RIDER_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

    const orderARow = {
      id: ORDER_A_ID,
      order_status: 'ready',
      rider_id: RIDER_ID,
      batch_id: null,
      lat: 24.80,
      lng: 85.02,
      distance_km: 1.5,
      rider_accepted_at: '2026-05-31T10:00:00.000Z',
      food_ready_at: null,
    };
    const orderBRow = {
      id: ORDER_B_ID,
      order_status: 'ready',
      rider_id: null,
      batch_id: null,
      lat: 24.806,
      lng: 85.026,
      distance_km: 2.2,
      rider_accepted_at: null,
      food_ready_at: null,
    };
    const riderRow = {
      id: RIDER_ID,
      name: 'Rider X',
      phone: '9999999999',
      current_location: { lat: 24.791, lng: 85.011 },
      is_online: true,
      is_active: true,
    };
    const tripRoute = {
      distanceKm: 3.2,
      durationSeconds: 600,
      legs: [
        { distanceKm: 1.5, durationSeconds: 300 },
        { distanceKm: 1.7, durationSeconds: 300 },
      ],
    };

    it('should reject invalid order IDs', async () => {
      const result = await combineAndDispatch('not-a-uuid', ORDER_B_ID);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Invalid order ID');
    });

    it('should reject batching an order with itself', async () => {
      const result = await combineAndDispatch(ORDER_A_ID, ORDER_A_ID);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Cannot batch an order with itself');
    });

    it('should reject when Order A is not held by a rider', async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: { ...orderARow, rider_id: null }, error: null })
        .mockResolvedValueOnce({ data: orderBRow, error: null });

      const result = await combineAndDispatch(ORDER_A_ID, ORDER_B_ID);
      expect(result.success).toBe(false);
      expect(result.error).toBe('A not held by rider');
      expect(mocks.mockRpc).not.toHaveBeenCalled();
    });

    it('should reject when the rider is offline', async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: orderARow, error: null })
        .mockResolvedValueOnce({ data: orderBRow, error: null })
        .mockResolvedValueOnce({ data: { ...riderRow, is_online: false }, error: null });

      const result = await combineAndDispatch(ORDER_A_ID, ORDER_B_ID);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Rider is offline or inactive');
      expect(mocks.mockRpc).not.toHaveBeenCalled();
    });

    it('should block combine when the trip route is unavailable', async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: orderARow, error: null })
        .mockResolvedValueOnce({ data: orderBRow, error: null })
        .mockResolvedValueOnce({ data: riderRow, error: null });
      tripMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce(null);

      const result = await combineAndDispatch(ORDER_A_ID, ORDER_B_ID);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Route unavailable');
      expect(mocks.mockRpc).not.toHaveBeenCalled();
    });

    it('BUG-001: blocks combine failing the savings gate (ownerSaving <= 0)', async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: orderARow, error: null })
        .mockResolvedValueOnce({ data: orderBRow, error: null })
        .mockResolvedValueOnce({ data: riderRow, error: null });
      // Real route far longer than the solos → unclamped ownerSaving < 0.
      tripMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce({
        ...tripRoute,
        distanceKm: 99,
      });

      const result = await combineAndDispatch(ORDER_A_ID, ORDER_B_ID);
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/saving/i);
      expect(mocks.mockRpc).not.toHaveBeenCalled();
    });

    it('BUG-001: blocks combine failing the detour guard (trip > 1.4x longest solo leg)', async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: orderARow, error: null })
        .mockResolvedValueOnce({ data: orderBRow, error: null })
        .mockResolvedValueOnce({ data: riderRow, error: null });
      // Longest solo leg = 2.2 km; 1.4 × 2.2 = 3.08 < 3.5 → detour guard fails.
      // 3.5 km (not 5) so the SAVINGS gate still passes (saving = +2 > 0) and
      // the detour error is provably the one that fired.
      tripMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce({
        ...tripRoute,
        distanceKm: 3.5,
      });

      const result = await combineAndDispatch(ORDER_A_ID, ORDER_B_ID);
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/detour/i);
      expect(mocks.mockRpc).not.toHaveBeenCalled();
    });

    it('should join via join_batch with trip pricing split onto the final stop', async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: orderARow, error: null })
        .mockResolvedValueOnce({ data: orderBRow, error: null })
        .mockResolvedValueOnce({ data: riderRow, error: null });
      // 3.0 km: passes the BUG-001 detour guard (≤ 1.4 × 2.2 = 3.08) AND the
      // savings gate (saving = 75 − 71 = 4 > 0). The old 3.2 km fixture
      // violated the 1.4× rule the combine now enforces.
      const successRoute = { ...tripRoute, distanceKm: 3.0 };
      tripMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce(successRoute);
      mocks.mockRpc.mockResolvedValueOnce({ error: null });

      const result = await combineAndDispatch(ORDER_A_ID, ORDER_B_ID);
      expect(result.success).toBe(true);

      const tripDead = Math.ceil(successRoute.distanceKm) * DEAD_MILES_PER_KM;
      expect(tripDead).toBe(6);
      const feeA = calculateDeliveryFee(1.5);
      const feeB = calculateDeliveryFee(2.2);

      expect(mocks.mockRpc).toHaveBeenCalledWith(
        'join_batch',
        expect.objectContaining({
          p_order_a_id: ORDER_A_ID,
          p_order_b_id: ORDER_B_ID,
          p_rider_id: RIDER_ID,
          p_stop_order: [ORDER_A_ID, ORDER_B_ID],
          p_earning_a: feeA,
          p_earning_b: feeB + tripDead,
          p_trip_km: successRoute.distanceKm,
          p_trip_dead_miles: tripDead,
          p_created_by: 'admin',
        })
      );
      expect(result.data).toEqual(
        expect.objectContaining({
          orderAId: ORDER_A_ID,
          orderBId: ORDER_B_ID,
          riderId: RIDER_ID,
          riderName: 'Rider X',
          tripKm: successRoute.distanceKm,
        })
      );
      expect(typeof result.data!.batchId).toBe('string');
    });

    it('should surface join_batch RPC errors', async () => {
      mocks.mockSingle
        .mockResolvedValueOnce({ data: orderARow, error: null })
        .mockResolvedValueOnce({ data: orderBRow, error: null })
        .mockResolvedValueOnce({ data: riderRow, error: null });
      tripMocks.getGoogleMapsTripRouteData.mockResolvedValueOnce({ ...tripRoute, distanceKm: 3.0 });
      mocks.mockRpc.mockResolvedValueOnce({ error: { message: 'batch cap exceeded' } });

      const result = await combineAndDispatch(ORDER_A_ID, ORDER_B_ID);
      expect(result.success).toBe(false);
      expect(result.error).toBe('batch cap exceeded');
    });
  });
});
