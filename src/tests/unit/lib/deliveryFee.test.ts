import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), log: vi.fn() },
}));

import {
  calculateDeliveryFee,
  validateDeliveryFeeConfig,
  deliveryFeeConfigFromRow,
  DEFAULT_DELIVERY_FEE_CONFIG,
  type DeliveryFeeConfig,
} from '@/lib/deliveryFee';

describe('calculateDeliveryFee', () => {
  it('pays the flat charge at and below 2 km', () => {
    expect(calculateDeliveryFee(0)).toBe(20);
    expect(calculateDeliveryFee(1.5)).toBe(20);
    expect(calculateDeliveryFee(2.0)).toBe(20);
  });

  it('pays Math.round(distance * rate) above 2 km without ceiling distance', () => {
    expect(calculateDeliveryFee(2.01)).toBe(24);
    expect(calculateDeliveryFee(2.1)).toBe(25);
    expect(calculateDeliveryFee(3.3)).toBe(40);
    expect(calculateDeliveryFee(5.01)).toBe(60);
    expect(calculateDeliveryFee(7.2)).toBe(86);
    expect(calculateDeliveryFee(210)).toBe(2520);
  });

  it('uses an injected config end to end', () => {
    const cfg: DeliveryFeeConfig = { flatUpTo2Km: 30, perKmAbove2: 20 };
    expect(calculateDeliveryFee(1, cfg)).toBe(30);
    expect(calculateDeliveryFee(2, cfg)).toBe(30);
    expect(calculateDeliveryFee(3.3, cfg)).toBe(66);
  });

  it('throws RangeError for non-finite or negative distances (HUNT-M09 parity)', () => {
    expect(() => calculateDeliveryFee(-1)).toThrow(RangeError);
    expect(() => calculateDeliveryFee(Number.NaN)).toThrow(RangeError);
    expect(() => calculateDeliveryFee(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe('validateDeliveryFeeConfig', () => {
  it('accepts the defaults and exact 2 * rate === flat boundary', () => {
    expect(validateDeliveryFeeConfig(DEFAULT_DELIVERY_FEE_CONFIG)).toBeNull();
    expect(validateDeliveryFeeConfig({ flatUpTo2Km: 20, perKmAbove2: 10 })).toBeNull();
  });

  it('requires whole rupees in valid ranges', () => {
    for (const bad of [{ flatUpTo2Km: 0 }, { flatUpTo2Km: 20.5 }, { flatUpTo2Km: 10001 }]) {
      const cfg = { ...DEFAULT_DELIVERY_FEE_CONFIG, ...bad };
      expect(validateDeliveryFeeConfig(cfg)).toMatch(/whole number/i);
    }
    for (const bad of [{ perKmAbove2: 0 }, { perKmAbove2: -1 }, { perKmAbove2: 5.5 }, { perKmAbove2: 1001 }]) {
      const cfg = { ...DEFAULT_DELIVERY_FEE_CONFIG, ...bad };
      expect(validateDeliveryFeeConfig(cfg)).toBeTruthy();
    }
  });

  it('rejects configs where 2 * rate < flat (boundary drop above 2 km)', () => {
    const err = validateDeliveryFeeConfig({ flatUpTo2Km: 20, perKmAbove2: 9 });
    expect(err).toMatch(/at least ₹10\/km/i);
  });
});

describe('deliveryFeeConfigFromRow', () => {
  it('maps DB column names to config', () => {
    const row = {
      delivery_flat_upto_2_km: '30',
      delivery_per_km_above_2: '20',
    };
    expect(deliveryFeeConfigFromRow(row)).toEqual({ flatUpTo2Km: 30, perKmAbove2: 20 });
  });

  it('falls back to defaults for null/missing/invalid rows', () => {
    expect(deliveryFeeConfigFromRow(null)).toEqual(DEFAULT_DELIVERY_FEE_CONFIG);
    expect(deliveryFeeConfigFromRow({})).toEqual(DEFAULT_DELIVERY_FEE_CONFIG);
    expect(deliveryFeeConfigFromRow({ delivery_flat_upto_2_km: '-5', delivery_per_km_above_2: '12' })).toEqual(DEFAULT_DELIVERY_FEE_CONFIG);
    expect(deliveryFeeConfigFromRow({ delivery_flat_upto_2_km: '20', delivery_per_km_above_2: '9' })).toEqual(DEFAULT_DELIVERY_FEE_CONFIG);
    expect(deliveryFeeConfigFromRow({ delivery_flat_upto_2_km: null, delivery_per_km_above_2: '' })).toEqual(DEFAULT_DELIVERY_FEE_CONFIG);
  });
});
