import {
  calculateDeliveryFee,
  DEFAULT_DELIVERY_FEE_CONFIG,
  deliveryFeeConfigFromRow,
  validateDeliveryFeeConfig,
  type DeliveryFeeConfig,
} from '@/lib/deliveryFee';

/**
 * Ticket #68: there is one delivery charge. The rider earns exactly the
 * calculated charge the customer is billed (before owner-funded offer
 * discounts), so rider pay uses the same config and formula as the customer
 * fee — never a second slab table.
 */
export type RiderPayoutConfig = DeliveryFeeConfig;

export const DEFAULT_RIDER_PAYOUT: RiderPayoutConfig = DEFAULT_DELIVERY_FEE_CONFIG;

export function calculateRiderPayout(
  distanceKm: number,
  config: RiderPayoutConfig = DEFAULT_RIDER_PAYOUT,
): number {
  return calculateDeliveryFee(distanceKm, config);
}

export function validateRiderPayoutConfig(config: RiderPayoutConfig): string | null {
  return validateDeliveryFeeConfig(config);
}

export interface SettlementReturnRow { status?: string | null; return_leg_earning?: number | null; penalty_amount?: number | null; }

export interface UnappliedPenaltyRow { penalty_amount?: number | null; }

export interface SettlementBreakdown {
  deliveredEarnings: number;
  cancelledLegEarnings: number;
  returnLegEarnings: number;
  penaltyTotal: number;
  netTotal: number;
}

export function computeSettlementBreakdown(
  delivered: Array<{ rider_earning?: number | null; distance_km?: number | null }>,
  cancelledAfterPickup: Array<{ rider_earning?: number | null }> = [],
  returns: SettlementReturnRow[] = [],
  payoutConfig: RiderPayoutConfig = DEFAULT_RIDER_PAYOUT,
): SettlementBreakdown {
  let deliveredEarnings = 0;
  for (const o of delivered) {
    deliveredEarnings +=
      o.rider_earning ?? (o.distance_km != null ? calculateRiderPayout(o.distance_km, payoutConfig) : 0);
  }

  const cancelledLegEarnings = cancelledAfterPickup.reduce(
    (sum, o) => sum + Number(o.rider_earning ?? 0),
    0,
  );

  let returnLegEarnings = 0;
  let penaltyTotal = 0;
  for (const r of returns) {
    if (r.status === 'returned') returnLegEarnings += Number(r.return_leg_earning ?? 0);
    penaltyTotal += Number(r.penalty_amount ?? 0);
  }

  return {
    deliveredEarnings,
    cancelledLegEarnings,
    returnLegEarnings,
    penaltyTotal,
    netTotal: deliveredEarnings + cancelledLegEarnings + returnLegEarnings - penaltyTotal,
  };
}

export function hasSettlementActivity(
  delivered: ReadonlyArray<{ rider_earning?: number | null; distance_km?: number | null }>,
  cancelledAfterPickup: ReadonlyArray<{ rider_earning?: number | null }> = [],
  returns: ReadonlyArray<SettlementReturnRow> = [],
  unappliedPenalties: ReadonlyArray<UnappliedPenaltyRow> = [],
): boolean {
  if (delivered.length > 0) return true;
  if (cancelledAfterPickup.some((o) => Number(o.rider_earning ?? 0) !== 0)) return true;
  if (returns.some((r) => r.status === 'returned' && Number(r.return_leg_earning ?? 0) !== 0)) return true;
  // Penalties are rider-wide, not week-scoped: a penalty-only week (even with
  // zero deliveries) is settleable so the debt can be recorded.
  return unappliedPenalties.some((p) => Number(p.penalty_amount ?? 0) > 0);
}

export function payoutConfigFromRow(
  row: Record<string, unknown> | null | undefined,
): RiderPayoutConfig {
  return deliveryFeeConfigFromRow(row);
}
