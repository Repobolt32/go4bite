// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  /** select() column strings issued against `riders`, in call order. */
  riderReads: [] as string[],
  tables: [] as string[],
}));

const writeMocks = vi.hoisted(() => ({ recordRiderLocation: vi.fn() }));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: { from: db.from, rpc: db.rpc },
}));

vi.mock('@/lib/riderLocationWrite', () => ({
  recordRiderLocation: writeMocks.recordRiderLocation,
}));

vi.mock('@/lib/orderRoute', () => ({
  ensureOrderRoutePolyline: vi.fn(async () => null),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: () => undefined,
    set: vi.fn(),
    delete: vi.fn(),
  })),
  headers: vi.fn(async () => ({ get: () => '127.0.0.1' })),
}));

vi.mock('@/lib/riderPayoutConfig', () => ({
  getRiderPayoutConfig: vi.fn(async () => ({ upTo2Km: 30, upTo3_5Km: 40, perKmRate: 12 })),
}));

vi.mock('@/lib/rateLimit', () => ({
  rateLimit: () => ({ allowed: true, remaining: 9 }),
}));

import { signRiderSession, verifyRiderToken } from '@/lib/auth';
import {
  acceptOrder,
  getRider24HHistory,
  getRiderActiveOrders,
  getRiderEarningHistory,
  getRiderStats,
  markOrderAsDeliveredRider,
  setRiderOnline,
  startRiding,
  updateLocation,
} from '@/app/actions/riderActions';

const RIDER_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const ORDER_ID = '11111111-2222-3333-4444-555555555555';
const DEST = { lat: 24.79, lng: 85.01 };
const AUTH_COLUMNS = 'id, token_version, is_active';

type Row = Record<string, unknown>;

interface DbOptions {
  authRider?: Row;
}

function riderRow(cols: string, authRider: Row): Row | null {
  if (cols.includes('token_version')) return authRider;
  if (cols.includes('current_location')) {
    return {
      current_location: DEST,
      location_updated_at: new Date().toISOString(),
    };
  }
  if (cols.includes('total_deliveries')) {
    return { total_deliveries: 0, total_earnings: 0 };
  }
  return { id: RIDER_ID, phone: '9999999999', is_online: true, order_returns: [] };
}

function orderRow(cols: string): Row | Row[] {
  if (cols.includes('delivered_at') || cols.includes('updated_at')) {
    // Earnings/history reads expect arrays.
    return [];
  }
  if (cols.includes('rapido_booked_at')) {
    return { rider_id: null, rapido_booked_at: null };
  }
  if (cols.includes('pickup_otp_verified_at')) {
    return {
      rider_id: RIDER_ID,
      order_status: 'out_for_delivery',
      rider_earning: 50,
      distance_km: 2,
      batch_id: null,
      batch_index: null,
      lat: DEST.lat,
      lng: DEST.lng,
      pickup_otp_verified_at: '2026-01-01T00:00:00.000Z',
      delivery_code_required: false,
      delivery_code_verified_at: null,
    };
  }
  if (cols.includes('distance_km') && cols.includes('rider_earning')) {
    return {
      distance_km: 2,
      duration_seconds: 300,
      lat: DEST.lat,
      lng: DEST.lng,
      prep_deadline: null,
      created_at: new Date().toISOString(),
      rider_earning: 40,
    };
  }
  if (cols.includes('rider_id, order_status')) {
    return { rider_id: RIDER_ID, order_status: 'out_for_delivery' };
  }
  return [];
}

/** Instrumented table-routed fake: records every riders select() payload. */
function installDb(opts: DbOptions = {}) {
  const authRider: Row = { id: RIDER_ID, token_version: 0, is_active: true, ...opts.authRider };
  db.riderReads.length = 0;
  db.tables.length = 0;

  db.from.mockImplementation((table: string) => {
    db.tables.push(table);
    let cols = '';
    let updated = false;
    const chain: Record<string, unknown> = {};

    chain.select = (selected: string) => {
      cols = selected;
      if (table === 'riders') db.riderReads.push(selected);
      return chain;
    };
    for (const method of ['eq', 'is', 'in', 'not', 'gte', 'gt', 'lte', 'lt', 'order', 'limit']) {
      chain[method] = () => chain;
    }
    chain.update = () => {
      updated = true;
      return chain;
    };
    chain.maybeSingle = () => Promise.resolve({ data: null, error: null });

    const result = (): { data: unknown; error: unknown } => {
      if (updated) {
        return { data: table === 'riders' ? null : [{ id: ORDER_ID }], error: null };
      }
      if (table === 'riders') return { data: riderRow(cols, authRider), error: null };
      if (table === 'orders') return { data: orderRow(cols), error: null };
      return { data: [], error: null };
    };

    chain.single = () => Promise.resolve(result());
    chain.then = (resolve: (value: unknown) => void) => resolve(result());
    return chain;
  });
}

