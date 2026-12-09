import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), log: vi.fn() },
}));

import { logger } from '@/lib/logger';
import {
  calculateDeliveryFee,
  DELIVERY_FLAT_UPTO_2KM,
  DELIVERY_PER_KM_ABOVE_2,
} from '@/lib/pricing';

describe('pricing utility logic', () => {
  describe('calculateDeliveryFee', () => {
    it('should return flat charge (₹20) for distance <= 2km', () => {
      expect(calculateDeliveryFee(0)).toBe(DELIVERY_FLAT_UPTO_2KM);
      expect(calculateDeliveryFee(1.5)).toBe(DELIVERY_FLAT_UPTO_2KM);
      expect(calculateDeliveryFee(2)).toBe(DELIVERY_FLAT_UPTO_2KM);
    });

    it('should calculate Math.round(distance * rate) for distance > 2km without ceiling distance', () => {
      expect(calculateDeliveryFee(2.01)).toBe(24);
      expect(calculateDeliveryFee(2.1)).toBe(25);
      expect(calculateDeliveryFee(3.3)).toBe(40);
      expect(calculateDeliveryFee(5.01)).toBe(60);
      expect(calculateDeliveryFee(7.2)).toBe(86);
      expect(calculateDeliveryFee(210)).toBe(2520);
      expect(calculateDeliveryFee(1000)).toBe(1000 * DELIVERY_PER_KM_ABOVE_2);
    });

    it('HUNT-M09: should throw RangeError for negative distance or NaN/Infinity', () => {
      expect(() => calculateDeliveryFee(-5)).toThrow(RangeError);
      expect(() => calculateDeliveryFee(-0.01)).toThrow(RangeError);
      expect(() => calculateDeliveryFee(NaN)).toThrow(RangeError);
      expect(() => calculateDeliveryFee(Infinity)).toThrow(RangeError);
      expect(() => calculateDeliveryFee(-Infinity)).toThrow(RangeError);
    });
  });
});

const ORIGINAL_ENV = { ...process.env };

describe('pricing env configuration', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('falls back to defaults when env is unset', async () => {
    delete process.env.DELIVERY_FLAT_UPTO_2KM;
    delete process.env.DELIVERY_PER_KM_ABOVE_2;
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.DELIVERY_FLAT_UPTO_2KM).toBe(20);
    expect(mod.DELIVERY_PER_KM_ABOVE_2).toBe(12);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reads overrides from env', async () => {
    process.env.DELIVERY_FLAT_UPTO_2KM = '30';
    process.env.DELIVERY_PER_KM_ABOVE_2 = '15';
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.DELIVERY_FLAT_UPTO_2KM).toBe(30);
    expect(mod.DELIVERY_PER_KM_ABOVE_2).toBe(15);
  });

  it('warns and uses default for invalid env values', async () => {
    process.env.DELIVERY_FLAT_UPTO_2KM = 'not-a-number';
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.DELIVERY_FLAT_UPTO_2KM).toBe(20);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('DELIVERY_FLAT_UPTO_2KM'),
    );
  });
});
