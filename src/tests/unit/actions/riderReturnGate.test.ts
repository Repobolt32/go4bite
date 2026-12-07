import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth', () => ({
  verifyAdminSession: vi.fn(async () => ({ success: true })),
  verifyRiderToken: vi.fn(async () => ({
    success: true,
    session: { id: '22222222-2222-4222-8222-222222222222', phone: '9999999999', name: 'Rider' },
  })),
  verifyRiderSession: vi.fn(async () => ({ success: true })),
  signRiderSession: vi.fn(async () => 'token'),
}));
vi.mock('@/lib/validation', () => ({
  isValidUUID: (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
  isValidLatLng: () => true,
  getRestoCoordinates: () => ({ lat: 24.79, lng: 79.35 }),
}));
vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: { from: vi.fn() },
}));
vi.mock('@/lib/distanceRoutes', () => ({
  getGoogleMapsRouteData: vi.fn(async () => null),
  getGoogleMapsTripRouteData: vi.fn(async () => null),
}));

import { acceptOrder, getOffersForRider, getRiderPendingReturns } from '@/app/actions/riderActions.server';
import { RETURN_FORCE_CLOSE_MINUTES } from '@/lib/cancellation';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

const RIDER_ID = '22222222-2222-4222-8222-222222222222';
const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const nowIso = new Date().toISOString();
const SLA_MS = RETURN_FORCE_CLOSE_MINUTES * 60 * 1000;

interface QueryFinal { data?: unknown; count?: number; error?: unknown }

/** Chainable query whose every link returns itself and whose tail is awaitable. */
function chain(final: QueryFinal, onUpdate?: () => void) {
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'is', 'in', 'not', 'order', 'limit']) q[m] = vi.fn(() => q);
  q.update = vi.fn(() => {
    onUpdate?.();
    return q;
  });
  q.single = vi.fn(async () => final);
  (q as { then: (r: (f: QueryFinal) => void) => void }).then = (resolve) => resolve(final);
  return q;
}

type ReturnRow = { id: string; order_id: string; created_at: string | null };

function programDb(opts: {
  pendingReturns: ReturnRow[];
  outstandingPenaltyDebt?: number;
  ordersSeq?: QueryFinal[];
}) {
  const ordersSeq = [...(opts.ordersSeq ?? [])];
  let orderUpdates = 0;

  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    if (table === 'riders') {
      // The lock gate reads debt + `order_returns(id, status, created_at)` embed.
      return chain({
        data: {
          id: RIDER_ID,
          phone: '9999999999',
          is_online: true,
          is_active: true,
          outstanding_penalty_debt: opts.outstandingPenaltyDebt ?? 0,
          order_returns: opts.pendingReturns.map((r) => ({
            id: r.id,
            status: 'pending',
            created_at: r.created_at,
          })),
        },
        error: null,
      });
    }
    if (table === 'orders') {
      const next = ordersSeq.shift();
      if (!next) throw new Error('unexpected extra orders query');
      return chain(next, () => {
        orderUpdates += 1;
      });
    }
    if (table === 'order_returns') {
      return chain({ data: opts.pendingReturns, count: opts.pendingReturns.length, error: null });
    }
    if (table === 'rider_offer_rejections') {
      return chain({ data: [], error: null });
    }
    throw new Error(`unexpected table: ${table}`);
  });

  return {
    getOrderUpdates: () => orderUpdates,
  };
}

const baseOrderSeq = (nowMs: number = Date.now()): QueryFinal[] => {
  const created = new Date(nowMs).toISOString();
  const prep = new Date(nowMs + 30 * 60 * 1000).toISOString();
  return [
    { data: { rider_id: null, rapido_booked_at: null }, error: null },
    {
      data: {
        distance_km: 3, duration_seconds: 600, lat: 24.81, lng: 79.36,
        prep_deadline: prep, created_at: created, rider_earning: 100,
      },
      error: null,
    },
  ];
};

const allowAcceptOrdersSeq = (nowMs: number = Date.now()): QueryFinal[] => [
  ...baseOrderSeq(nowMs),
  { data: [], error: null },
  { data: [{ id: ORDER_ID }], error: null },
];

