import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  verifyAdminSession: mocks.mockVerifyAdminSession,
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: { from: mocks.mockFrom },
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

vi.mock('@/lib/validation', () => ({
  getRestoCoordinates: vi.fn().mockReturnValue({ lat: 24.79, lng: 85.01 }),
  isValidUUID: (id: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
}));

import { getConfirmedOrders, getOrdersForOwner } from '@/app/actions/ownerActions';

type Row = {
  id: string;
  order_status: string;
  payment_method: string;
  paid_at: string | null;
  created_at: string | null;
};

const NOW = new Date('2026-12-06T10:00:00.000Z');

const rows: Row[] = [
  // Paid 40 s ago, created 5 s ago — payment anchor releases it.
  { id: 'online-released', order_status: 'confirmed', payment_method: 'online', paid_at: '2026-12-06T09:59:20.000Z', created_at: '2026-12-06T09:59:55.000Z' },
  // Paid 10 s ago, created long ago — must stay hidden.
  { id: 'online-hidden', order_status: 'confirmed', payment_method: 'online', paid_at: '2026-12-06T09:59:50.000Z', created_at: '2026-12-06T09:50:00.000Z' },
  // COD created 40 s ago, paid_at recent — creation anchor releases it.
  { id: 'cod-released', order_status: 'confirmed', payment_method: 'cod', paid_at: '2026-12-06T09:59:55.000Z', created_at: '2026-12-06T09:59:20.000Z' },
  // COD created 10 s ago — hidden until creation + 30 s.
  { id: 'cod-hidden', order_status: 'confirmed', payment_method: 'cod', paid_at: null, created_at: '2026-12-06T09:59:50.000Z' },
  // Legacy paid row without paid_at — coalesce falls back to creation.
  { id: 'legacy-released', order_status: 'confirmed', payment_method: 'online', paid_at: null, created_at: '2026-12-06T09:50:00.000Z' },
  // Non-confirmed rows are never held back by the release window.
  { id: 'preparing-visible', order_status: 'preparing', payment_method: 'online', paid_at: null, created_at: '2026-12-06T09:59:59.000Z' },
];

function ownerOrdersQuery(result: { data: Row[]; error: null }) {
  const chain = {
    select: vi.fn(() => chain),
    is: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    then: (onFulfilled: (value: typeof result) => unknown) =>
      Promise.resolve(result).then(onFulfilled),
  };
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mocks.mockVerifyAdminSession.mockResolvedValue({ success: true, session: { role: 'admin' } });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('owner order list release window (issue #40)', () => {
  it('getConfirmedOrders hides confirmed orders inside the window and carries paid_at', async () => {
    mocks.mockFrom.mockReturnValue(ownerOrdersQuery({ data: rows, error: null }));

    const result = await getConfirmedOrders();

    expect(result.success).toBe(true);
    expect(result.freeWindowSeconds).toBe(30);
    expect(result.data!.map((o) => o.id)).toEqual([
      'online-released',
      'cod-released',
      'legacy-released',
    ]);
    // The order record returned to the client carries the payment anchor.
    expect(result.data!.find((o) => o.id === 'online-released')!.paid_at).toBe(
      '2026-12-06T09:59:20.000Z',
    );
  });

  it('getOrdersForOwner applies the same rule while keeping non-confirmed rows', async () => {
    mocks.mockFrom.mockReturnValue(ownerOrdersQuery({ data: rows, error: null }));

    const result = await getOrdersForOwner();

    expect(result.success).toBe(true);
    expect(result.data!.map((o) => o.id)).toEqual([
      'online-released',
      'cod-released',
      'legacy-released',
      'preparing-visible',
    ]);
  });

  it('getOrdersForOwner leaves a released confirmed order visible after the boundary', async () => {
    vi.setSystemTime(new Date('2026-12-06T10:00:20.000Z'));
    mocks.mockFrom.mockReturnValue(ownerOrdersQuery({ data: rows, error: null }));

    const result = await getOrdersForOwner();

    expect(result.data!.map((o) => o.id)).toContain('online-hidden');
    expect(result.data!.map((o) => o.id)).toContain('cod-hidden');
  });
});
