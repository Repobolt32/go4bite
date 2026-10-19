import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => {
  const single = vi.fn();
  const eq = vi.fn(() => ({ single }));
  const select = vi.fn(() => ({ eq, single }));
  const upsert = vi.fn().mockResolvedValue({ error: null });
  const from = vi.fn(() => ({ select, upsert }));
  return { from, select, eq, single, upsert };
});
const auth = vi.hoisted(() => ({ verifyCustomerSession: vi.fn() }));

vi.mock('@/lib/supabaseAdmin', () => ({ supabaseAdmin: { from: mocks.from } }));
vi.mock('@/lib/auth', () => ({
  verifyCustomerSession: auth.verifyCustomerSession,
  verifyAdminSession: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: vi.fn().mockResolvedValue({ get: () => null }) }));
vi.mock('@/lib/rateLimit', () => ({ rateLimit: vi.fn(() => ({ allowed: true })) }));

import { submitDishRatings } from '@/app/actions/ratingActions';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.upsert.mockResolvedValue({ error: null });
  auth.verifyCustomerSession.mockResolvedValue({ success: true, session: { phone: '99999', orderIds: [ORDER_ID] } });
  mocks.single.mockResolvedValue({ data: { id: ORDER_ID, order_status: 'delivered', customer_phone: '99999' }, error: null });
});

describe('submitDishRatings', () => {
  it('upserts ratings for a delivered order owned by the session', async () => {
    const res = await submitDishRatings(ORDER_ID, [{ menuItemId: ITEM_ID, rating: 5, comment: 'Great' }]);
    expect(res.success).toBe(true);
    const [rows, opts] = mocks.upsert.mock.calls[0];
    expect(rows[0]).toMatchObject({ order_id: ORDER_ID, menu_item_id: ITEM_ID, rating: 5, comment: 'Great' });
    expect(opts).toEqual({ onConflict: 'order_id,menu_item_id' });
  });

  it('rejects when the order is not delivered', async () => {
    mocks.single.mockResolvedValue({ data: { id: ORDER_ID, order_status: 'out_for_delivery', customer_phone: '99999' }, error: null });
    const res = await submitDishRatings(ORDER_ID, [{ menuItemId: ITEM_ID, rating: 5 }]);
    expect(res.success).toBe(false);
  });

  it('rejects when the session does not own the order', async () => {
    auth.verifyCustomerSession.mockResolvedValue({ success: true, session: { phone: '11111', orderIds: [ORDER_ID] } });
    const res = await submitDishRatings(ORDER_ID, [{ menuItemId: ITEM_ID, rating: 5 }]);
    expect(res.success).toBe(false);
  });

  it('rejects out-of-range stars', async () => {
    const res = await submitDishRatings(ORDER_ID, [{ menuItemId: ITEM_ID, rating: 6 }]);
    expect(res.success).toBe(false);
  });
});
