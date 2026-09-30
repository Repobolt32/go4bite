import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), log: vi.fn() },
}));

import { logger } from '@/lib/logger';
import {
  calculateDeliveryFee,
  calculateRiderEarning,
  calculateNightlyBonus,
  calculateEarningBreakdown,
  calculateBonusProgress,
  DELIVERY_FEE_SLABS,
  AFTER_5KM_BASE,
  AFTER_5KM_PER_KM,
  DEAD_MILES_PER_KM,
  BONUS_6_ORDERS,
  BONUS_10_ORDERS,
} from '@/lib/pricing';

describe('pricing utility logic', () => {
  describe('calculateDeliveryFee', () => {
    it('should return ₹30 delivery fee for distance <= 2km', () => {
      const fee = calculateDeliveryFee(1.5);
      expect(fee).toBe(DELIVERY_FEE_SLABS.UPTO_2KM);
    });

    it('should return ₹35 delivery fee for distance between 2km and 3km', () => {
      const fee = calculateDeliveryFee(2.5);
      expect(fee).toBe(DELIVERY_FEE_SLABS.UPTO_3KM);
    });

    it('should return ₹45 delivery fee for distance between 3km and 5km', () => {
      const fee = calculateDeliveryFee(4.8);
      expect(fee).toBe(DELIVERY_FEE_SLABS.UPTO_5KM);
    });

    it('should return slab fee exactly at boundary limits', () => {
      expect(calculateDeliveryFee(2)).toBe(DELIVERY_FEE_SLABS.UPTO_2KM);
      expect(calculateDeliveryFee(3)).toBe(DELIVERY_FEE_SLABS.UPTO_3KM);
      expect(calculateDeliveryFee(5)).toBe(DELIVERY_FEE_SLABS.UPTO_5KM);
    });

    it('should calculate per-km delivery fee dynamically for distance > 5km', () => {
      const distance = 7.2;
      const fee = calculateDeliveryFee(distance);
      // fee(7.2km)=15 + ceil(7.2)*7 = 15+56 = 71 per canonical doc docs/rider_earning.md:105
      expect(fee).toBe(AFTER_5KM_BASE + Math.ceil(distance) * AFTER_5KM_PER_KM);
      expect(fee).toBe(71);
    });

    it('HUNT-M09: should throw RangeError for negative distance or NaN/Infinity', () => {
      expect(() => calculateDeliveryFee(-5)).toThrow(RangeError);
      expect(() => calculateDeliveryFee(-0.01)).toThrow(RangeError);
      expect(() => calculateDeliveryFee(NaN)).toThrow(RangeError);
      expect(() => calculateDeliveryFee(Infinity)).toThrow(RangeError);
      expect(() => calculateDeliveryFee(-Infinity)).toThrow(RangeError);
    });
  });

  describe('calculateRiderEarning', () => {
    it('should calculate rider earning with slab delivery fee + dead miles for distance <= 5km', () => {
      const earning = calculateRiderEarning(2.5);
      expect(earning).toBe(35 + Math.ceil(2.5) * DEAD_MILES_PER_KM);
      expect(earning).toBe(41);
    });

    it('should calculate rider earning with per-km delivery fee + dead miles for distance > 5km', () => {
      const earning = calculateRiderEarning(7.2);
      // earning(7.2km)=71 + ceil(7.2)*2 = 71+16 = 87 per canonical doc (fee 71 + dead miles)
      expect(earning).toBe(87);
    });

    // Phase 0: solo-only earning. Dead miles are always included; the old
    // isBatchedNonFinal flag was removed with the auto-batch block.
    it('should always include dead miles (solo-only, no batch flag)', () => {
      const earning = calculateRiderEarning(2.5);
      expect(earning).toBe(35 + Math.ceil(2.5) * DEAD_MILES_PER_KM);
      expect(earning).toBe(41);
    });
  });

  describe('calculateNightlyBonus', () => {
    it('should return ₹0 bonus for completing under 6 orders', () => {
      expect(calculateNightlyBonus(0)).toBe(0);
      expect(calculateNightlyBonus(5)).toBe(0);
    });

    it('should return ₹100 bonus for completing between 6 and 9 orders', () => {
      expect(calculateNightlyBonus(6)).toBe(BONUS_6_ORDERS);
      expect(calculateNightlyBonus(9)).toBe(BONUS_6_ORDERS);
    });

    it('should return ₹200 bonus for completing 10 or more orders', () => {
      expect(calculateNightlyBonus(10)).toBe(BONUS_10_ORDERS);
      expect(calculateNightlyBonus(15)).toBe(BONUS_10_ORDERS);
    });
  });

  describe('specific user requested cases (5km, 7km, 210km)', () => {
    it('should correctly calculate delivery fee and earning for 5km', () => {
      expect(calculateDeliveryFee(5)).toBe(45);
      expect(calculateRiderEarning(5)).toBe(55);
    });

    it('should correctly calculate delivery fee and earning for 7km', () => {
      // fee(7km)=15 + ceil(7)*7 = 15+49 = 64 per canonical doc; earning=64 + ceil(7)*2 = 64+14 = 78
      expect(calculateDeliveryFee(7)).toBe(64);
      expect(calculateRiderEarning(7)).toBe(78);
    });

    it('should correctly calculate delivery fee and earning for 210km', () => {
      // fee(210km)=15 + 210*7 = 1485 per canonical doc; earning=1485 + 210*2 = 1485+420 = 1905
      expect(calculateDeliveryFee(210)).toBe(1485);
      expect(calculateRiderEarning(210)).toBe(1905);
    });
  });

  describe('edge cases', () => {
    it('should handle exactly 0km distance gracefully', () => {
      expect(calculateDeliveryFee(0)).toBe(30);
      expect(calculateRiderEarning(0)).toBe(30);
    });

    it('should handle boundary transition values correctly', () => {
      expect(calculateDeliveryFee(2)).toBe(30);
      expect(calculateDeliveryFee(2.0001)).toBe(35);
      expect(calculateDeliveryFee(3)).toBe(35);
      expect(calculateDeliveryFee(3.0001)).toBe(45);
      expect(calculateDeliveryFee(5)).toBe(45);
      // fee(5.0001km)=15 + ceil(5.0001)*7 = 15+6*7 = 57 per canonical doc — no ₹23 cliff vs 45 at 5km
      expect(calculateDeliveryFee(5.0001)).toBe(57);
      expect(calculateDeliveryFee(4.9999)).toBe(45);
    });

    it('should handle extreme huge distances', () => {
      const distance = 1000;
      // fee(1000km)=15 + ceil(1000)*7 = 15+7000 = 7015 per canonical doc; earning=7015 + 1000*2 = 9015
      expect(calculateDeliveryFee(distance)).toBe(15 + 1000 * 7);
      expect(calculateRiderEarning(distance)).toBe(7015 + 1000 * 2);
    });

    it('should return ₹0 bonus for negative orders', () => {
      expect(calculateNightlyBonus(-5)).toBe(0);
    });
  });

  describe('calculateEarningBreakdown', () => {
    it('should return total, deliveryFee, and pickupPay for 2.5km', () => {
      const result = calculateEarningBreakdown(2.5);
      expect(result.deliveryFee).toBe(35);
      expect(result.pickupPay).toBe(6);
      expect(result.total).toBe(41);
    });

    it('should return total, deliveryFee, and pickupPay for 7km', () => {
      const result = calculateEarningBreakdown(7);
      // fee(7km)=15 + 7*7 = 64 per canonical doc; pickupPay=ceil(7)*2=14; total=78
      expect(result.deliveryFee).toBe(64);
      expect(result.pickupPay).toBe(14);
      expect(result.total).toBe(78);
    });

    it('should handle 0km edge case', () => {
      const result = calculateEarningBreakdown(0);
      expect(result.deliveryFee).toBe(30);
      expect(result.pickupPay).toBe(0);
      expect(result.total).toBe(30);
    });
  });

  describe('calculateBonusProgress', () => {
    it('should target ₹100 milestone when under 6 deliveries', () => {
      const result = calculateBonusProgress(3);
      expect(result.currentBonus).toBe(0);
      expect(result.nextMilestone).toBe(6);
      expect(result.deliveriesUntilNext).toBe(3);
      expect(result.progress).toBeCloseTo(0.5);
      expect(result.milestoneLabel).toContain('3 more');
    });

    it('should show ₹100 earned and target ₹200 at 6 deliveries', () => {
      const result = calculateBonusProgress(6);
      expect(result.currentBonus).toBe(100);
      expect(result.nextMilestone).toBe(10);
      expect(result.deliveriesUntilNext).toBe(4);
      expect(result.progress).toBeCloseTo(0);
    });

    it('should show partial progress toward ₹200 at 8 deliveries', () => {
      const result = calculateBonusProgress(8);
      expect(result.currentBonus).toBe(100);
      expect(result.nextMilestone).toBe(10);
      expect(result.deliveriesUntilNext).toBe(2);
      expect(result.progress).toBeCloseTo(0.5);
    });

    it('should show max achieved at 10+ deliveries', () => {
      const result = calculateBonusProgress(12);
      expect(result.currentBonus).toBe(200);
      expect(result.nextMilestone).toBeNull();
      expect(result.deliveriesUntilNext).toBe(0);
      expect(result.progress).toBe(1);
      expect(result.milestoneLabel).toContain('achieved');
    });

    it('should handle 0 deliveries', () => {
      const result = calculateBonusProgress(0);
      expect(result.currentBonus).toBe(0);
      expect(result.nextMilestone).toBe(6);
      expect(result.deliveriesUntilNext).toBe(6);
      expect(result.progress).toBeCloseTo(0);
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

  it('falls back to current defaults when env is unset', async () => {
    delete process.env.DELIVERY_FEE_UPTO_2KM;
    delete process.env.DELIVERY_FEE_UPTO_3KM;
    delete process.env.DELIVERY_FEE_UPTO_5KM;
    delete process.env.AFTER_5KM_BASE;
    delete process.env.AFTER_5KM_PER_KM;
    delete process.env.DEAD_MILES_PER_KM;
    delete process.env.BONUS_6_ORDERS;
    delete process.env.BONUS_10_ORDERS;
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.DELIVERY_FEE_SLABS).toEqual({ UPTO_2KM: 30, UPTO_3KM: 35, UPTO_5KM: 45 });
    expect(mod.AFTER_5KM_BASE).toBe(15);
    expect(mod.AFTER_5KM_PER_KM).toBe(7);
    expect(mod.DEAD_MILES_PER_KM).toBe(2);
    expect(mod.BONUS_6_ORDERS).toBe(100);
    expect(mod.BONUS_10_ORDERS).toBe(200);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reads overrides from env', async () => {
    process.env.DELIVERY_FEE_UPTO_2KM = '40';
    process.env.BONUS_6_ORDERS = '150';
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.DELIVERY_FEE_SLABS.UPTO_2KM).toBe(40);
    expect(mod.BONUS_6_ORDERS).toBe(150);
  });

  it('warns and uses default for invalid env values', async () => {
    process.env.AFTER_5KM_BASE = 'not-a-number';
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.AFTER_5KM_BASE).toBe(15);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('AFTER_5KM_BASE'),
    );
  });
});
