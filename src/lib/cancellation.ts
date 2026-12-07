import { computeBillMath, round2 } from '@/lib/billMath';
import { envFloat, envInt } from '@/lib/envNumber';
import {
  isReleasedToOwner,
  resolveReleaseAnchorMs,
  type ReleaseWindowOrder,
} from '@/lib/releaseWindow';

export const CANCEL_FREE_WINDOW_SECONDS = envInt('CANCEL_FREE_WINDOW_SECONDS', 30);
export const CANCELLATION_FEE = envFloat('CANCELLATION_FEE', 0);
export const RETURN_FORCE_CLOSE_MINUTES = envInt('RETURN_FORCE_CLOSE_MINUTES', 20);

/** Stable server refusal when an owner accepts inside the release window. */
export const ORDER_NOT_RELEASED_ERROR =
  'Order is still inside the customer free-cancel window — accept it after the window ends.';

export type CancelStage = 0 | 1 | 2 | 3;

export interface CancelStageInput {
  orderStatus: string | null;
  riderId: string | null;
  createdAt: string | null;
  /** Payment capture time — anchors the window for online orders. */
  paidAt?: string | null;
  /** COD orders are anchored on creation, never on a later payment stamp. */
  paymentMethod?: string | null;
}

export function resolveCancelStage(o: CancelStageInput, nowMs: number = Date.now()): CancelStage {
  if (o.orderStatus === 'out_for_delivery') return 3;
  const anchorMs = resolveReleaseAnchorMs({
    payment_method: o.paymentMethod ?? null,
    paid_at: o.paidAt ?? null,
    created_at: o.createdAt,
  });
  // Boundary is shared with the release predicate: at exactly 30.0 s the
  // window is over, so the order is released and no longer stage 0.
  if (anchorMs !== null && nowMs - anchorMs < CANCEL_FREE_WINDOW_SECONDS * 1000) return 0;
  if (o.riderId) return 2;
  return 1;
}

/** Server-side convenience wrapper around the shared release predicate. */
export function isReleasedForOwner(
  order: ReleaseWindowOrder,
  nowMs: number = Date.now(),
): boolean {
  return isReleasedToOwner(order, CANCEL_FREE_WINDOW_SECONDS, nowMs);
}

/** Hide confirmed orders still inside the customer free-cancel window. */
export function filterReleasedForOwner<T extends ReleaseWindowOrder>(
  orders: T[],
  nowMs: number = Date.now(),
): T[] {
  return orders.filter((order) => isReleasedForOwner(order, nowMs));
}

export interface CancellationRefundInput {
  stage: CancelStage;
  itemsSubtotal: number;
  discountAmount?: number;
  deliveryFee?: number;
  totalAmount: number;
  taxEnabled: boolean;
  gstRate?: number;
  fee?: number | null;
  taxMode?: 'exclusive' | 'inclusive';
}

export interface CancellationRefund {
  refundAmount: number;
  keptDeliveryFee: number;
  foodGst: number;
  /** Flat fee retained by the restaurant for this cancellation (0 at stage 0). */
  cancellationFee: number;
}

/** Display-ready refund breakdown for the customer's pre-cancel confirmation. */
export interface CancelRefundPreview extends CancellationRefund {
  stage: CancelStage;
  totalAmount: number;
  /**
   * Provider gateway fee (MDR plus tax) retained from the refund, in rupees.
   * Display-only: execution deducts it; the stored entitlement stays gross.
   */
  gatewayFee: number;
  /** Itemised bill lines for the cancel sheet (populated by getCancelPreview). */
  itemsSubtotal?: number;
  discountAmount?: number;
  deliveryFee?: number;
  taxEnabled?: boolean;
  taxRate?: number;
}

export function computeCancellationRefund(input: CancellationRefundInput): CancellationRefund {
  const total = Math.max(0, round2(input.totalAmount));
  const rawFee = input.fee ?? CANCELLATION_FEE;
  const configuredFee = Number.isFinite(rawFee) ? Math.max(0, round2(rawFee)) : 0;
  const appliedFee = round2(Math.min(configuredFee, total));
  const afterFee = Math.max(0, round2(total - appliedFee));
  const delivery = Math.max(0, round2(input.deliveryFee ?? 0));
  const taxMode = input.taxMode ?? 'inclusive';

  let foodGst = 0;
  if (taxMode === 'exclusive') {
    const bill = computeBillMath({
      itemsSubtotal: input.itemsSubtotal,
      discountAmount: input.discountAmount,
      deliveryFee: input.deliveryFee,
      totalAmount: input.totalAmount,
      taxEnabled: input.taxEnabled,
      gstRate: input.gstRate,
    });
    foodGst = bill.taxTotal;
  } else if (input.taxEnabled) {
    const taxable = round2(round2(input.itemsSubtotal) - round2(input.discountAmount ?? 0));
    const rate = Number(input.gstRate) > 0 ? Number(input.gstRate) : 5;
    foodGst = round2((taxable * rate) / (100 + rate));
  }

  if (input.stage === 0) {
    return { refundAmount: total, keptDeliveryFee: 0, foodGst, cancellationFee: 0 };
  }
  if (input.stage === 1) {
    return { refundAmount: afterFee, keptDeliveryFee: 0, foodGst, cancellationFee: appliedFee };
  }
  // Stages 2 and 3 (rider assigned, before or after pickup): retain the
  // configured cancellation fee and the delivery/ride fee; food GST is always
  // refunded (credit note reduces taxable value and tax).
  const keptDeliveryFee = round2(Math.min(delivery, afterFee));
  return {
    refundAmount: Math.max(0, round2(afterFee - keptDeliveryFee)),
    keptDeliveryFee,
    foodGst,
    cancellationFee: appliedFee,
  };
}

