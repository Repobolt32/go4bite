import {
  calculateDeliveryFee,
  calculateRiderEarning,
  DEAD_MILES_PER_KM,
} from '@/lib/pricing';

/**
 * Shared trip pricing for both combine paths (combineAndDispatch + combineHeldPair).
 * Solo earnings come from stored solo legs; the trip earns both delivery fees
 * plus dead miles for the WHOLE trip distance. DRY: a single formula, one place.
 *
 * Lives here (not in ownerActions.ts) because 'use server' modules may only
 * export async functions — a sync export breaks the production build.
 */
export function priceTrip(distA: number, distB: number, tripKm: number) {
  const feeA = calculateDeliveryFee(distA);
  const feeB = calculateDeliveryFee(distB);
  const tripDeadMiles = Math.ceil(tripKm) * DEAD_MILES_PER_KM;
  const tripEarning = feeA + feeB + tripDeadMiles;
  const ownerSaving =
    calculateRiderEarning(distA) + calculateRiderEarning(distB) - tripEarning;
  return { feeA, feeB, tripDeadMiles, tripEarning, ownerSaving };
}
