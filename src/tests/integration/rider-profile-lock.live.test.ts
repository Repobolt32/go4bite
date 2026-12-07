import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import bcrypt from 'bcryptjs';

vi.mock('next/headers', () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
  cookies: vi.fn().mockResolvedValue({
    set: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
  }),
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  unstable_cache: <T,>(fn: T) => fn,
}));

import { supabaseAdmin as supabase } from '@/lib/supabaseAdmin';
import { acceptOrder, getOffersForRider, loginRider } from '@/app/actions/riderActions';
import { RETURN_FORCE_CLOSE_MINUTES, RIDER_PROFILE_LOCK_ERROR } from '@/lib/cancellation';

const TAG = `rpl${Date.now().toString(36)}`;
const RIDER_PHONE = `RPL-${TAG}`;
const RIDER_PASSWORD = 'rpl-test-pass-123';

describe('rider profile lock (live DB)', () => {
  let riderId: string | null = null;
  let riderToken = '';
  const createdOrderIds: string[] = [];
  const createdReturnIds: string[] = [];

  beforeAll(async () => {
    const { data: rider, error } = await supabase
      .from('riders')
      .insert({
        name: `Rider ${TAG}`,
        phone: RIDER_PHONE,
        username: TAG.toLowerCase(),
        password_hash: await bcrypt.hash(RIDER_PASSWORD, 10),
        is_active: true,
        is_online: true,
        outstanding_penalty_debt: 0,
      })
      .select('id')
      .single();

    if (error || !rider) {
      throw new Error(`Failed to create temp rider: ${error?.message}`);
    }
    riderId = rider.id as string;

    const login = await loginRider(RIDER_PHONE, RIDER_PASSWORD);
    if (!login.success || !login.token) {
      throw new Error(`Failed to sign in temp rider: ${login.error}`);
    }
    riderToken = login.token;
  });

  afterAll(async () => {
    if (riderId) {
      await supabase.from('rider_settlements').delete().eq('rider_id', riderId);
    }
    if (createdReturnIds.length > 0) {
      await supabase.from('order_returns').delete().in('id', createdReturnIds);
    }
    if (createdOrderIds.length > 0) {
      await supabase.from('orders').delete().in('id', createdOrderIds);
    }
    if (riderId) {
      await supabase.from('riders').delete().eq('id', riderId);
    }
  });

  async function insertOrder(overrides: Record<string, unknown> = {}) {
    const { data, error } = await supabase
      .from('orders')
      .insert({
        customer_name: `RPL Customer ${TAG}`,
        customer_phone: '9999900000',
        delivery_address: '100 Main Road',
        payment_method: 'cod',
        payment_status: 'pending',
        order_status: 'preparing',
        items: [],
        total_amount: 250,
        delivery_fee: 30,
        rider_earning: 30,
        lat: 24.79,
        lng: 85.01,
        prep_deadline: new Date(Date.now() + 30 * 60_000).toISOString(),
        ...overrides,
      })
      .select('id')
      .single();

    if (error || !data) throw new Error(`Failed to insert order: ${error?.message}`);
    const id = data.id as string;
    createdOrderIds.push(id);
    return id;
  }

  it('locks offers and acceptOrder on positive penalty debt, then unlocks when settled to zero', async () => {
    const penaltyOrderId = await insertOrder({ order_status: 'cancelled' });
    const openOrderId = await insertOrder();

    const { data: retRow, error: retErr } = await supabase
      .from('order_returns')
      .insert({
        order_id: penaltyOrderId,
        rider_id: riderId,
        status: 'force_closed',
        penalty_amount: 140,
        return_leg_earning: 0,
      })
      .select('id')
      .single();
    expect(retErr).toBeNull();
    createdReturnIds.push(retRow!.id as string);

    // Partial absorption: 40 earnings vs 140 penalty leaves 100 outstanding debt.
    const { data: s1, error: s1Err } = await (supabase.rpc as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: Record<string, unknown>; error: { message: string } | null }>)(
      'settle_rider_week_with_penalties',
      {
        p_rider_id: riderId,
        p_week_start: '2026-11-23',
        p_week_end: '2026-11-29',
        p_total_deliveries: 1,
        p_total_earnings: 40,
        p_total_bonus: 0,
        p_notes: `RPL partial ${TAG}`,
      },
    );
    expect(s1Err).toBeNull();
    expect(Number(s1?.outstanding_penalty_debt)).toBe(100);

    const lockedOffers = await getOffersForRider(riderToken);
    expect(lockedOffers.success).toBe(true);
    expect(lockedOffers.data).toEqual([]);

    const refused = await acceptOrder(riderToken, openOrderId, riderId as string);
    expect(refused.success).toBe(false);
    expect(refused.error).toBe(RIDER_PROFILE_LOCK_ERROR);

    const { data: untouched } = await supabase
      .from('orders')
      .select('rider_id')
      .eq('id', openOrderId)
      .single();
    expect(untouched?.rider_id).toBeNull();

    // Second settlement absorbs the remaining 100 debt.
    const { data: s2, error: s2Err } = await (supabase.rpc as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: Record<string, unknown>; error: { message: string } | null }>)(
      'settle_rider_week_with_penalties',
      {
        p_rider_id: riderId,
        p_week_start: '2026-11-30',
        p_week_end: '2026-12-06',
        p_total_deliveries: 3,
        p_total_earnings: 120,
        p_total_bonus: 0,
        p_notes: `RPL clear ${TAG}`,
      },
    );
    expect(s2Err).toBeNull();
    expect(Number(s2?.outstanding_penalty_debt)).toBe(0);

    const allowed = await acceptOrder(riderToken, openOrderId, riderId as string);
    expect(allowed.success).toBe(true);

    const { data: claimed } = await supabase
      .from('orders')
      .select('rider_id')
      .eq('id', openOrderId)
      .single();
    expect(claimed?.rider_id).toBe(riderId);
  }, 60000);

  it('locks when a pending return exceeds RETURN_FORCE_CLOSE_MINUTES even with zero debt', async () => {
    const overdueOrderId = await insertOrder({ order_status: 'cancelled' });
    const openOrderId = await insertOrder();
    const overdueCreatedAt = new Date(
      Date.now() - (RETURN_FORCE_CLOSE_MINUTES + 2) * 60_000,
    ).toISOString();

    const { data: retRow, error: retErr } = await supabase
      .from('order_returns')
      .insert({
        order_id: overdueOrderId,
        rider_id: riderId,
        status: 'pending',
        created_at: overdueCreatedAt,
        return_leg_earning: 10,
      })
      .select('id')
      .single();
    expect(retErr).toBeNull();
    createdReturnIds.push(retRow!.id as string);

    const refused = await acceptOrder(riderToken, openOrderId, riderId as string);
    expect(refused.success).toBe(false);
    expect(refused.error).toBe(RIDER_PROFILE_LOCK_ERROR);
  }, 30000);
});
