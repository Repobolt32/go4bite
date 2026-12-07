import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ from: vi.fn() }));

vi.mock('@/lib/supabaseAdmin', () => ({ supabaseAdmin: { from: db.from } }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { getCancelledOrdersPageData } from '@/app/admin/cancelled-orders/page';

type QueryResult = { data?: unknown; error?: { message: string } | null };

function query(result: QueryResult, onSelect?: (columns: string) => void) {
  const q: Record<string, unknown> = {};
  q.select = vi.fn((columns: string) => {
    onSelect?.(columns);
    return q;
  });
  q.eq = vi.fn(() => q);
  q.is = vi.fn(() => q);
  q.order = vi.fn(() => q);
  q.limit = vi.fn(() => q);
  q.then = (resolve: (value: QueryResult) => void) => resolve(result);
  return q;
}

const RENDERED_ORDER_COLUMNS = [
  'id',
  'friendly_id',
  'order_status',
  'cancelled_by',
  'cancel_reason',
  'customer_help_message',
  'created_at',
  'total_amount',
  'items',
  'customer_name',
  'customer_phone',
  'delivery_address',
  'payment_method',
  'payment_status',
  'refund_status',
  'cancellation_stage',
  'cancellation_refund_amount',
  'refunded_amount',
];

describe('cancelled-orders page data', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('selects only the columns the cancelled-order cards render', async () => {
    const selected: Record<string, string> = {};
    db.from.mockImplementation((table: string) =>
      query({ data: [], error: null }, (columns) => {
        selected[table] = columns;
      })
    );

    await getCancelledOrdersPageData();

    const orderColumns = selected.orders.split(',').map((column) => column.trim());
    expect(orderColumns).not.toContain('*');
    // Large/raw fields the cards never render must not travel over the wire.
    expect(orderColumns).not.toContain('route_polyline');
    expect(orderColumns).not.toContain('delivery_code_encrypted');
    expect(orderColumns).not.toContain('tracking_url');
    expect(orderColumns).not.toContain('latest_lat');
    expect(orderColumns).not.toContain('latest_lng');

    for (const column of RENDERED_ORDER_COLUMNS) {
      expect(orderColumns).toContain(column);
    }

    expect(selected.order_returns).toBe('order_id, status, handed_back_at');
  });

  it('keeps the newest-first 100-row window and the cancelled filter', async () => {
    const calls: string[] = [];
    db.from.mockImplementation((table: string) => {
      const q = query({ data: [], error: null });
      calls.push(table);
      q.eq = vi.fn((column: string, value: unknown) => {
        calls.push(`eq:${column}=${String(value)}`);
        return q;
      });
      q.is = vi.fn((column: string, value: unknown) => {
        calls.push(`is:${column}=${String(value)}`);
        return q;
      });
      q.order = vi.fn((column: string, options: { ascending: boolean }) => {
        calls.push(`order:${column}:${options.ascending ? 'asc' : 'desc'}`);
        return q;
      });
      q.limit = vi.fn((limit: number) => {
        calls.push(`limit:${limit}`);
        return q;
      });
      return q;
    });

    await getCancelledOrdersPageData();

    expect(calls).toContain('eq:order_status=cancelled');
    expect(calls).toContain('is:deleted_at=null');
    expect(calls).toContain('order:created_at:desc');
    expect(calls).toContain('limit:100');
  });
});
