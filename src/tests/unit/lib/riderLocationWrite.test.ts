import { describe, it, expect, beforeEach, vi } from 'vitest';
import { encodePolyline } from '@/lib/polyline';

const hoisted = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: { from: hoisted.from, rpc: hoisted.rpc },
}));

import { recordRiderLocation } from '@/lib/riderLocationWrite';

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

function ordersQuery(result: QueryResult): Record<string, unknown> {
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  (builder as { then: (resolve: (v: QueryResult) => void) => void }).then = (resolve) => resolve(result);
  return builder;
}

const ROUTE = encodePolyline([
  { lat: 24.78, lng: 85.0 },
  { lat: 24.79, lng: 85.01 },
  { lat: 24.8, lng: 85.02 },
]);

describe('recordRiderLocation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.rpc.mockResolvedValue({ error: null });
  });

  it('calls the RPC with no stamps when the rider has no active order', async () => {
    hoisted.from.mockReturnValue(ordersQuery({ data: [], error: null }));

    const result = await recordRiderLocation('rider-1', 24.79, 85.01);

    expect(result).toEqual({ success: true });
    expect(hoisted.rpc).toHaveBeenCalledWith('record_rider_location', {
      p_rider_id: 'rider-1',
      p_lat: 24.79,
      p_lng: 85.01,
      p_order_stamps: [],
    });
  });

  it('computes an eta stamp for an active order with a stored route', async () => {
    hoisted.from.mockReturnValue(
      ordersQuery({
        data: [{ id: 'order-1', route_polyline: ROUTE, duration_seconds: 600, distance_km: 2.2 }],
        error: null,
      }),
    );

    const result = await recordRiderLocation('rider-1', 24.78, 85.0);

    expect(result).toEqual({ success: true });
    expect(hoisted.rpc).toHaveBeenCalledWith('record_rider_location', {
      p_rider_id: 'rider-1',
      p_lat: 24.78,
      p_lng: 85.0,
      p_order_stamps: [{ order_id: 'order-1', eta_minutes: expect.any(Number) }],
    });
  });

  it('skips orders that have no stored route', async () => {
    hoisted.from.mockReturnValue(
      ordersQuery({
        data: [{ id: 'order-1', route_polyline: null, duration_seconds: 600, distance_km: 2.2 }],
        error: null,
      }),
    );

    await recordRiderLocation('rider-1', 24.79, 85.01);

    expect(hoisted.rpc).toHaveBeenCalledWith(
      'record_rider_location',
      expect.objectContaining({ p_order_stamps: [] }),
    );
  });

  it('returns an error when the active-order read fails', async () => {
    hoisted.from.mockReturnValue(ordersQuery({ data: null, error: { message: 'read boom' } }));

    const result = await recordRiderLocation('rider-1', 24.79, 85.01);

    expect(result).toEqual({ success: false, error: 'read boom' });
    expect(hoisted.rpc).not.toHaveBeenCalled();
  });

  it('returns an error when the RPC fails', async () => {
    hoisted.from.mockReturnValue(ordersQuery({ data: [], error: null }));
    hoisted.rpc.mockResolvedValueOnce({ error: { message: 'rpc boom' } });

    const result = await recordRiderLocation('rider-1', 24.79, 85.01);

    expect(result).toEqual({ success: false, error: 'rpc boom' });
  });
});
