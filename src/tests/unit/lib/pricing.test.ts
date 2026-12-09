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
  describe('calculateDeliveryFee (ticket #68 unified charge)', () => {
    it('returns the flat charge for distance <= 2 km', () => {
      expect(calculateDeliveryFee(1.5)).toBe(DELIVERY_FLAT_UPTO_2KM);
      expect(calculateDeliveryFee(2)).toBe(DELIVERY_FLAT_UPTO_2KM);
      expect(DELIVERY_FLAT_UPTO_2KM).toBe(20);
    });

    it('returns round(distance × per-km rate) above 2 km', () => {
      expect(calculateDeliveryFee(2.01)).toBe(24);
      expect(calculateDeliveryFee(2.5)).toBe(Math.round(2.5 * DELIVERY_PER_KM_ABOVE_2));
      expect(calculateDeliveryFee(3.3)).toBe(40);
      expect(calculateDeliveryFee(5)).toBe(60);
      expect(DELIVERY_PER_KM_ABOVE_2).toBe(12);
    });

    it('rounds money, never distance', () => {
      // ceil(5.53) × 12 = 72; the locked formula keeps 5.53 km.
      expect(calculateDeliveryFee(5.53)).toBe(Math.round(5.53 * 12));
      expect(calculateDeliveryFee(5.53)).toBe(66);
    });

    it('HUNT-M09: throws RangeError for negative distance or NaN/Infinity', () => {
      expect(() => calculateDeliveryFee(-5)).toThrow(RangeError);
      expect(() => calculateDeliveryFee(-0.01)).toThrow(RangeError);
      expect(() => calculateDeliveryFee(NaN)).toThrow(RangeError);
      expect(() => calculateDeliveryFee(Infinity)).toThrow(RangeError);
      expect(() => calculateDeliveryFee(-Infinity)).toThrow(RangeError);
    });
  });

  describe('worked and edge cases', () => {
    it('charges 3.3 km at ₹40 (locked worked example)', () => {
      expect(calculateDeliveryFee(3.3)).toBe(40);
    });

    it('handles exactly 0 km gracefully', () => {
      expect(calculateDeliveryFee(0)).toBe(20);
    });

    it('handles boundary transition values correctly', () => {
      expect(calculateDeliveryFee(2)).toBe(20);
      expect(calculateDeliveryFee(2.0001)).toBe(24);
      expect(calculateDeliveryFee(2.01)).toBe(24);
      expect(calculateDeliveryFee(2.08)).toBe(25); // round(24.96)
    });

    it('handles extreme huge distances', () => {
      expect(calculateDeliveryFee(1000)).toBe(12000);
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

  it('falls back to neutral defaults when env is unset', async () => {
    delete process.env.DELIVERY_FLAT_UPTO_2KM;
    delete process.env.DELIVERY_PER_KM_ABOVE_2;
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.DELIVERY_FLAT_UPTO_2KM).toBe(20);
    expect(mod.DELIVERY_PER_KM_ABOVE_2).toBe(12);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reads overrides from env', async () => {
    process.env.DELIVERY_FLAT_UPTO_2KM = '40';
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.DELIVERY_FLAT_UPTO_2KM).toBe(40);
  });

  it('warns and uses default for invalid env values', async () => {
    process.env.DELIVERY_PER_KM_ABOVE_2 = 'not-a-number';
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.DELIVERY_PER_KM_ABOVE_2).toBe(12);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('DELIVERY_PER_KM_ABOVE_2'),
    );
  });
});
