import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';

// BF-01: a customer cancel of one stop in a pre-dispatch batch must dissolve
// the batch, not strand the survivor. This suite exercises the real
// dissolve_batch RPC against the configured database: membership clearing,
// solo-pay restoration, batch-row deletion under the FK RESTRICT, idempotency,
// and the post-dispatch no-go guard. Skipped when no DB is configured.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const serviceKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const isDBConfigured =
  supabaseUrl &&
  !supabaseUrl.includes('your-project') &&
  serviceKey !== '' &&
  serviceKey !== 'placeholder';

describe.skipIf(!isDBConfigured)('BF-01: dissolve_batch RPC', () => {
  let admin: SupabaseClient;
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  const batchIds: string[] = [];
  const tag = `BFD${Date.now().toString(36)}`;

  beforeAll(() => {
    admin = createClient(supabaseUrl, serviceKey);
  });

  afterAll(async () => {
    if (!isDBConfigured) return;
    if (orderIds.length > 0) await admin.from('orders').delete().in('id', orderIds);
    if (batchIds.length > 0) await admin.from('batches').delete().in('id', batchIds);
    for (const rid of riderIds) {
      await admin.from('riders').delete().eq('id', rid);
    }
  });

  async function makeRider(suffix: string): Promise<string> {
    const { data, error } = await admin
      .from('riders')
      .insert({
        name: `BF ${tag} ${suffix}`,
        phone: `90002${suffix}-${tag}`,
        username: `bf_${tag}_${suffix}`,
        password_hash: 'x',
        is_active: true,
        is_online: true,
      })
      .select('id')
      .single();
    if (error || !data) throw new Error(`rider setup failed: ${error?.message}`);
    riderIds.push(data.id);
    return data.id;
  }

  async function makeOrder(
    riderId: string | null,
    suffix: string,
    status: string,
    lat: number,
    lng: number,
    distKm: number,
  ): Promise<string> {
    const { data, error } = await admin
      .from('orders')
      .insert({
        customer_name: `BF ${tag} ${suffix}`,
        customer_phone: '9000000000',
        delivery_address: `BF address ${suffix}`,
        payment_method: 'cod',
        total_amount: 100,
        items: [{ name: 'TEST', quantity: 1, price: 100 }],
        order_status: status,
        rider_id: riderId,
        rider_earning: 40,
        lat,
        lng,
        distance_km: distKm,
        duration_seconds: 300,
        prep_deadline: '2099-01-01T00:00:00.000Z',
        friendly_id: `BF-${tag}-${suffix}`,
      })
      .select('id')
      .single();
    if (error || !data) throw new Error(`order setup failed: ${error?.message}`);
    orderIds.push(data.id);
    return data.id;
  }

  function joinArgs(batchId: string, a: string, b: string, riderId: string) {
    return {
      p_batch_id: batchId,
      p_order_a_id: a,
      p_order_b_id: b,
      p_rider_id: riderId,
      p_rider_phone: '9000000000',
      p_stop_order: [a, b],
      p_earning_a: 20,
      p_earning_b: 25,
      p_trip_km: 2,
      p_batched_eta_min_stop2: 10,
      p_solo_eta_min_stop2: 5,
      p_promise_min_stop2: 15,
      p_trip_dead_miles: 0,
      p_created_by: 'bf-dissolve-test',
    };
  }

  async function joinBatch(riderId: string, a: string, b: string): Promise<string> {
    const batchId = randomUUID();
    batchIds.push(batchId);
    const { error } = await admin.rpc('join_batch', joinArgs(batchId, a, b, riderId));
    if (error) throw new Error(`join_batch setup failed: ${error.message}`);
    return batchId;
  }

  async function ordersById(ids: string[]) {
    const { data } = await admin
      .from('orders')
      .select('id, batch_id, batch_index, order_status, rider_earning, duration_seconds, eta_minutes')
      .in('id', ids);
    return new Map((data ?? []).map((r) => [r.id as string, r]));
  }

  it('dissolves a pre-dispatch batch: clears both members, deletes the batch, restores survivor solo pay and ETA', async () => {
    const riderId = await makeRider('01');
    const a = await makeOrder(riderId, 'A01', 'ready', 24.8, 85.02, 1.5);
    const b = await makeOrder(null, 'B01', 'ready', 24.806, 85.026, 2.2);
    const batchId = await joinBatch(riderId, a, b);

    // The customer cancel flips status only; batch membership survives that
    // write (that is the defect being fixed) and the RPC must clean it up.
    const { error: cancelError } = await admin
      .from('orders')
      .update({ order_status: 'cancelled', cancelled_by: 'customer' })
      .eq('id', b);
    expect(cancelError).toBeNull();

    const { error } = await admin.rpc('dissolve_batch', {
      p_order_id: b,
      p_survivor_earning: 30,
      p_solo_duration_seconds: 240,
      p_solo_eta_minutes: 4,
    });
    expect(error).toBeNull();

    const rows = await ordersById([a, b]);
    const survivor = rows.get(a)!;
    expect(survivor.batch_id).toBeNull();
    expect(survivor.batch_index).toBeNull();
    expect(survivor.order_status).toBe('ready');
    expect(Number(survivor.rider_earning)).toBe(30);
    expect(survivor.duration_seconds).toBe(240);
    expect(survivor.eta_minutes).toBe(4);

    const cancelled = rows.get(b)!;
    expect(cancelled.batch_id).toBeNull();
    expect(cancelled.batch_index).toBeNull();
    expect(cancelled.order_status).toBe('cancelled');

    const { data: batchRows } = await admin.from('batches').select('id').eq('id', batchId);
    expect(batchRows).toHaveLength(0);
  });

  it('is idempotent: a second dissolve is a no-op and keeps state unchanged', async () => {
    const riderId = await makeRider('02');
    const a = await makeOrder(riderId, 'A02', 'ready', 24.8, 85.02, 1.5);
    const b = await makeOrder(null, 'B02', 'ready', 24.806, 85.026, 2.2);
    await joinBatch(riderId, a, b);
    await admin.from('orders').update({ order_status: 'cancelled' }).eq('id', b);

    const first = await admin.rpc('dissolve_batch', {
      p_order_id: b,
      p_survivor_earning: 30,
      p_solo_duration_seconds: 240,
      p_solo_eta_minutes: 4,
    });
    expect(first.error).toBeNull();

    // A stale retry (e.g. the cancel action retried after a timeout) must not
    // fail and must not touch the survivor's restored values.
    const second = await admin.rpc('dissolve_batch', {
      p_order_id: b,
      p_survivor_earning: 99,
      p_solo_duration_seconds: 999,
      p_solo_eta_minutes: 99,
    });
    expect(second.error).toBeNull();

    const rows = await ordersById([a, b]);
    expect(rows.get(a)!.batch_id).toBeNull();
    expect(Number(rows.get(a)!.rider_earning)).toBe(30);
    expect(rows.get(a)!.duration_seconds).toBe(240);
    expect(rows.get(a)!.eta_minutes).toBe(4);
  });

  it('is a no-op for an order that was never batched', async () => {
    const riderId = await makeRider('03');
    const solo = await makeOrder(riderId, 'S03', 'ready', 24.8, 85.02, 1.5);

    const { error } = await admin.rpc('dissolve_batch', {
      p_order_id: solo,
      p_survivor_earning: 30,
      p_solo_duration_seconds: 240,
      p_solo_eta_minutes: 4,
    });
    expect(error).toBeNull();

    const rows = await ordersById([solo]);
    expect(Number(rows.get(solo)!.rider_earning)).toBe(40);
    expect(rows.get(solo)!.duration_seconds).toBe(300);
  });

  it('refuses to dissolve a dispatched batch and leaves it intact', async () => {
    const riderId = await makeRider('04');
    const a = await makeOrder(riderId, 'A04', 'ready', 24.8, 85.02, 1.5);
    const b = await makeOrder(null, 'B04', 'ready', 24.806, 85.026, 2.2);
    const batchId = await joinBatch(riderId, a, b);
    const { error: dispatchError } = await admin
      .from('orders')
      .update({ order_status: 'out_for_delivery', pickup_otp_verified_at: new Date().toISOString() })
      .in('id', [a, b]);
    expect(dispatchError).toBeNull();
    const dispatched = await ordersById([a, b]);
    expect(dispatched.get(a)!.order_status).toBe('out_for_delivery');
    expect(dispatched.get(b)!.order_status).toBe('out_for_delivery');

    const { error } = await admin.rpc('dissolve_batch', {
      p_order_id: a,
      p_survivor_earning: 30,
      p_solo_duration_seconds: 240,
      p_solo_eta_minutes: 4,
    });
    expect(error).not.toBeNull();
    expect(error!.message).toMatch(/already dispatched/);

    const rows = await ordersById([a, b]);
    expect(rows.get(a)!.batch_id).toBe(batchId);
    expect(rows.get(b)!.batch_id).toBe(batchId);
    const { data: batchRows } = await admin.from('batches').select('id').eq('id', batchId);
    expect(batchRows).toHaveLength(1);
  });

  it('leaves the survivor dispatchable: a solo dispatch after dissolution succeeds', async () => {
    const riderId = await makeRider('05');
    const a = await makeOrder(riderId, 'A05', 'ready', 24.8, 85.02, 1.5);
    const b = await makeOrder(null, 'B05', 'ready', 24.806, 85.026, 2.2);
    await joinBatch(riderId, a, b);
    await admin.from('orders').update({ order_status: 'cancelled' }).eq('id', b);

    const dissolve = await admin.rpc('dissolve_batch', {
      p_order_id: b,
      p_survivor_earning: 30,
      p_solo_duration_seconds: 240,
      p_solo_eta_minutes: 4,
    });
    expect(dissolve.error).toBeNull();

    // This is the invariant the defect broke: the survivor alone must satisfy
    // dispatch (deliverable stops = member count, no ready-sibling requirement).
    const { data, error } = await admin.rpc('dispatch_pickup_order', {
      p_order_ids: [a],
      p_dispatched_by: 'owner',
    });
    expect(error).toBeNull();
    expect(data?.[0]).toMatchObject({ order_id: a, dispatched: true });

    const rows = await ordersById([a]);
    expect(rows.get(a)!.order_status).toBe('out_for_delivery');
  });
});