function authReads(): string[] {
  return db.riderReads.filter((cols) => cols.includes('token_version'));
}

function existenceReads(): string[] {
  return db.riderReads.filter((cols) => cols === 'id');
}

let token: string;

beforeEach(async () => {
  vi.clearAllMocks();
  db.rpc.mockResolvedValue({ error: null });
  writeMocks.recordRiderLocation.mockResolvedValue({ success: true });
  token = await signRiderSession({ id: RIDER_ID, name: 'Rider', phone: '9999999999' }, 0);
});

describe('rider auth: one verification per action', () => {
  it('verifyRiderToken returns the verified rider record it read from the DB', async () => {
    installDb();

    const result = await verifyRiderToken(token);

    expect(result.success).toBe(true);
    expect(result.rider).toEqual({ id: RIDER_ID, token_version: 0, is_active: true });
    expect(db.riderReads).toEqual([AUTH_COLUMNS]);
  });

  const actions: [string, () => Promise<unknown>][] = [
    ['startRiding', () => startRiding(token, ORDER_ID, RIDER_ID)],
    ['updateLocation', () => updateLocation(token, RIDER_ID, 24.79, 85.01)],
    ['setRiderOnline', () => setRiderOnline(token, RIDER_ID, true)],
    ['getRiderStats', () => getRiderStats(RIDER_ID, token)],
    ['getRiderActiveOrders', () => getRiderActiveOrders(RIDER_ID, token)],
    ['getRiderEarningHistory', () => getRiderEarningHistory(RIDER_ID, token)],
    ['getRider24HHistory', () => getRider24HHistory(token, RIDER_ID)],
    ['acceptOrder', () => acceptOrder(token, ORDER_ID, RIDER_ID)],
    ['markOrderAsDeliveredRider', () => markOrderAsDeliveredRider(token, ORDER_ID, RIDER_ID)],
  ];

  it.each(actions)(
    '%s performs exactly one auth read and no existence re-check',
    async (_name, run) => {
      installDb();

      await run();

      expect(authReads()).toHaveLength(1);
      expect(existenceReads()).toHaveLength(0);
    },
  );

  it('24h history performs one rider read — two fewer sequential auth reads than before', async () => {
    installDb();

    const result = await getRider24HHistory(token, RIDER_ID);

    expect(result).toEqual({ success: true, data: [] });
    // Pre-fix: token verify + existence helper's token verify + existence select = 3.
    expect(db.riderReads).toHaveLength(1);
    expect(authReads()).toHaveLength(1);
    expect(existenceReads()).toHaveLength(0);
  });
});

describe('rider auth failure semantics are preserved', () => {
  it('invalid token → Unauthorized and no DB read or write', async () => {
    installDb();

    const result = await updateLocation('not-a-jwt', RIDER_ID, 24.79, 85.01);

    expect(result).toEqual({ success: false, error: 'Unauthorized' });
    expect(db.from).not.toHaveBeenCalled();
    expect(writeMocks.recordRiderLocation).not.toHaveBeenCalled();
  });

  it('token version mismatch → Unauthorized and no location write', async () => {
    installDb({ authRider: { token_version: 1 } });

    const result = await updateLocation(token, RIDER_ID, 24.79, 85.01);

    expect(result).toEqual({ success: false, error: 'Unauthorized' });
    expect(writeMocks.recordRiderLocation).not.toHaveBeenCalled();
  });

  it('inactive rider → Unauthorized and no location write', async () => {
    installDb({ authRider: { is_active: false } });

    const result = await updateLocation(token, RIDER_ID, 24.79, 85.01);

    expect(result).toEqual({ success: false, error: 'Unauthorized' });
    expect(writeMocks.recordRiderLocation).not.toHaveBeenCalled();
  });

  it('a token for another rider cannot act for this rider', async () => {
    installDb();
    const otherToken = await signRiderSession(
      { id: 'ffffffff-eeee-dddd-cccc-bbbbbbbbbbbb', name: 'Other', phone: '1111111111' },
      0,
    );

    const result = await updateLocation(otherToken, RIDER_ID, 24.79, 85.01);

    expect(result).toEqual({ success: false, error: 'Unauthorized: rider session does not match' });
    expect(writeMocks.recordRiderLocation).not.toHaveBeenCalled();
  });
});