const availableOffersSeq = (nowMs: number = Date.now()): QueryFinal[] => {
  const created = new Date(nowMs).toISOString();
  const prep = new Date(nowMs + 30 * 60 * 1000).toISOString();
  return [
    { data: [], error: null },
    {
      data: [
        {
          id: ORDER_ID,
          lat: 24.81,
          lng: 79.36,
          distance_km: 3,
          duration_seconds: 600,
          prep_deadline: prep,
          order_status: 'preparing',
          created_at: created,
          rapido_booked_at: null,
        },
      ],
      error: null,
    },
  ];
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('rider profile lock (Ticket 11)', () => {
  it('refuses acceptOrder when outstanding_penalty_debt > 0 and does not update orders', async () => {
    const tracker = programDb({
      pendingReturns: [],
      outstandingPenaltyDebt: 140,
      ordersSeq: baseOrderSeq(),
    });

    const res = await acceptOrder('session-token', ORDER_ID, RIDER_ID);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/settle/i);
    expect(res.error).toMatch(/return/i);
    expect(tracker.getOrderUpdates()).toBe(0);
  });

  it('refuses acceptOrder when a pending return is strictly past RETURN_FORCE_CLOSE_MINUTES', async () => {
    vi.useFakeTimers();
    const baseNow = new Date('2026-12-07T10:00:00.000Z').getTime();
    vi.setSystemTime(baseNow);
    const overdueCreatedAt = new Date(baseNow - SLA_MS - 1).toISOString();

    const tracker = programDb({
      pendingReturns: [{ id: 'ret1', order_id: ORDER_ID, created_at: overdueCreatedAt }],
      outstandingPenaltyDebt: 0,
      ordersSeq: baseOrderSeq(baseNow),
    });

    const res = await acceptOrder('session-token', ORDER_ID, RIDER_ID);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/settle/i);
    expect(res.error).toMatch(/return/i);
    expect(tracker.getOrderUpdates()).toBe(0);
  });

  it('allows acceptOrder when debt is 0 and pending return is exactly at the SLA boundary', async () => {
    vi.useFakeTimers();
    const baseNow = new Date('2026-12-07T10:00:00.000Z').getTime();
    vi.setSystemTime(baseNow);
    const boundaryCreatedAt = new Date(baseNow - SLA_MS).toISOString();

    const tracker = programDb({
      pendingReturns: [{ id: 'ret1', order_id: ORDER_ID, created_at: boundaryCreatedAt }],
      outstandingPenaltyDebt: 0,
      ordersSeq: allowAcceptOrdersSeq(baseNow),
    });

    const res = await acceptOrder('session-token', ORDER_ID, RIDER_ID);
    expect(res.success).toBe(true);
    expect(tracker.getOrderUpdates()).toBe(1);
  });

  it('allows acceptOrder when debt is 0 and no overdue return exists', async () => {
    const tracker = programDb({
      pendingReturns: [],
      outstandingPenaltyDebt: 0,
      ordersSeq: allowAcceptOrdersSeq(),
    });

    const res = await acceptOrder('session-token', ORDER_ID, RIDER_ID);
    expect(res.success).toBe(true);
    expect(tracker.getOrderUpdates()).toBe(1);
  });

  it('getOffersForRider returns [] when debt > 0 or return is overdue', async () => {
    programDb({ pendingReturns: [], outstandingPenaltyDebt: 50 });
    const debtRes = await getOffersForRider('session-token');
    expect(debtRes.success).toBe(true);
    expect(debtRes.data).toEqual([]);

    vi.useFakeTimers();
    const baseNow = new Date('2026-12-07T10:00:00.000Z').getTime();
    vi.setSystemTime(baseNow);
    programDb({
      pendingReturns: [
        { id: 'ret1', order_id: ORDER_ID, created_at: new Date(baseNow - SLA_MS - 1).toISOString() },
      ],
      outstandingPenaltyDebt: 0,
    });
    const overdueRes = await getOffersForRider('session-token');
    expect(overdueRes.success).toBe(true);
    expect(overdueRes.data).toEqual([]);
  });

  it('getOffersForRider returns offers when debt is 0 and pending return is within SLA', async () => {
    vi.useFakeTimers();
    const baseNow = new Date('2026-12-07T10:00:00.000Z').getTime();
    vi.setSystemTime(baseNow);

    programDb({
      pendingReturns: [
        { id: 'ret1', order_id: ORDER_ID, created_at: new Date(baseNow - SLA_MS).toISOString() },
      ],
      outstandingPenaltyDebt: 0,
      ordersSeq: availableOffersSeq(baseNow),
    });

    const res = await getOffersForRider('session-token');
    expect(res.success).toBe(true);
    expect(res.data).toHaveLength(1);
  });

  it('getRiderPendingReturns maps rows for the rider', async () => {
    programDb({ pendingReturns: [{ id: 'ret1', order_id: ORDER_ID, created_at: nowIso }] });

    const rows = await getRiderPendingReturns('session-token');
    expect(rows).toEqual([{ returnId: 'ret1', orderId: ORDER_ID, createdAt: nowIso }]);
  });

  it('getRiderPendingReturns is empty for an invalid session', async () => {
    programDb({ pendingReturns: [] });
    const { verifyRiderToken } = await import('@/lib/auth');
    vi.mocked(verifyRiderToken).mockResolvedValueOnce({ success: false });

    const rows = await getRiderPendingReturns('bad-token');
    expect(rows).toEqual([]);
  });
});
