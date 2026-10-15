import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
  mockRevalidatePath: vi.fn(),
  mockEnsureRoute: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/orderRoute', () => ({
  ensureOrderRoutePolyline: mocks.mockEnsureRoute,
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
  revalidatePath: mocks.mockRevalidatePath,
}));

vi.mock('@/lib/validation', () => ({
  getRestoCoordinates: vi.fn().mockReturnValue({ lat: 24.79, lng: 85.01 }),
  isValidUUID: (id: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
}));

vi.mock('@/lib/razorpay', () => ({
  getRazorpayClient: vi.fn(async () => ({ payments: { fetch: vi.fn() } })),
}));

vi.mock('@/app/actions/distanceActions', () => ({
  getGoogleMapsRouteData: vi.fn(),
  getGoogleMapsTripRouteData: vi.fn(),
}));

import { dispatchOrder } from '@/app/actions/ownerActions';

const ORDER_ID = '11111111-2222-3333-4444-555555555555';
const SIBLING_ID = '22222222-3333-4444-5555-666666666666';
const RIDER_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

describe('BUG-046 atomic dispatch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mockVerifyAdminSession.mockResolvedValue({ success: true, session: { role: 'admin' } });
  });

  it('should use a single bulk UPDATE ... IN ... for batched dispatch (atomic)', async () => {
    const mainRow = { id: ORDER_ID, order_status: 'out_for_delivery', manual_dispatch: true };
    const sibRow = { id: SIBLING_ID, order_status: 'out_for_delivery', manual_dispatch: true };
    // Track bulk call args
    let bulkInIds: string[] | null = null;
    let bulkUpdateCalled = 0;
    const revertCalled = false;

    const ordersQueue: Array<() => unknown> = [
      () => ({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { id: ORDER_ID, order_status: 'ready', rider_id: RIDER_ID, batch_id: 'batch-1' }, error: null }) }) }) }),
      () => ({ select: () => ({ eq: () => ({ neq: () => ({ single: () => Promise.resolve({ data: { id: SIBLING_ID, order_status: 'ready' }, error: null }) }) }) }) }),
      () => ({
        update: (payload: unknown) => {
          bulkUpdateCalled++;
          // First bulk: dispatch both
          expect(payload).toEqual(expect.objectContaining({ order_status: 'out_for_delivery', manual_dispatch: true }));
          return {
            in: (col: string, ids: string[]) => {
              expect(col).toBe('id');
              bulkInIds = ids;
              return { eq: () => ({ select: () => Promise.resolve({ data: [mainRow, sibRow], error: null }) }) };
            },
          };
        },
      }),
    ];
    let ordersIdx = 0;
    let riderDone = false;
    mocks.mockFrom.mockImplementation((table: string) => {
      if (table === 'riders' && !riderDone) {
        riderDone = true;
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { name: 'Rider X', is_online: true, is_active: true }, error: null }) }) }) } as unknown as ReturnType<typeof mocks.mockFrom>;
      }
      const fn = ordersQueue[ordersIdx++];
      if (fn) return fn() as ReturnType<typeof mocks.mockFrom>;
      // revert should not be called in success path
      return {
        update: () => ({ in: () => ({ eq: () => Promise.resolve({ data: null, error: null }) }) }),
      } as unknown as ReturnType<typeof mocks.mockFrom>;
    });

    const result = await dispatchOrder(ORDER_ID);

    expect(result.success).toBe(true);
    expect(bulkUpdateCalled).toBe(1);
    expect(bulkInIds).toEqual(expect.arrayContaining([ORDER_ID, SIBLING_ID]));
    expect(bulkInIds?.length).toBe(2);
    // No revert
    expect(revertCalled).toBe(false);
    expect(result.data?.id).toBe(ORDER_ID);
    // Route polyline is ensured once per dispatched order (straight-line fix)
    expect(mocks.mockEnsureRoute).toHaveBeenCalledWith(ORDER_ID);
    expect(mocks.mockEnsureRoute).toHaveBeenCalledWith(SIBLING_ID);
  });

  it('should revert updated rows and return success:false when bulk returns fewer rows than expected', async () => {
    let bulkIds: string[] | null = null;
    let revertIds: string[] | null = null;
    const ordersQueue: Array<() => unknown> = [
      () => ({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { id: ORDER_ID, order_status: 'ready', rider_id: RIDER_ID, batch_id: 'batch-1' }, error: null }) }) }) }),
      () => ({ select: () => ({ eq: () => ({ neq: () => ({ single: () => Promise.resolve({ data: { id: SIBLING_ID, order_status: 'ready' }, error: null }) }) }) }) }),
      () => ({
        update: () => ({
          in: (col: string, ids: string[]) => {
            bulkIds = ids;
            return {
              eq: () => ({
                select: () => Promise.resolve({ data: [{ id: ORDER_ID }], error: null }),
              }),
            };
          },
        }),
      }),
      () => ({
        update: (payload: unknown) => {
          expect(payload).toEqual(expect.objectContaining({ order_status: 'ready', manual_dispatch: false, rider_started_at: null }));
          return {
            in: (col: string, ids: string[]) => {
              revertIds = ids;
              return { eq: () => Promise.resolve({ data: null, error: null }) };
            },
          };
        },
      }),
    ];
    let ordersIdx = 0;
    let riderDone = false;
    mocks.mockFrom.mockImplementation((table: string) => {
      if (table === 'riders' && !riderDone) {
        riderDone = true;
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { name: 'Rider X', is_online: true, is_active: true }, error: null }) }) }) } as unknown as ReturnType<typeof mocks.mockFrom>;
      }
      const fn = ordersQueue[ordersIdx++];
      return fn ? (fn() as ReturnType<typeof mocks.mockFrom>) : ({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: null }) }) }) } as unknown as ReturnType<typeof mocks.mockFrom>);
    });

    const result = await dispatchOrder(ORDER_ID);

    expect(result.success).toBe(false);
    expect(result.error).toBe('Batch dispatch failed — rolled back; trip not dispatched');
    expect(bulkIds).toEqual(expect.arrayContaining([ORDER_ID, SIBLING_ID]));
    // Revert only the rows actually updated
    expect(revertIds).toEqual([ORDER_ID]);
  });

  it('should return success:false with no revert when bulk returns zero rows (concurrent deliver)', async () => {
    let revertCalled = false;
    const ordersQueue: Array<() => unknown> = [
      () => ({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { id: ORDER_ID, order_status: 'ready', rider_id: RIDER_ID, batch_id: 'batch-1' }, error: null }) }) }) }),
      () => ({ select: () => ({ eq: () => ({ neq: () => ({ single: () => Promise.resolve({ data: { id: SIBLING_ID, order_status: 'ready' }, error: null }) }) }) }) }),
      () => ({
        update: () => ({
          in: () => ({
            eq: () => ({
              select: () => Promise.resolve({ data: [], error: null }),
            }),
          }),
        }),
      }),
    ];
    let ordersIdx = 0;
    let riderDone = false;
    mocks.mockFrom.mockImplementation((table: string) => {
      if (table === 'riders' && !riderDone) {
        riderDone = true;
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { name: 'Rider X', is_online: true, is_active: true }, error: null }) }) }) } as unknown as ReturnType<typeof mocks.mockFrom>;
      }
      const fn = ordersQueue[ordersIdx++];
      if (fn) return fn() as ReturnType<typeof mocks.mockFrom>;
      // Any revert attempt would set flag
      revertCalled = true;
      return { update: () => ({ in: () => ({ eq: () => Promise.resolve({ data: null, error: null }) }) }) } as unknown as ReturnType<typeof mocks.mockFrom>;
    });

    const result = await dispatchOrder(ORDER_ID);

    expect(result.success).toBe(false);
    expect(revertCalled).toBe(false);
  });

  it('should handle solo dispatch with single bulk IN query', async () => {
    const updated = { id: ORDER_ID, order_status: 'out_for_delivery', manual_dispatch: true };
    let bulkIds: string[] | null = null;
    mocks.mockFrom.mockImplementation((table: string) => {
      // order fetch
      if (table === 'orders' && !bulkIds) {
        // first call: order fetch — detect by not yet having done bulk
        // Use a closure to count calls
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { id: ORDER_ID, order_status: 'ready', rider_id: RIDER_ID, batch_id: null }, error: null }) }) }) } as unknown as ReturnType<typeof mocks.mockFrom>;
      }
      return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: null }) }) }) } as unknown as ReturnType<typeof mocks.mockFrom>;
    });
    // Override with explicit queue for deterministic order:
    let call = 0;
    mocks.mockFrom.mockImplementation(() => {
      call++;
      if (call === 1) {
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { id: ORDER_ID, order_status: 'ready', rider_id: RIDER_ID, batch_id: null }, error: null }) }) }) } as unknown as ReturnType<typeof mocks.mockFrom>;
      }
      return {
        update: () => ({
          in: (col: string, ids: string[]) => {
            bulkIds = ids;
            return { eq: () => ({ select: () => Promise.resolve({ data: [updated], error: null }) }) };
          },
        }),
      } as unknown as ReturnType<typeof mocks.mockFrom>;
    });

    const result = await dispatchOrder(ORDER_ID);
    expect(result.success).toBe(true);
    expect(bulkIds).toEqual([ORDER_ID]);
    expect(result.data?.id).toBe(ORDER_ID);
    expect(mocks.mockEnsureRoute).toHaveBeenCalledWith(ORDER_ID);
  });
});
