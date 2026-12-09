import { describe, it, expect } from 'vitest';
import {
  DEFAULT_RIDER_PAYOUT,
  calculateRiderPayout,
  hasSettlementActivity,
  payoutConfigFromRow,
  validateRiderPayoutConfig,
  type RiderPayoutConfig,
} from '@/lib/riderPayout';
import { calculateDeliveryFee } from '@/lib/deliveryFee';

describe('calculateRiderPayout', () => {
  it('matches calculateDeliveryFee identically across distances and custom configs', () => {
    const distances = [0, 1.5, 2.0, 2.01, 2.1, 3.3, 5.01, 7.2, 210];
    for (const d of distances) {
      expect(calculateRiderPayout(d)).toBe(calculateDeliveryFee(d));
    }

    const config: RiderPayoutConfig = { flatUpTo2Km: 30, perKmAbove2: 20 };
    expect(calculateRiderPayout(1, config)).toBe(30);
    expect(calculateRiderPayout(3.3, config)).toBe(66);
    expect(calculateRiderPayout(3.3, config)).toBe(calculateDeliveryFee(3.3, config));
  });

  it('matches the #68 worked verification table', () => {
    expect(calculateRiderPayout(2.0)).toBe(20);
    expect(calculateRiderPayout(2.01)).toBe(24);
    expect(calculateRiderPayout(2.1)).toBe(25);
    expect(calculateRiderPayout(3.3)).toBe(40);
    expect(calculateRiderPayout(5.01)).toBe(60);
  });

  it('rejects invalid distances', () => {
    expect(() => calculateRiderPayout(-0.01)).toThrow(RangeError);
    expect(() => calculateRiderPayout(Number.NaN)).toThrow(RangeError);
    expect(() => calculateRiderPayout(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe('validateRiderPayoutConfig', () => {
  it('accepts the defaults and rejects boundary drops (2 * rate < flat)', () => {
    expect(validateRiderPayoutConfig(DEFAULT_RIDER_PAYOUT)).toBeNull();
    expect(validateRiderPayoutConfig({ flatUpTo2Km: 20, perKmAbove2: 9 })).toMatch(/at least ₹10\/km/i);
    expect(validateRiderPayoutConfig({ flatUpTo2Km: 20, perKmAbove2: 10 })).toBeNull();
  });
});

describe('payoutConfigFromRow', () => {
  it('maps unified DB column names and falls back on invalid rows', () => {
    expect(payoutConfigFromRow({
      delivery_flat_upto_2_km: 25,
      delivery_per_km_above_2: 15,
    })).toEqual({ flatUpTo2Km: 25, perKmAbove2: 15 });

    expect(payoutConfigFromRow(null)).toEqual(DEFAULT_RIDER_PAYOUT);
    expect(payoutConfigFromRow({})).toEqual(DEFAULT_RIDER_PAYOUT);
    expect(payoutConfigFromRow({
      delivery_flat_upto_2_km: 30,
      delivery_per_km_above_2: 10,
    })).toEqual(DEFAULT_RIDER_PAYOUT);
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
