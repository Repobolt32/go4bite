import { logger } from '@/lib/logger';

/**
 * One owner-set delivery charge shared by the customer bill and the rider
 * payout (ticket #68). Let d = distance in km:
 *   d <= 2 -> flatUpTo2Km
 *   d >  2 -> Math.round(d * perKmAbove2)
 * Only the money is rounded; the distance never is.
 */
export interface DeliveryFeeConfig {
  flatUpTo2Km: number;
  perKmAbove2: number;
}

const FLAT_UPTO_KM = 2;
const MAX_FLAT_FEE = 10000;
const MAX_PER_KM_RATE = 1000;

function envNumber(name: string, fallback: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > max) {
    logger.warn(`[deliveryFee] invalid ${name}="${raw}", falling back to default ${fallback}`);
    return fallback;
  }
  return parsed;
}

export const DEFAULT_DELIVERY_FEE_CONFIG: DeliveryFeeConfig = {
  flatUpTo2Km: envNumber('DELIVERY_FLAT_UPTO_2KM', 20, MAX_FLAT_FEE),
  perKmAbove2: envNumber('DELIVERY_PER_KM_ABOVE_2', 12, MAX_PER_KM_RATE),
};

function pick(rowValue: unknown, fallback: number): number {
  if (rowValue === null || rowValue === undefined || rowValue === '') return fallback;
  const n = Number(rowValue);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function calculateDeliveryFee(
  distanceKm: number,
  config: DeliveryFeeConfig = DEFAULT_DELIVERY_FEE_CONFIG,
): number {
  if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new RangeError(`Invalid delivery distance: ${distanceKm}. Distance must be a non-negative finite number.`);
  }
  if (distanceKm <= FLAT_UPTO_KM) return config.flatUpTo2Km;
  return Math.round(distanceKm * config.perKmAbove2);
}

export function validateDeliveryFeeConfig(config: DeliveryFeeConfig): string | null {
  if (!Number.isFinite(config.flatUpTo2Km) || config.flatUpTo2Km <= 0 || config.flatUpTo2Km > MAX_FLAT_FEE) {
    return 'Flat charge up to 2 km must be greater than ₹0 and at most ₹10,000.';
  }
  if (!Number.isFinite(config.perKmAbove2) || config.perKmAbove2 <= 0 || config.perKmAbove2 > MAX_PER_KM_RATE) {
    return 'Per-km rate above 2 km must be greater than ₹0 and at most ₹1,000.';
  }
  if (FLAT_UPTO_KM * config.perKmAbove2 < config.flatUpTo2Km) {
    const minRate = Math.ceil((config.flatUpTo2Km / FLAT_UPTO_KM) * 100) / 100;
    return `Per-km rate must be at least ₹${minRate}/km so a trip just over 2 km never pays less than the flat charge.`;
  }
  return null;
}

export function deliveryFeeConfigFromRow(
  row: Record<string, unknown> | null | undefined,
): DeliveryFeeConfig {
  if (!row) return { ...DEFAULT_DELIVERY_FEE_CONFIG };
  return {
    flatUpTo2Km: pick(row.delivery_flat_upto_2_km, DEFAULT_DELIVERY_FEE_CONFIG.flatUpTo2Km),
    perKmAbove2: pick(row.delivery_per_km_above_2, DEFAULT_DELIVERY_FEE_CONFIG.perKmAbove2),
  };
}
