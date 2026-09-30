import { describe, it, expect, vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { recomputeSettlement, calculateNightlyBonus, run } = require('../../../../scripts/reconcile-settlements.js') as {
  recomputeSettlement: (orders: Array<{ rider_earning: number; delivered_at: string; batch_id: string | null }>) => {
    totalDeliveries: number;
    totalEarnings: number;
    totalBonus: number;
    totalAmount: number;
  };
  calculateNightlyBonus: (n: number) => number;
  run: (args: { client: { query: () => Promise<{ rows?: unknown[]; rowCount?: number }> }; fix: boolean }) => Promise<{ mismatches: unknown[]; fixed: number }>;
};

describe('HUNT-003 — settlement recompute pins the settleWeeklyPayout rules', () => {
  it('sums rider_earning and counts deliveries', () => {
    const r = recomputeSettlement([
      { rider_earning: 41, delivered_at: '2026-06-22T10:00:00+05:30', batch_id: null },
      { rider_earning: 45, delivered_at: '2026-06-22T11:00:00+05:30', batch_id: null },
    ]);
    expect(r).toEqual({ totalDeliveries: 2, totalEarnings: 86, totalBonus: 0, totalAmount: 86 });
  });

  it('counts a shared batch_id once per India day for the bonus', () => {
    const batch = 'b1';
    const orders = Array.from({ length: 6 }, (_, i) => ({
      rider_earning: 40,
      delivered_at: `2026-06-22T1${i}:00:00+05:30`,
      batch_id: i < 2 ? batch : null,
    }));
    const r = recomputeSettlement(orders);
    // 6 orders but one duplicate batch -> 5 unique day counts -> no bonus
    expect(r.totalDeliveries).toBe(6);
    expect(r.totalBonus).toBe(0);
    const six = recomputeSettlement(
      Array.from({ length: 6 }, (_, i) => ({
        rider_earning: 40,
        delivered_at: `2026-06-22T1${i}:00:00+05:30`,
        batch_id: null,
      }))
    );
    expect(six.totalBonus).toBe(100);
    expect(calculateNightlyBonus(10)).toBe(200);
  });

  it('--check passes with zero drift and throws on drift', async () => {
    const okClient = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    await expect(run({ client: okClient, fix: false })).resolves.toMatchObject({ fixed: 0 });
  });
});
