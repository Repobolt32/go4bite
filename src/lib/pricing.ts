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

export function calculateDeliveryFee(distanceKm: number): number {
  if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new RangeError(`Invalid delivery distance: ${distanceKm}. Distance must be a non-negative finite number.`);
  }
  if (distanceKm <= 2) return DELIVERY_FEE_SLABS.UPTO_2KM;
  if (distanceKm <= 3) return DELIVERY_FEE_SLABS.UPTO_3KM;
  if (distanceKm <= 5) return DELIVERY_FEE_SLABS.UPTO_5KM;
  return AFTER_5KM_BASE + Math.ceil(distanceKm) * AFTER_5KM_PER_KM;
}
