import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockGetResto: vi.fn(),
  mockRoute: vi.fn(),
  mockPayoutConfig: vi.fn(),
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: { from: mocks.mockFrom, rpc: mocks.mockRpc },
}));

vi.mock('@/lib/logger', () => ({
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/restoLocation', () => ({
  getRestoCoordinatesFromDb: mocks.mockGetResto,
}));

vi.mock('@/lib/distanceRoutes', () => ({
  getGoogleMapsRouteData: mocks.mockRoute,
}));

vi.mock('@/lib/tripRouteCache', () => ({
  fetchLegRouteCached: (_key: string, call: () => Promise<unknown>) => call(),
  legRouteKey: () => 'test-key',
}));

vi.mock('@/lib/riderPayoutConfig', () => ({
  getRiderPayoutConfig: mocks.mockPayoutConfig,
}));

import { dissolveBatchForOrder } from '@/lib/batchDissolution';
import { estimateRoadRoute } from '@/lib/batch';

const ORDER_ID = '11111111-2222-3333-4444-555555555555';
const SURVIVOR_ID = '66666666-7777-8888-9999-aaaaaaaaaaaa';
const BATCH_ID = 'batch-1';

function member(overrides: Record<string, unknown>) {
  return {
    id: SURVIVOR_ID,
    order_status: 'ready',
    distance_km: null,
    lat: 24.8,
    lng: 85.02,
    ...overrides,
  };
}

function arrangeMembers(data: unknown[], error: unknown = null) {
  mocks.mockFrom.mockReturnValue({
    select: () => ({ eq: () => Promise.resolve({ data, error }) }),
  });
}

describe('dissolveBatchForOrder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mockGetResto.mockResolvedValue({ lat: 24.79, lng: 85.01 });
    mocks.mockRoute.mockResolvedValue({ distanceKm: 3, durationSeconds: 600, polyline: null });
    mocks.mockPayoutConfig.mockResolvedValue({ upTo2Km: 30, upTo3_5Km: 40, perKmRate: 12 });
    mocks.mockRpc.mockResolvedValue({ error: null });
  });

  it('restores solo pay, duration and ETA on the surviving stop', async () => {
    arrangeMembers([
      member({ id: ORDER_ID, order_status: 'cancelled', distance_km: 2.2 }),
      member({ distance_km: 5, lat: 24.81, lng: 85.03 }),
    ]);

    const result = await dissolveBatchForOrder(ORDER_ID, BATCH_ID);

    expect(result).toEqual({ success: true });
    expect(mocks.mockRpc).toHaveBeenCalledWith('dissolve_batch', {
      p_order_id: ORDER_ID,
      p_survivor_earning: 60,
      p_solo_duration_seconds: 600,
      p_solo_eta_minutes: 10,
    });
  });

  it('falls back to the road estimate when the route is unavailable', async () => {
    mocks.mockRoute.mockResolvedValue(null);
    arrangeMembers([
      member({ id: ORDER_ID, order_status: 'cancelled' }),
      member({ distance_km: 1.5, lat: 24.8, lng: 85.02 }),
    ]);
    const estimate = estimateRoadRoute({ lat: 24.79, lng: 85.01 }, { lat: 24.8, lng: 85.02 });

    const result = await dissolveBatchForOrder(ORDER_ID, BATCH_ID);

    expect(result).toEqual({ success: true });
    expect(mocks.mockRpc).toHaveBeenCalledWith('dissolve_batch', {
      p_order_id: ORDER_ID,
      p_survivor_earning: 30,
      p_solo_duration_seconds: Math.round(estimate.durationSeconds),
      p_solo_eta_minutes: Math.ceil(Math.round(estimate.durationSeconds) / 60),
    });
  });

  it('is a no-op when the batch is already dispatched', async () => {
    arrangeMembers([
      member({ id: ORDER_ID, order_status: 'cancelled' }),
      member({ order_status: 'out_for_delivery', distance_km: 2 }),
    ]);

    const result = await dissolveBatchForOrder(ORDER_ID, BATCH_ID);

    expect(result).toEqual({ success: true });
    expect(mocks.mockRpc).not.toHaveBeenCalled();
  });

  it('is a no-op when the batch has no members (already dissolved)', async () => {
    arrangeMembers([]);

    const result = await dissolveBatchForOrder(ORDER_ID, BATCH_ID);

    expect(result).toEqual({ success: true });
    expect(mocks.mockRpc).not.toHaveBeenCalled();
  });

  it('dissolves with null solo metrics when both stops are cancelled', async () => {
    arrangeMembers([
      member({ id: ORDER_ID, order_status: 'cancelled' }),
      member({ order_status: 'cancelled' }),
    ]);

    const result = await dissolveBatchForOrder(ORDER_ID, BATCH_ID);

    expect(result).toEqual({ success: true });
    expect(mocks.mockRpc).toHaveBeenCalledWith('dissolve_batch', {
      p_order_id: ORDER_ID,
      p_survivor_earning: null,
      p_solo_duration_seconds: null,
      p_solo_eta_minutes: null,
    });
  });

  it('maps an RPC failure to a human error and keeps the raw text out of it', async () => {
    arrangeMembers([
      member({ id: ORDER_ID, order_status: 'cancelled' }),
      member({ order_status: 'ready', distance_km: 2 }),
    ]);
    mocks.mockRpc.mockResolvedValue({
      error: { message: 'dissolve_batch: batch already dispatched' },
    });

    const result = await dissolveBatchForOrder(ORDER_ID, BATCH_ID);

    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
    expect(result.error).not.toMatch(/dissolve_batch/);
  });

  it('maps a member-lookup failure to a human error', async () => {
    arrangeMembers(null, { message: 'connection reset' });

    const result = await dissolveBatchForOrder(ORDER_ID, BATCH_ID);

    expect(result.success).toBe(false);
    expect(result.error).not.toMatch(/connection reset/);
    expect(mocks.mockRpc).not.toHaveBeenCalled();
  });
});
