import { logger } from '@/lib/logger';

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed < 0) {
    logger.warn(
      `[pricing] invalid ${name}="${raw}", falling back to default ${fallback}`,
    );
    return fallback;
  }
  return parsed;
}

export const DELIVERY_FEE_SLABS = {
  UPTO_2KM: envInt('DELIVERY_FEE_UPTO_2KM', 30),
  UPTO_3KM: envInt('DELIVERY_FEE_UPTO_3KM', 35),
  UPTO_5KM: envInt('DELIVERY_FEE_UPTO_5KM', 45),
} as const;
export const AFTER_5KM_BASE = envInt('AFTER_5KM_BASE', 15);
export const AFTER_5KM_PER_KM = envInt('AFTER_5KM_PER_KM', 7);
export const DEAD_MILES_PER_KM = envInt('DEAD_MILES_PER_KM', 2);
export const BONUS_6_ORDERS = envInt('BONUS_6_ORDERS', 100);
export const BONUS_10_ORDERS = envInt('BONUS_10_ORDERS', 200);

export function calculateDeliveryFee(distanceKm: number): number {
  if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new RangeError(`Invalid delivery distance: ${distanceKm}. Distance must be a non-negative finite number.`);
  }
  if (distanceKm <= 2) return DELIVERY_FEE_SLABS.UPTO_2KM;
  if (distanceKm <= 3) return DELIVERY_FEE_SLABS.UPTO_3KM;
  if (distanceKm <= 5) return DELIVERY_FEE_SLABS.UPTO_5KM;
  return AFTER_5KM_BASE + Math.ceil(distanceKm - 5) * AFTER_5KM_PER_KM;
}

export function calculateRiderEarning(distanceKm: number): number {
  const deliveryFee = calculateDeliveryFee(distanceKm);
  const deadMiles = Math.ceil(distanceKm) * DEAD_MILES_PER_KM;
  return deliveryFee + deadMiles;
}

export function calculateNightlyBonus(ordersCompleted: number): number {
  if (ordersCompleted >= 10) return BONUS_10_ORDERS;
  if (ordersCompleted >= 6) return BONUS_6_ORDERS;
  return 0;
}

export function calculateEarningBreakdown(distanceKm: number): {
  total: number;
  deliveryFee: number;
  pickupPay: number;
} {
  const deliveryFee = calculateDeliveryFee(distanceKm);
  const pickupPay = Math.ceil(distanceKm) * DEAD_MILES_PER_KM;
  return { total: deliveryFee + pickupPay, deliveryFee, pickupPay };
}

export function calculateBonusProgress(todayDeliveries: number): {
  currentBonus: number;
  nextMilestone: 6 | 10 | null;
  deliveriesUntilNext: number;
  progress: number;
  milestoneLabel: string;
} {
  if (todayDeliveries >= 10) {
    return {
      currentBonus: BONUS_10_ORDERS,
      nextMilestone: null,
      deliveriesUntilNext: 0,
      progress: 1,
      milestoneLabel: `₹${BONUS_10_ORDERS} bonus achieved! 🏆`,
    };
  }
  if (todayDeliveries >= 6) {
    const remaining = 10 - todayDeliveries;
    return {
      currentBonus: BONUS_6_ORDERS,
      nextMilestone: 10,
      deliveriesUntilNext: remaining,
      progress: (todayDeliveries - 6) / 4,
      milestoneLabel: `₹${BONUS_6_ORDERS} earned! ₹${BONUS_10_ORDERS} in ${remaining} more`,
    };
  }
  const remaining = 6 - todayDeliveries;
  return {
    currentBonus: 0,
    nextMilestone: 6,
    deliveriesUntilNext: remaining,
    progress: todayDeliveries / 6,
    milestoneLabel: `₹${BONUS_6_ORDERS} bonus in ${remaining} more deliveries`,
  };
}
