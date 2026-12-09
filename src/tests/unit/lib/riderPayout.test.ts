import { describe, it, expect } from 'vitest';
import {
  DEFAULT_RIDER_PAYOUT,
  calculateRiderPayout,
  computeSettlementBreakdown,
  hasSettlementActivity,
  payoutConfigFromRow,
  validateRiderPayoutConfig,
  type RiderPayoutConfig,
} from '@/lib/riderPayout';
import {
  calculateDeliveryFee,
  DEFAULT_DELIVERY_FEE_CONFIG,
  type DeliveryFeeConfig,
} from '@/lib/deliveryFee';

describe('calculateRiderPayout (single source of truth with the customer charge)', () => {
  it('is the same function as calculateDeliveryFee', () => {
    const config: RiderPayoutConfig = { flatUpTo2Km: 25, perKmAbove2: 13 };
    for (const km of [0, 1.5, 2, 2.01, 2.5, 3.3, 3.51, 5, 7.2, 210]) {
      expect(calculateRiderPayout(km, config)).toBe(calculateDeliveryFee(km, config));
    }
    expect(DEFAULT_RIDER_PAYOUT).toEqual(DEFAULT_DELIVERY_FEE_CONFIG);
  });

  it('pays the flat charge at and below 2 km', () => {
    expect(calculateRiderPayout(0)).toBe(20);
    expect(calculateRiderPayout(1.5)).toBe(20);
    expect(calculateRiderPayout(2)).toBe(20);
  });

  it('pays round(distance × rate) above 2 km', () => {
    expect(calculateRiderPayout(2.01)).toBe(24);
    expect(calculateRiderPayout(2.5)).toBe(30);
    expect(calculateRiderPayout(3.3)).toBe(40); // worked example
    expect(calculateRiderPayout(5)).toBe(60);
    expect(calculateRiderPayout(7.2)).toBe(86); // round(86.4)
    expect(calculateRiderPayout(210)).toBe(2520);
  });

  it('uses the provided config', () => {
    const config: RiderPayoutConfig = { flatUpTo2Km: 30, perKmAbove2: 15 };
    expect(calculateRiderPayout(1, config)).toBe(30);
    expect(calculateRiderPayout(2, config)).toBe(30);
    expect(calculateRiderPayout(4, config)).toBe(60);
  });

  it('rejects invalid distances', () => {
    expect(() => calculateRiderPayout(-0.01)).toThrow(RangeError);
    expect(() => calculateRiderPayout(Number.NaN)).toThrow(RangeError);
    expect(() => calculateRiderPayout(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe('validateRiderPayoutConfig', () => {
  it('accepts the defaults', () => {
    expect(validateRiderPayoutConfig(DEFAULT_RIDER_PAYOUT)).toBeNull();
  });

  it('delegates the unified constraints', () => {
    expect(validateRiderPayoutConfig({ flatUpTo2Km: 0, perKmAbove2: 12 })).toMatch(/Flat charge/);
    expect(validateRiderPayoutConfig({ flatUpTo2Km: 20, perKmAbove2: 1001 })).toMatch(/Per-km/);
    expect(validateRiderPayoutConfig({ flatUpTo2Km: 20, perKmAbove2: 9 })).toContain('at least ₹10/km');
  });
});

describe('payoutConfigFromRow', () => {
  it('maps the unified DB columns (no separate rider payout columns)', () => {
    expect(payoutConfigFromRow({
      delivery_flat_upto_2_km: 25,
      delivery_per_km_above_2: 15,
      rider_pay_up_to_2_km: 30,
      rider_pay_up_to_3_5_km: 40,
      rider_pay_per_km: 12,
    })).toEqual({ flatUpTo2Km: 25, perKmAbove2: 15 });
  });

  it('falls back to defaults for null, missing, or invalid rows', () => {
    expect(payoutConfigFromRow(null)).toEqual(DEFAULT_RIDER_PAYOUT);
    expect(payoutConfigFromRow({})).toEqual(DEFAULT_RIDER_PAYOUT);
    expect(payoutConfigFromRow({ delivery_flat_upto_2_km: 0 })).toEqual(DEFAULT_RIDER_PAYOUT);
  });
});

describe('settlement fallback uses the unified formula', () => {
  it('recomputes a delivered row with a missing earning from distance', () => {
    const breakdown = computeSettlementBreakdown(
      [{ rider_earning: null, distance_km: 5 }],
      [],
      [],
      { flatUpTo2Km: 20, perKmAbove2: 12 } satisfies DeliveryFeeConfig,
    );
    expect(breakdown.deliveredEarnings).toBe(60);
  });
});

describe('hasSettlementActivity', () => {
  it('is true whenever at least one delivered row exists', () => {
    expect(hasSettlementActivity([{ rider_earning: 0 }], [], [])).toBe(true);
  });

  it('is true for a non-zero cancelled-after-pickup earning', () => {
    expect(hasSettlementActivity([], [{ rider_earning: 49 }], [])).toBe(true);
    expect(hasSettlementActivity([], [{ rider_earning: 0 }], [])).toBe(false);
  });

  it('is true only for returned rows carrying a non-zero return leg', () => {
    expect(hasSettlementActivity([], [], [
      { status: 'returned', return_leg_earning: 49, penalty_amount: 0 },
    ])).toBe(true);
    expect(hasSettlementActivity([], [], [
      { status: 'returned', return_leg_earning: 0, penalty_amount: 0 },
    ])).toBe(false);
    expect(hasSettlementActivity([], [], [
      { status: 'force_closed', return_leg_earning: 49, penalty_amount: 100 },
    ])).toBe(false);
  });

  it('is false when there are no rows at all', () => {
    expect(hasSettlementActivity([], [], [])).toBe(false);
  });

  it('is true for an unapplied penalty even with zero deliveries and zero legs', () => {
    expect(hasSettlementActivity([], [], [], [{ penalty_amount: 100 }])).toBe(true);
    expect(
      hasSettlementActivity(
        [],
        [],
        [{ status: 'force_closed', return_leg_earning: 0, penalty_amount: 100 }],
        [{ penalty_amount: 100 }],
      ),
    ).toBe(true);
  });

  it('ignores zero or missing unapplied penalty amounts', () => {
    expect(hasSettlementActivity([], [], [], [{ penalty_amount: 0 }])).toBe(false);
    expect(hasSettlementActivity([], [], [], [{ penalty_amount: null }])).toBe(false);
    expect(hasSettlementActivity([], [], [], [])).toBe(false);
  });
});
