import { computeBillMath, round2 } from '@/lib/billMath';
import { envFloat, envInt } from '@/lib/envNumber';

export const CANCEL_FREE_WINDOW_SECONDS = envInt('CANCEL_FREE_WINDOW_SECONDS', 30);
export const CANCELLATION_FEE = envFloat('CANCELLATION_FEE', 0);
export const RETURN_FORCE_CLOSE_MINUTES = envInt('RETURN_FORCE_CLOSE_MINUTES', 20);

export type CancelStage = 0 | 1 | 2 | 3;

export interface CancelStageInput {
  orderStatus: string | null;
  riderId: string | null;
  createdAt: string | null;
}

export function resolveCancelStage(o: CancelStageInput, nowMs: number = Date.now()): CancelStage {
  if (o.orderStatus === 'out_for_delivery') return 3;
  if (o.createdAt) {
    const t = new Date(o.createdAt).getTime();
    if (!Number.isNaN(t) && nowMs - t <= CANCEL_FREE_WINDOW_SECONDS * 1000) return 0;
  }
  if (o.riderId) return 2;
  return 1;
}

export interface CancellationRefundInput {
  stage: CancelStage;
  itemsSubtotal: number;
  discountAmount?: number;
  deliveryFee?: number;
  totalAmount: number;
  taxEnabled: boolean;
  gstRate?: number;
  fee?: number;
}

export interface CancellationRefund {
  refundAmount: number;
  keptDeliveryFee: number;
  foodGst: number;
}

export function computeCancellationRefund(input: CancellationRefundInput): CancellationRefund {
  const bill = computeBillMath({
    itemsSubtotal: input.itemsSubtotal,
    discountAmount: input.discountAmount,
    deliveryFee: input.deliveryFee,
    totalAmount: input.totalAmount,
    taxEnabled: input.taxEnabled,
    gstRate: input.gstRate,
  });
  const fee = round2(input.fee ?? CANCELLATION_FEE);
  const keptDeliveryFee = round2(input.deliveryFee ?? 0);

  switch (input.stage) {
    case 0:
      return { refundAmount: Math.max(0, round2(input.totalAmount)), keptDeliveryFee: 0, foodGst: bill.taxTotal };
    case 1:
      return { refundAmount: Math.max(0, round2(input.totalAmount - fee)), keptDeliveryFee: 0, foodGst: bill.taxTotal };
    case 2:
      return { refundAmount: Math.max(0, bill.taxable), keptDeliveryFee, foodGst: bill.taxTotal };
    case 3:
    default:
      return { refundAmount: Math.max(0, bill.base), keptDeliveryFee, foodGst: bill.taxTotal };
  }
}