export interface OrderCancellationInput {
  orderStatus: string | null;
  riderId: string | null;
  createdAt: string | null;
  paidAt?: string | null;
  paymentMethod?: string | null;
  items: Array<{ price?: number | null; quantity?: number | null }> | null | undefined;
  discountAmount?: number | null;
  deliveryFee?: number | null;
  totalAmount?: number | null;
  taxEnabled: boolean;
  gstRate?: number | null;
  fee?: number | null;
  /** Optional pre-resolved stage, so a caller can fetch tax config only for stages 2-3. */
  stage?: CancelStage;
  taxMode?: 'exclusive' | 'inclusive';
}

export interface OrderCancellation {
  stage: CancelStage;
  refundAmount: number;
}

export function computeOrderCancellation(input: OrderCancellationInput): OrderCancellation {
  const stage = input.stage ?? resolveCancelStage({
    orderStatus: input.orderStatus,
    riderId: input.riderId,
    createdAt: input.createdAt,
    paidAt: input.paidAt,
    paymentMethod: input.paymentMethod,
  });

  const itemsSubtotal = round2(
    (input.items ?? []).reduce(
      (sum, item) => sum + Number(item?.price ?? 0) * Number(item?.quantity ?? 0),
      0,
    ),
  );

  const refund = computeCancellationRefund({
    stage,
    itemsSubtotal,
    discountAmount: Number(input.discountAmount ?? 0),
    deliveryFee: Number(input.deliveryFee ?? 0),
    totalAmount: Number(input.totalAmount ?? 0),
    taxEnabled: input.taxEnabled,
    gstRate: Number(input.gstRate ?? 0),
    fee: input.fee ?? undefined,
    taxMode: input.taxMode ?? 'inclusive',
  });

  return { stage, refundAmount: refund.refundAmount };
}

/** Stable server refusal when a rider has penalty debt or an overdue pending return. */
export const RIDER_PROFILE_LOCK_ERROR =
  'Account locked: settle your penalty debt or return the food before taking new orders.';

export interface RiderReturnLockInput {
  status?: string | null;
  created_at?: string | null;
  createdAt?: string | null;
}

export interface RiderProfileLockStatus {
  locked: boolean;
  reason: 'debt' | 'overdue_return' | null;
  outstandingPenaltyDebt: number;
  overdueReturnCount: number;
}

/** True when a pending food-return handback is strictly past `slaMinutes`. */
export function isReturnOverdue(
  createdAt: string | null | undefined,
  nowMs: number = Date.now(),
  slaMinutes: number = RETURN_FORCE_CLOSE_MINUTES,
): boolean {
  if (!createdAt) return false;
  const createdMs = Date.parse(createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs > slaMinutes * 60_000;
}

/** Resolve Ticket 11 profile lock from `outstanding_penalty_debt` and `order_returns`. */
export function resolveRiderProfileLock(
  input: {
    outstandingPenaltyDebt?: number | null;
    returns?: RiderReturnLockInput[] | null;
  },
  nowMs: number = Date.now(),
): RiderProfileLockStatus {
  const debt = round2(Math.max(0, Number(input.outstandingPenaltyDebt ?? 0)));
  const overdueReturns = (input.returns ?? []).filter(
    (r) =>
      (r.status == null || r.status === 'pending') &&
      isReturnOverdue(r.created_at ?? r.createdAt, nowMs),
  );

  if (debt > 0) {
    return {
      locked: true,
      reason: 'debt',
      outstandingPenaltyDebt: debt,
      overdueReturnCount: overdueReturns.length,
    };
  }
  if (overdueReturns.length > 0) {
    return {
      locked: true,
      reason: 'overdue_return',
      outstandingPenaltyDebt: 0,
      overdueReturnCount: overdueReturns.length,
    };
  }
  return {
    locked: false,
    reason: null,
    outstandingPenaltyDebt: 0,
    overdueReturnCount: 0,
  };
}
