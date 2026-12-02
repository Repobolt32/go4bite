import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
  mockDissolveBatchForOrder: vi.fn(),
}));

vi.mock('@/lib/batchDissolution', () => ({
  dissolveBatchForOrder: mocks.mockDissolveBatchForOrder,
}));

const ownerMocks = vi.hoisted(() => ({
  mockInitiateRefund: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock('@/app/actions/ownerActions', () => ({
  initiateRefund: ownerMocks.mockInitiateRefund,
}));

vi.mock('@/lib/pickupCode', () => ({
  closePickupCode: vi.fn().mockResolvedValue(undefined),
  mintPickupCode: vi.fn().mockResolvedValue('123456'),
}));

vi.mock('@/lib/auth', () => ({
  verifyAdminSession: mocks.mockVerifyAdminSession,
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: mocks.mockFrom,
  },
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

import { updateOrderStatus, deleteOrder } from '@/app/actions/adminActions';

const VALID_ORDER = 'a1b2c3d4-e5f6-7890-1234-567890abcdef';
const BATCH_ID = 'c3d4e5f6-a7b8-9012-3456-7890abcdef12';

// The stage-aware cancel path reads restaurant_profile (GST settings) and
// restaurant_settings (cancellation_fee) between the order fetch and the guarded update.
const profileStub = {
  select: () => ({
    eq: () => ({ maybeSingle: () => Promise.resolve({ data: { tax_enabled: false, gst_rate: 0 }, error: null }) }),
  }),
};
const settingsStub = {
  select: () => ({
    eq: () => ({ maybeSingle: () => Promise.resolve({ data: { cancellation_fee: 0 }, error: null }) }),
  }),
};

function fetchOrderChain(order: unknown) {
  return {
    select: () => ({
      eq: () => ({ single: () => Promise.resolve({ data: order, error: null }) }),
    }),
  };
}

function guardedUpdateChain() {
  return {
    update: () => ({
      eq: () => ({
        eq: () => ({
          select: () => ({
            single: () =>
              Promise.resolve({ data: { id: VALID_ORDER, payment_status: 'pending' }, error: null }),
          }),
        }),
      }),
    }),
  };
}

function softDeleteChain() {
  return {
    update: () => ({ eq: () => ({ is: () => Promise.resolve({ error: null }) }) }),
  };
}

describe('HUNT-006 — batched order cancel/delete goes through dissolve_batch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mockVerifyAdminSession.mockResolvedValue({ success: true });
    mocks.mockDissolveBatchForOrder.mockResolvedValue({ success: true });
  });

  function arrangeCancel(order: Record<string, unknown>) {
    let ordersCall = 0;
    mocks.mockFrom.mockImplementation((table: string) => {
      if (table === 'restaurant_profile') return profileStub;
      if (table === 'restaurant_settings') return settingsStub;
      if (table === 'orders') {
        ordersCall++;
        return ordersCall === 1 ? fetchOrderChain(order) : guardedUpdateChain();
      }
      throw new Error(`unexpected table ${table}`);
    });
  }

  it('cancel: delegates the batched order to dissolveBatchForOrder', async () => {
    arrangeCancel({
      order_status: 'ready',
      payment_status: 'pending',
      payment_method: 'cod',
      batch_id: BATCH_ID,
      rider_id: null,
    });

    const result = await updateOrderStatus(VALID_ORDER, 'cancelled');

    expect(result.success).toBe(true);
    expect(mocks.mockDissolveBatchForOrder).toHaveBeenCalledWith(VALID_ORDER, BATCH_ID);
    expect(mocks.mockFrom).not.toHaveBeenCalledWith('batches');
  });

  it('cancel: leaves unbatched orders alone', async () => {
    arrangeCancel({
      order_status: 'ready',
      payment_status: 'pending',
      payment_method: 'cod',
      batch_id: null,
      rider_id: null,
    });

    const result = await updateOrderStatus(VALID_ORDER, 'cancelled');

    expect(result.success).toBe(true);
    expect(mocks.mockDissolveBatchForOrder).not.toHaveBeenCalled();
  });

  it('cancel: reports a failed dissolution without hiding the cancel', async () => {
    arrangeCancel({
      order_status: 'ready',
      payment_status: 'pending',
      payment_method: 'cod',
      batch_id: BATCH_ID,
      rider_id: null,
    });
    mocks.mockDissolveBatchForOrder.mockResolvedValueOnce({
      success: false,
      error: 'Could not release the other stop from this batch.',
    });

    const result = await updateOrderStatus(VALID_ORDER, 'cancelled');

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/batch cleanup failed/i);
    expect(result.error).not.toMatch(/dissolve_batch/);
  });

  it('deleteOrder: delegates the batched soft-deleted order to dissolveBatchForOrder', async () => {
    let ordersCall = 0;
    mocks.mockFrom.mockImplementation((table: string) => {
      if (table === 'orders') {
        ordersCall++;
        return ordersCall === 1
          ? fetchOrderChain({ order_status: 'cancelled', batch_id: BATCH_ID })
          : softDeleteChain();
      }
      throw new Error(`unexpected table ${table}`);
    });

    const result = await deleteOrder(VALID_ORDER);

    expect(result.success).toBe(true);
    expect(mocks.mockDissolveBatchForOrder).toHaveBeenCalledWith(VALID_ORDER, BATCH_ID);
  });

  it('deleteOrder: surfaces a failed dissolution after the soft delete', async () => {
    let ordersCall = 0;
    mocks.mockFrom.mockImplementation((table: string) => {
      if (table === 'orders') {
        ordersCall++;
        return ordersCall === 1
          ? fetchOrderChain({ order_status: 'cancelled', batch_id: BATCH_ID })
          : softDeleteChain();
      }
      throw new Error(`unexpected table ${table}`);
    });
    mocks.mockDissolveBatchForOrder.mockResolvedValueOnce({
      success: false,
      error: 'Could not release the other stop from this batch.',
    });

    const result = await deleteOrder(VALID_ORDER);

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Order deleted, but batch cleanup failed/);
  });

  it('deleteOrder: leaves unbatched orders alone', async () => {
    let ordersCall = 0;
    mocks.mockFrom.mockImplementation((table: string) => {
      if (table === 'orders') {
        ordersCall++;
        return ordersCall === 1
          ? fetchOrderChain({ order_status: 'delivered', batch_id: null })
          : softDeleteChain();
      }
      throw new Error(`unexpected table ${table}`);
    });

    const result = await deleteOrder(VALID_ORDER);

    expect(result.success).toBe(true);
    expect(mocks.mockDissolveBatchForOrder).not.toHaveBeenCalled();
  });
});
