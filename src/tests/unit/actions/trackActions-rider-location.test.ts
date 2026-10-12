import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFrom = vi.fn();

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import { getRiderLocationForOrder } from '@/app/actions/trackActions';

describe('getRiderLocationForOrder — locationTs (BUG-064)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns locationTs from the newest history row', async () => {
    const singleResults: Record<string, unknown> = {
      orders: { rider_id: 'r1' },
      riders: { current_location: { lat: 24.7, lng: 85.0 } },
    };

    mockFrom.mockImplementation((table: string) => {
      const b: Record<string, unknown> = {};
      if (table === 'rider_locations') {
        b.select = vi.fn().mockReturnValue(b);
        b.eq = vi.fn().mockReturnValue(b);
        b.order = vi.fn().mockReturnValue(b);
        b.limit = vi.fn().mockResolvedValue({
          data: [{ created_at: '2026-10-12T11:00:00Z' }],
          error: null,
        });
      } else {
        b.select = vi.fn().mockReturnValue(b);
        b.eq = vi.fn().mockReturnValue(b);
        b.single = vi.fn().mockResolvedValue({ data: singleResults[table], error: null });
      }
      return b;
    });

    const res = await getRiderLocationForOrder('ce829371-28e3-4095-be54-7cbd25aa3ce7');
    expect(res).toEqual({
      riderId: 'r1',
      location: { lat: 24.7, lng: 85.0 },
      locationTs: '2026-10-12T11:00:00Z',
    });

    const locCalls = mockFrom.mock.calls.filter((c) => c[0] === 'rider_locations').length;
    expect(locCalls).toBe(1);
  });

  it('returns locationTs null when no history rows exist', async () => {
    const singleResults: Record<string, unknown> = {
      orders: { rider_id: 'r2' },
      riders: { current_location: null },
    };

    mockFrom.mockImplementation((table: string) => {
      const b: Record<string, unknown> = {};
      if (table === 'rider_locations') {
        b.select = vi.fn().mockReturnValue(b);
        b.eq = vi.fn().mockReturnValue(b);
        b.order = vi.fn().mockReturnValue(b);
        b.limit = vi.fn().mockResolvedValue({ data: [], error: null });
      } else {
        b.select = vi.fn().mockReturnValue(b);
        b.eq = vi.fn().mockReturnValue(b);
        b.single = vi.fn().mockResolvedValue({ data: singleResults[table], error: null });
      }
      return b;
    });

    const res = await getRiderLocationForOrder('ce829371-28e3-4095-be54-7cbd25aa3ce7');
    expect(res?.locationTs ?? null).toBeNull();
  });

  it('returns null for an invalid uuid', async () => {
    expect(await getRiderLocationForOrder('not-a-uuid')).toBeNull();
  });
});
