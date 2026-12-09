import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), log: vi.fn() },
}));

import { logger } from '@/lib/logger';
import {
  calculateDeliveryFee,
  validateDeliveryFeeConfig,
  deliveryFeeConfigFromRow,
  DEFAULT_DELIVERY_FEE_CONFIG,
  type DeliveryFeeConfig,
} from '@/lib/deliveryFee';

describe('calculateDeliveryFee (ticket #68 locked formula)', () => {
  it('charges the flat amount at and below 2 km', () => {
    expect(calculateDeliveryFee(0)).toBe(20);
    expect(calculateDeliveryFee(1.5)).toBe(20);
    expect(calculateDeliveryFee(2)).toBe(20);
  });

  it('charges round(distance × rate) above 2 km', () => {
    expect(calculateDeliveryFee(2.01)).toBe(24); // round(24.12)
    expect(calculateDeliveryFee(2.5)).toBe(30); // round(30)
    expect(calculateDeliveryFee(3.3)).toBe(40); // worked example: round(39.6)
    expect(calculateDeliveryFee(5)).toBe(60);
    expect(calculateDeliveryFee(210)).toBe(2520);
  });

  it('rounds the money only — never the distance', () => {
    // ceil(2.01) * 12 would be 36; the locked formula must use 2.01 km.
    expect(calculateDeliveryFee(2.01)).toBe(24);
    // ceil(5.53) * 12 would be 72; round(5.53 * 12) = 66.
    expect(calculateDeliveryFee(5.53)).toBe(66);
    const cfg: DeliveryFeeConfig = { flatUpTo2Km: 10, perKmAbove2: 7 };
    // ceil(2.6) * 7 = 21, round(2.6 * 7) = round(18.2) = 18.
    expect(calculateDeliveryFee(2.6, cfg)).toBe(18);
  });

  it('uses an injected config end to end', () => {
    const cfg: DeliveryFeeConfig = { flatUpTo2Km: 18, perKmAbove2: 9 };
    expect(calculateDeliveryFee(1, cfg)).toBe(18);
    expect(calculateDeliveryFee(2, cfg)).toBe(18);
    expect(calculateDeliveryFee(2.5, cfg)).toBe(23); // round(22.5) = 23
    expect(calculateDeliveryFee(5.53, cfg)).toBe(50); // round(49.77)
  });

  it('throws RangeError for non-finite or negative distances (HUNT-M09 parity)', () => {
    expect(() => calculateDeliveryFee(-1)).toThrow(RangeError);
    expect(() => calculateDeliveryFee(Number.NaN)).toThrow(RangeError);
    expect(() => calculateDeliveryFee(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe('validateDeliveryFeeConfig (ticket #68 constraints)', () => {
  it('accepts the default 20/12 pair', () => {
    expect(validateDeliveryFeeConfig(DEFAULT_DELIVERY_FEE_CONFIG)).toBeNull();
  });

  it('requires both values to be positive and within bounds', () => {
    expect(validateDeliveryFeeConfig({ flatUpTo2Km: 0, perKmAbove2: 12 })).toMatch(/Flat charge/i);
    expect(validateDeliveryFeeConfig({ flatUpTo2Km: -5, perKmAbove2: 12 })).toMatch(/Flat charge/i);
    expect(validateDeliveryFeeConfig({ flatUpTo2Km: 10001, perKmAbove2: 12 })).toMatch(/Flat charge/i);
    expect(validateDeliveryFeeConfig({ flatUpTo2Km: 20, perKmAbove2: 0 })).toMatch(/Per-km rate/i);
    expect(validateDeliveryFeeConfig({ flatUpTo2Km: 20, perKmAbove2: -1 })).toMatch(/Per-km rate/i);
    expect(validateDeliveryFeeConfig({ flatUpTo2Km: 20, perKmAbove2: 1001 })).toMatch(/Per-km rate/i);
    expect(validateDeliveryFeeConfig({ flatUpTo2Km: Number.NaN, perKmAbove2: 12 })).toBeTruthy();
  });

  it('rejects a rate that would drop the charge just past 2 km', () => {
    // 2 × 9 = 18 < 20: the 2.01 km charge would undercut the flat charge.
    const err = validateDeliveryFeeConfig({ flatUpTo2Km: 20, perKmAbove2: 9 });
    expect(err).toContain('at least ₹10/km');
    expect(validateDeliveryFeeConfig({ flatUpTo2Km: 20, perKmAbove2: 10 })).toBeNull();
    expect(validateDeliveryFeeConfig({ flatUpTo2Km: 25, perKmAbove2: 12.5 })).toBeNull();
  });
});

describe('deliveryFeeConfigFromRow', () => {
  it('maps the two unified DB columns to config', () => {
    const row = { delivery_flat_upto_2_km: '40', delivery_per_km_above_2: '9' };
    expect(deliveryFeeConfigFromRow(row)).toEqual({ flatUpTo2Km: 40, perKmAbove2: 9 });
  });

  it('no longer reads the legacy slab/payout columns', () => {
    const legacy = {
      delivery_fee_upto_2_km: '30',
      delivery_fee_upto_3_km: '35',
      delivery_fee_upto_5_km: '45',
      delivery_fee_after_5_base: '15',
      delivery_fee_after_5_per_km: '7',
      rider_pay_up_to_2_km: 30,
      rider_pay_up_to_3_5_km: 40,
      rider_pay_per_km: 12,
    };
    expect(deliveryFeeConfigFromRow(legacy)).toEqual(DEFAULT_DELIVERY_FEE_CONFIG);
  });

  it('falls back per-field to defaults for null/missing/zero/negative values', () => {
    expect(deliveryFeeConfigFromRow(null)).toEqual(DEFAULT_DELIVERY_FEE_CONFIG);
    expect(deliveryFeeConfigFromRow({ delivery_flat_upto_2_km: '40' })).toEqual({
      ...DEFAULT_DELIVERY_FEE_CONFIG,
      flatUpTo2Km: 40,
    });
    expect(deliveryFeeConfigFromRow({ delivery_flat_upto_2_km: '0' })).toEqual(DEFAULT_DELIVERY_FEE_CONFIG);
    expect(deliveryFeeConfigFromRow({ delivery_flat_upto_2_km: '-5' })).toEqual(DEFAULT_DELIVERY_FEE_CONFIG);
    expect(deliveryFeeConfigFromRow({ delivery_flat_upto_2_km: null })).toEqual(DEFAULT_DELIVERY_FEE_CONFIG);
    expect(deliveryFeeConfigFromRow({ delivery_flat_upto_2_km: '' })).toEqual(DEFAULT_DELIVERY_FEE_CONFIG);
  });
});

const ORIGINAL_ENV = { ...process.env };

describe('delivery fee env configuration', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('falls back to neutral defaults (₹20 / ₹12) when env is unset', async () => {
    delete process.env.DELIVERY_FLAT_UPTO_2KM;
    delete process.env.DELIVERY_PER_KM_ABOVE_2;
    vi.resetModules();
    const mod = await import('@/lib/deliveryFee');
    expect(mod.DEFAULT_DELIVERY_FEE_CONFIG).toEqual({ flatUpTo2Km: 20, perKmAbove2: 12 });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reads overrides from env', async () => {
    process.env.DELIVERY_FLAT_UPTO_2KM = '40';
    process.env.DELIVERY_PER_KM_ABOVE_2 = '9.5';
    vi.resetModules();
    const mod = await import('@/lib/deliveryFee');
    expect(mod.DEFAULT_DELIVERY_FEE_CONFIG).toEqual({ flatUpTo2Km: 40, perKmAbove2: 9.5 });
  });

  it('warns and uses defaults for invalid env values', async () => {
    process.env.DELIVERY_PER_KM_ABOVE_2 = 'not-a-number';
    vi.resetModules();
    const mod = await import('@/lib/deliveryFee');
    expect(mod.DEFAULT_DELIVERY_FEE_CONFIG.perKmAbove2).toBe(12);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('DELIVERY_PER_KM_ABOVE_2'),
    );
  });
});
