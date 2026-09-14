import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';

// B5 verification: the RPC ITSELF raises on bad geometry / detour via direct
// service-role calls. Vitest mocks cover the app layer only — these prove the
// SQL second gate. Skip-if-no-DB like the other integration suites.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const serviceKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const isDBConfigured =
  supabaseUrl &&
  !supabaseUrl.includes('your-project') &&
  serviceKey !== '' &&
  serviceKey !== 'placeholder';

describe.skipIf(!isDBConfigured)('Batch RPC guards: join_batch_held_pair', () => {
  let admin: SupabaseClient;
  const riderIds: string[] = [];
  const batchIds: string[] = [];
  const tag = `RPC${Date.now().toString(36)}`;

  beforeAll(() => {
    admin = createClient(supabaseUrl, serviceKey);
  });

  afterAll(async () => {
    if (!isDBConfigured) return;
    for (const b of batchIds) {
      await admin.from('batches').delete().eq('id', b);
    }
    for (const rid of riderIds) {
      await admin.from('orders').delete().eq('rider_id', rid);
      await admin.from('riders').delete().eq('id', rid);
    }
  });

  async function makeRider(suffix: string): Promise<string> {
    const { data, error } = await admin
      .from('riders')
      .insert({
        name: `TEST B5 ${tag} ${suffix}`,
        phone: `90000${suffix}`,
        username: `test_b5_${tag}_${suffix}`,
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
    riderId: string,
    suffix: string,
    lat: number,
    lng: number,
    distKm: number,
  ): Promise<string> {
    const { data, error } = await admin
      .from('orders')
      .insert({
        customer_name: `TEST B5 ${tag} ${suffix}`,
        customer_phone: '9000000000',
        delivery_address: `TEST B5 address ${suffix}`,
        payment_method: 'cod',
        total_amount: 100,
        items: [{ name: 'TEST', quantity: 1, price: 100 }],
        order_status: 'ready',
        rider_id: riderId,
        lat,
        lng,
        distance_km: distKm,
        friendly_id: `TEST-${tag}-${suffix}`,
      })
      .select('id')
      .single();
    if (error || !data) throw new Error(`order setup failed: ${error?.message}`);
    return data.id;
  }

  function rpcArgs(batchId: string, a: string, b: string, riderId: string, tripKm: number) {
    return {
      p_batch_id: batchId,
      p_order_a_id: a,
      p_order_b_id: b,
      p_rider_id: riderId,
      p_rider_phone: '9000000000',
      p_stop_order: [a, b],
      p_earning_a: 20,
      p_earning_b: 25,
      p_trip_km: tripKm,
      p_trip_dead_miles: 2,
      p_created_by: 'b5-test',
    };
  }

  it('raises on ~180° opposite-direction geometry (95° guard)', async () => {
    const riderId = await makeRider('51');
    const a = await makeOrder(riderId, 'A51', 24.81, 85.03, 2.0);
    const b = await makeOrder(riderId, 'B51', 24.785, 84.995, 2.0);

    const { error } = await admin.rpc(
      'join_batch_held_pair',
      rpcArgs(randomUUID(), a, b, riderId, 1.0),
    );
    expect(error).not.toBeNull();
    expect(error!.message).toMatch(/direction mismatch/);
  });

  it('raises on 2.0x detour (trip 2.0 km vs 1.0 km solo legs)', async () => {
    const riderId = await makeRider('52');
    const a = await makeOrder(riderId, 'A52', 24.8, 85.02, 1.0);
    const b = await makeOrder(riderId, 'B52', 24.801, 85.021, 1.0);

    const { error } = await admin.rpc(
      'join_batch_held_pair',
      rpcArgs(randomUUID(), a, b, riderId, 2.0),
    );
    expect(error).not.toBeNull();
    expect(error!.message).toMatch(/detour guard/);
  });

  it('merges an eligible same-direction pair with shared batch_id + audit row', async () => {
    const riderId = await makeRider('53');
    const a = await makeOrder(riderId, 'A53', 24.8, 85.02, 1.5);
    const b = await makeOrder(riderId, 'B53', 24.806, 85.026, 2.2);
    const batchId = randomUUID();
    batchIds.push(batchId);

    const { error } = await admin.rpc(
      'join_batch_held_pair',
      rpcArgs(batchId, a, b, riderId, 2.0),
    );
    expect(error).toBeNull();

    const { data: orders } = await admin
      .from('orders')
      .select('id, batch_id')
      .in('id', [a, b]);
    expect(orders).toHaveLength(2);
    expect(orders!.every((o) => o.batch_id === batchId)).toBe(true);

    const { data: audit } = await admin.from('batches').select('id').eq('id', batchId);
    expect(audit).toHaveLength(1);
  });
});
