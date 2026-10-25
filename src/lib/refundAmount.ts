import { toPaise } from '@/lib/billMath';

export interface RefundAmountInput {
  /** Stage-computed refund stored on the order, in rupees. Null/0 means "not recorded". */
  storedRefundRupees: number | null | undefined;
  /** Original captured amount from the provider, in paise. */
  paymentAmountPaise: number;
  /** Amount the provider already refunded, in paise. */
  alreadyRefundedPaise?: number | null;
}

/**
 * Resolve how much to refund, in paise.
 *
 * - With a recorded cancellation amount: refund the smaller of the recorded
 *   entitlement (minus anything already refunded) and the captured residual.
 * - Without one (legacy rows, non-cancellation refunds): refund the residual.
 */
export function resolveRefundAmountPaise(input: RefundAmountInput): number {
  const paymentAmount = Number(input.paymentAmountPaise);
  const alreadyRefunded = Math.max(0, Number(input.alreadyRefundedPaise ?? 0));
  if (!Number.isFinite(paymentAmount) || !Number.isFinite(alreadyRefunded)) return 0;

  const residual = Math.max(0, Math.round(paymentAmount) - Math.round(alreadyRefunded));
  const stored = Number(input.storedRefundRupees);
  if (!Number.isFinite(stored) || stored <= 0) return residual;

  const entitlement = toPaise(stored);
  if (!Number.isFinite(entitlement) || entitlement <= 0) return residual;

  const remainingEntitlement = Math.max(0, entitlement - Math.round(alreadyRefunded));
  return Math.min(residual, remainingEntitlement);
}
