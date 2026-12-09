import { logger } from '@/lib/logger';

export interface DeliveryFeeConfig {
  flatUpTo2Km: number;
  perKmAbove2: number;
}

const MAX_FLAT_FEE = 10000;
const MAX_PER_KM_RATE = 1000;

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed < min || parsed > max) {
    logger.warn(`[deliveryFee] invalid ${name}="${raw}", falling back to default ${fallback}`);
    return fallback;
  }
  return parsed;
}

function buildDefaultConfig(): DeliveryFeeConfig {
  const flatUpTo2Km = envInt('DELIVERY_FLAT_UPTO_2KM', 20, 1, MAX_FLAT_FEE);
  const perKmAbove2 = envInt('DELIVERY_PER_KM_ABOVE_2', 12, 1, MAX_PER_KM_RATE);
  if (2 * perKmAbove2 < flatUpTo2Km) {
    logger.warn(
      `[deliveryFee] env pair (${flatUpTo2Km}, ${perKmAbove2}) violates 2*rate >= flat; falling back to (20, 12)`,
    );
    return { flatUpTo2Km: 20, perKmAbove2: 12 };
  }
  return { flatUpTo2Km, perKmAbove2 };
}

export const DEFAULT_DELIVERY_FEE_CONFIG: DeliveryFeeConfig = buildDefaultConfig();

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
  if (distanceKm <= 2) return config.flatUpTo2Km;
  return Math.round(distanceKm * config.perKmAbove2);
}

export function validateDeliveryFeeConfig(config: DeliveryFeeConfig): string | null {
  if (!Number.isInteger(config.flatUpTo2Km) || config.flatUpTo2Km < 1 || config.flatUpTo2Km > MAX_FLAT_FEE) {
    return 'Flat charge up to 2 km must be a whole number between ₹1 and ₹10,000.';
  }
  if (!Number.isInteger(config.perKmAbove2) || config.perKmAbove2 < 1 || config.perKmAbove2 > MAX_PER_KM_RATE) {
    return 'Per-km rate above 2 km must be a whole number between ₹1 and ₹1,000.';
  }
  if (2 * config.perKmAbove2 < config.flatUpTo2Km) {
    const minRate = Math.ceil(config.flatUpTo2Km / 2);
    return `Per-km rate must be at least ₹${minRate}/km so the charge never drops above 2 km.`;
  }
  return null;
}

export function deliveryFeeConfigFromRow(
  row: Record<string, unknown> | null | undefined,
): DeliveryFeeConfig {
  if (!row) return { ...DEFAULT_DELIVERY_FEE_CONFIG };
  const candidate: DeliveryFeeConfig = {
    flatUpTo2Km: pick(row.delivery_flat_upto_2_km, DEFAULT_DELIVERY_FEE_CONFIG.flatUpTo2Km),
    perKmAbove2: pick(row.delivery_per_km_above_2, DEFAULT_DELIVERY_FEE_CONFIG.perKmAbove2),
  };
  return validateDeliveryFeeConfig(candidate) === null
    ? candidate
    : { ...DEFAULT_DELIVERY_FEE_CONFIG };
}
