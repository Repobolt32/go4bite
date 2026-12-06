import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';

// Penalty carry-forward engine (issue #14): a return penalty is deducted from
// exactly one settlement, cash paid is floored at 0, the shortfall becomes
// outstanding debt and later earnings absorb it. Real DB — the CHECK
// constraints are exercised, not mocked.
//
// Seeds are TAG-prefixed and swept in afterAll (same pattern as
// settlement-atomic.test.ts / lifecycle-business-rules.test.ts).
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const serviceKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const isDBConfigured =
  supabaseUrl && !supabaseUrl.includes('your-project') && serviceKey !== '' && serviceKey !== 'placeholder';

const TAG = `ZZ-PENALTY-CF-${Date.now().toString().slice(-8)}`;
const WEEK_1 = '2026-01-05';
const WEEK_2 = '2026-01-12';
const WEEK_3 = '2026-01-19';
const PENALTY = 100;

interface SettleResult {
  total_amount: number;
  total_earnings: number;
  penalty_total: number;
  outstanding_penalty_debt: number;
}

describe.skipIf(!isDBConfigured)('penalty carry-forward engine (live)', () => {
  let admin: SupabaseClient;
  let riderId = '';
  let orderId = '';
  let returnId = '';

  beforeAll(async () => {
    admin = createClient(supabaseUrl, serviceKey);

    const { data: rider, error: riderError } = await admin
      .from('riders')
      .insert({
        name: `${TAG}_R`,
        phone: `9994${TAG.slice(-6)}`,
        username: `${TAG}_r`.toLowerCase(),
        password_hash: await bcrypt.hash('test123', 10),
        is_active: true,
        is_online: false,
        total_settled: 0,
        total_earnings: 0,
        total_deliveries: 0,
      })
      .select('id')
      .single();
    expect(riderError).toBeNull();
    riderId = (rider as { id: string }).id;

    const { data: order, error: orderError } = await admin
      .from('orders')
      .insert({
        customer_name: `${TAG}_C`,
        customer_phone: '9000000003',
        delivery_address: 'penalty fixture, Test City',
        items: [{ id: 'i1', name: 'Dish', price: 200, quantity: 1 }],
        total_amount: 240,
        delivery_fee: 40,
        discount_amount: 0,
        payment_method: 'cod',
        payment_status: 'paid',
        order_status: 'cancelled',
        lat: 24.79,
        lng: 85.01,
      })
      .select('id')
      .single();
    expect(orderError).toBeNull();
    orderId = (order as { id: string }).id;

    const { data: ret, error: returnError } = await admin
      .from('order_returns')
      .insert({
        order_id: orderId,
        rider_id: riderId,
        status: 'force_closed',
        return_leg_earning: 0,
        penalty_amount: PENALTY,
        penalty_reason: `${TAG} penalty`,
        confirmed_at: new Date('2026-01-07T10:00:00Z').toISOString(),
      })
      .select('id')
      .single();
    expect(returnError).toBeNull();
    returnId = (ret as { id: string }).id;
  }, 120000);

  async function settle(
    weekStart: string,
    weekEnd: string,
    grossEarnings: number,
    deliveries = 0,
  ): Promise<SettleResult> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await admin.rpc('settle_rider_week_with_penalties' as any, {
      p_rider_id: riderId,
      p_week_start: weekStart,
      p_week_end: weekEnd,
      p_total_deliveries: deliveries,
      p_total_earnings: grossEarnings,
      p_total_bonus: 0,
      p_notes: TAG,
    });
    expect(error).toBeNull();
    return data as SettleResult;
  }

  async function riderState() {
    const { data, error } = await admin
      .from('riders')
      .select('total_settled, total_earnings, outstanding_penalty_debt')
      .eq('id', riderId)
      .single();
    expect(error).toBeNull();
    return data as {
      total_settled: number;
      total_earnings: number;
      outstanding_penalty_debt: number;
    };
  }

  async function settlementRow(weekStart: string) {
    const { data, error } = await admin
      .from('rider_settlements')
      .select('id, total_amount, total_earnings, total_bonus, total_deliveries')
      .eq('rider_id', riderId)
      .eq('week_start', weekStart)
      .single();
    expect(error).toBeNull();
    return data as {
      id: string;
      total_amount: number;
      total_earnings: number;
      total_bonus: number;
      total_deliveries: number;
    };
  }

  it('settles a zero-earnings penalized week: cash paid 0, debt equals the shortfall, marker set once', async () => {
    const result = await settle(WEEK_1, '2026-01-11', 0);
    expect(result).toEqual({
      total_amount: 0,
      total_earnings: 0,
      penalty_total: PENALTY,
      outstanding_penalty_debt: PENALTY,
    });

    const settlement = await settlementRow(WEEK_1);
    expect(Number(settlement.total_amount)).toBe(0);
    expect(Number(settlement.total_earnings)).toBe(0);
    expect(Number(settlement.total_bonus)).toBe(0);

    const state = await riderState();
    expect(Number(state.total_settled)).toBe(0);
    expect(Number(state.outstanding_penalty_debt)).toBe(PENALTY);

    const { data: ret, error } = await admin
      .from('order_returns')
      .select('penalty_applied_at, penalty_applied_settlement_id')
      .eq('id', returnId)
      .single();
    expect(error).toBeNull();
    expect((ret as { penalty_applied_at: string | null }).penalty_applied_at).not.toBeNull();
    expect((ret as { penalty_applied_settlement_id: string | null }).penalty_applied_settlement_id).toBe(
      settlement.id,
    );
  });

  it('later earnings reduce the debt and the surplus is paid as cash', async () => {
    const partial = await settle(WEEK_2, '2026-01-18', 40);
    expect(Number(partial.total_amount)).toBe(0);
    expect(Number(partial.outstanding_penalty_debt)).toBe(PENALTY - 40);
    expect(Number((await riderState()).outstanding_penalty_debt)).toBe(PENALTY - 40);

    const absorbing = await settle(WEEK_3, '2026-01-25', 100);
    expect(Number(absorbing.total_amount)).toBe(100 - (PENALTY - 40));
    expect(Number(absorbing.outstanding_penalty_debt)).toBe(0);

    const state = await riderState();
    expect(Number(state.total_settled)).toBe(40);
    expect(Number(state.outstanding_penalty_debt)).toBe(0);
  });

  it('re-settling an applied week is idempotent and never double-counts the penalty', async () => {
    const before = await riderState();
    const replay = await settle(WEEK_1, '2026-01-11', 0);
    expect(Number(replay.total_amount)).toBe(0);
    expect(Number(replay.penalty_total)).toBe(0);
    expect(Number(replay.outstanding_penalty_debt)).toBe(0);

    const after = await riderState();
    expect(Number(after.total_settled)).toBe(Number(before.total_settled));
    expect(Number(after.outstanding_penalty_debt)).toBe(0);

    // Exactly one settlement ever applied the penalty.
    const { count } = await admin
      .from('order_returns')
      .select('id', { count: 'exact', head: true })
      .eq('rider_id', riderId)
      .not('penalty_applied_settlement_id', 'is', null);
    expect(count).toBe(1);

    // Every money column on every row stayed non-negative.
    const { data: settlements } = await admin
      .from('rider_settlements')
      .select('total_amount, total_earnings, total_bonus, total_deliveries')
      .eq('rider_id', riderId);
    for (const row of settlements ?? []) {
      expect(Number(row.total_amount)).toBeGreaterThanOrEqual(0);
      expect(Number(row.total_earnings)).toBeGreaterThanOrEqual(0);
      expect(Number(row.total_bonus)).toBeGreaterThanOrEqual(0);
      expect(Number(row.total_deliveries)).toBeGreaterThanOrEqual(0);
    }
  });

  it('CHECK constraints still reject negative money on riders and settlements', async () => {
    const { error: debtError } = await admin
      .from('riders')
      .update({ outstanding_penalty_debt: -1 })
      .eq('id', riderId);
    expect(debtError).not.toBeNull();

    const { error: settledError } = await admin
      .from('riders')
      .update({ total_settled: -1 })
      .eq('id', riderId);
    expect(settledError).not.toBeNull();

    const { error: earningsError } = await admin
      .from('riders')
      .update({ total_earnings: -1 })
      .eq('id', riderId);
    expect(earningsError).not.toBeNull();

    const { data: settlement } = await admin
      .from('rider_settlements')
      .select('id')
      .eq('rider_id', riderId)
      .eq('week_start', WEEK_3)
      .single();
    const { error: amountError } = await admin
      .from('rider_settlements')
      .update({ total_amount: -1 })
      .eq('id', (settlement as { id: string }).id);
    expect(amountError).not.toBeNull();

    const state = await riderState();
    expect(Number(state.total_settled)).toBeGreaterThanOrEqual(0);
    expect(Number(state.total_earnings)).toBeGreaterThanOrEqual(0);
    expect(Number(state.outstanding_penalty_debt)).toBeGreaterThanOrEqual(0);
  });

  afterAll(async () => {
    if (!isDBConfigured || !riderId) return;
    const svc = createClient(supabaseUrl, serviceKey);
    await svc.from('rider_settlements').delete().eq('rider_id', riderId);
    if (orderId) {
      await svc.from('order_returns').delete().eq('order_id', orderId);
      await svc.from('orders').delete().eq('id', orderId);
    }
    await svc.from('riders').delete().eq('id', riderId);

    const { count: riderCount } = await svc
      .from('riders')
      .select('id', { count: 'exact', head: true })
      .eq('id', riderId);
    expect(riderCount ?? -1).toBe(0);
  });
});
