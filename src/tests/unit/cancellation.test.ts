import { describe, it, expect } from 'vitest';
import {
  ORDER_NOT_RELEASED_ERROR,
  isReleasedForOwner,
  resolveCancelStage,
  computeCancellationRefund,
} from '@/lib/cancellation';
import {
  isReleasedToOwner,
  resolveReleaseAnchorMs,
  resolveReleaseAtMs,
} from '@/lib/releaseWindow';

describe('resolveCancelStage', () => {
  const now = Date.parse('2026-10-18T10:00:00Z');
  it('stage 0 inside the free window', () => {
    expect(resolveCancelStage({ orderStatus: 'confirmed', riderId: null, createdAt: '2026-10-18T09:59:45Z' }, now)).toBe(0);
  });
  it('stage 1 after the window, no rider', () => {
    expect(resolveCancelStage({ orderStatus: 'preparing', riderId: null, createdAt: '2026-10-18T09:00:00Z' }, now)).toBe(1);
  });
  it('stage 2 rider assigned pre-pickup', () => {
    expect(resolveCancelStage({ orderStatus: 'ready', riderId: 'r1', createdAt: '2026-10-18T09:00:00Z' }, now)).toBe(2);
  });
  it('stage 3 picked up', () => {
    expect(resolveCancelStage({ orderStatus: 'out_for_delivery', riderId: 'r1', createdAt: '2026-10-18T09:00:00Z' }, now)).toBe(3);
  });
});

describe('release window policy (issue #40)', () => {
  const now = Date.parse('2026-12-06T10:00:00.000Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it('online orders anchor on payment time, not creation', () => {
    const order = {
      payment_method: 'online',
      paid_at: ago(40_000),
      created_at: ago(5_000),
    };
    expect(resolveReleaseAnchorMs(order)).toBe(now - 40_000);
    expect(resolveReleaseAtMs(order, 30)).toBe(now - 10_000);
    expect(isReleasedToOwner(order, 30, now)).toBe(true);
  });

  it('an online order paid at 40 s ago stays hidden until payment + 30 s', () => {
    const order = { payment_method: 'online', paid_at: ago(20_000), created_at: ago(600_000) };
    expect(isReleasedToOwner(order, 30, now)).toBe(false);
    expect(isReleasedToOwner(order, 30, now + 10_000)).toBe(true);
  });

  it('releases exactly at the boundary: denied at 29.9 s, allowed at 30.0 s', () => {
    const at29_9 = { payment_method: 'online', paid_at: ago(29_900), created_at: ago(29_900) };
    const at30 = { payment_method: 'online', paid_at: ago(30_000), created_at: ago(30_000) };
    expect(isReleasedToOwner(at29_9, 30, now)).toBe(false);
    expect(isReleasedToOwner(at30, 30, now)).toBe(true);
  });

  it('COD anchors on creation even when paid_at is stamped later', () => {
    const order = { payment_method: 'cod', paid_at: ago(5_000), created_at: ago(40_000) };
    expect(resolveReleaseAnchorMs(order)).toBe(now - 40_000);
    expect(isReleasedToOwner(order, 30, now)).toBe(true);
  });

  it('COD appears at creation + 30 s', () => {
    const order = { payment_method: 'cod', paid_at: null, created_at: ago(20_000) };
    expect(isReleasedToOwner(order, 30, now)).toBe(false);
    expect(isReleasedToOwner(order, 30, now + 10_000)).toBe(true);
  });

  it('legacy paid rows without paid_at fall back to creation', () => {
    const order = { payment_method: 'online', paid_at: null, created_at: ago(600_000) };
    expect(isReleasedToOwner(order, 30, now)).toBe(true);
  });

  it('the server wrapper uses the shared predicate and keeps a stable refusal copy', () => {
    expect(isReleasedForOwner({ payment_method: 'online', paid_at: ago(20_000), created_at: ago(600_000) }, now)).toBe(false);
    expect(ORDER_NOT_RELEASED_ERROR).toMatch(/free-cancel window/i);
  });

  it('stage resolution is anchored on the release anchor too', () => {
    const onlinePaidRecently = {
      orderStatus: 'confirmed',
      riderId: null,
      createdAt: ago(5_000),
      paidAt: ago(15_000),
      paymentMethod: 'online',
    };
    expect(resolveCancelStage(onlinePaidRecently, now)).toBe(0);
    expect(
      resolveCancelStage({ ...onlinePaidRecently, paidAt: ago(40_000) }, now),
    ).toBe(1);
  });

  it('stage 0 ends exactly at the window boundary', () => {
    const base = {
      orderStatus: 'confirmed',
      riderId: null,
      createdAt: ago(29_900),
      paymentMethod: 'online',
    };
    expect(resolveCancelStage({ ...base, paidAt: ago(29_900) }, now)).toBe(0);
    expect(resolveCancelStage({ ...base, paidAt: ago(30_000) }, now)).toBe(1);
  });

  it('COD stage 0 uses creation even when paid_at is recent', () => {
    expect(
      resolveCancelStage(
        {
          orderStatus: 'confirmed',
          riderId: null,
          createdAt: ago(15_000),
          paidAt: ago(1_000),
          paymentMethod: 'cod',
        },
        now,
      ),
    ).toBe(0);
  });
});

describe('computeCancellationRefund exclusive', () => {
  const exclusiveBase = { itemsSubtotal: 200, discountAmount: 0, deliveryFee: 40, totalAmount: 250, taxEnabled: true, gstRate: 5, taxMode: 'exclusive' as const };
  it('stage 0 refunds full total', () => {
    expect(computeCancellationRefund({ ...exclusiveBase, stage: 0 }).refundAmount).toBe(250);
  });
  it('stage 1 subtracts the fee', () => {
    expect(computeCancellationRefund({ ...exclusiveBase, stage: 1, fee: 30 }).refundAmount).toBe(220);
  });
  it('stage 2 keeps delivery fee and refunds food GST (exclusive)', () => {
    const r = computeCancellationRefund({ ...exclusiveBase, stage: 2 });
    expect(r.refundAmount).toBe(210);
    expect(r.keptDeliveryFee).toBe(40);
    expect(r.foodGst).toBe(10);
    expect(r.cancellationFee).toBe(0);
  });
  it('stage 3 keeps delivery fee and refunds food GST (exclusive)', () => {
    const r = computeCancellationRefund({ ...exclusiveBase, stage: 3 });
    expect(r.refundAmount).toBe(210);
    expect(r.keptDeliveryFee).toBe(40);
    expect(r.foodGst).toBe(10);
    expect(r.cancellationFee).toBe(0);
  });
  it('tax disabled: zero tax in exclusive mode', () => {
    const base = { itemsSubtotal: 200, discountAmount: 0, deliveryFee: 40, totalAmount: 240, taxEnabled: false, gstRate: 5, taxMode: 'exclusive' as const };
    expect(computeCancellationRefund({ ...base, stage: 2 }).refundAmount).toBe(200);
    expect(computeCancellationRefund({ ...base, stage: 3 }).refundAmount).toBe(200);
    expect(computeCancellationRefund({ ...base, stage: 2 }).foodGst).toBe(0);
  });
});

describe('computeCancellationRefund legacy inclusive', () => {
  const legacyBase = { itemsSubtotal: 200, discountAmount: 0, deliveryFee: 40, totalAmount: 240, taxEnabled: true, gstRate: 5 };
  it('stage 0 refunds everything (inclusive default)', () => {
    expect(computeCancellationRefund({ ...legacyBase, stage: 0 }).refundAmount).toBe(240);
  });
  it('stage 1 subtracts the fee', () => {
    expect(computeCancellationRefund({ ...legacyBase, stage: 1, fee: 30 }).refundAmount).toBe(210);
  });
  it('stage 2 keeps delivery fee and refunds food GST (inclusive)', () => {
    expect(computeCancellationRefund({ ...legacyBase, stage: 2 }).refundAmount).toBe(200);
  });
  it('stage 3 keeps delivery fee and refunds food GST (inclusive)', () => {
    expect(computeCancellationRefund({ ...legacyBase, stage: 3 }).refundAmount).toBe(200);
  });
  it('explicit taxMode inclusive matches default', () => {
    expect(computeCancellationRefund({ ...legacyBase, stage: 3, taxMode: 'inclusive' }).refundAmount).toBe(200);
  });
  it('tax disabled: zero tax in inclusive mode', () => {
    const base = { itemsSubtotal: 200, discountAmount: 0, deliveryFee: 40, totalAmount: 240, taxEnabled: false, gstRate: 5 };
    expect(computeCancellationRefund({ ...base, stage: 2 }).refundAmount).toBe(200);
    expect(computeCancellationRefund({ ...base, stage: 3 }).refundAmount).toBe(200);
    expect(computeCancellationRefund({ ...base, stage: 2 }).foodGst).toBe(0);
  });
});

describe('cancellation refund matrix (locked)', () => {
  it('matches the final four-stage policy (food GST refunded, ride fee kept at stages 2 and 3)', () => {
    const base = { itemsSubtotal: 100, discountAmount: 0, deliveryFee: 30, totalAmount: 130, taxEnabled: true, gstRate: 5 };
    const refund = (stage: 0 | 1 | 2 | 3, fee = 0) => computeCancellationRefund({ ...base, stage, fee }).refundAmount;
    expect(refund(0)).toBe(130);
    expect(refund(1, 20)).toBe(110);
    expect(refund(2)).toBe(100);
    expect(refund(3)).toBe(100);
  });

  it('stage 2 and stage 3 both keep the delivery fee and refund food GST', () => {
    const base = { itemsSubtotal: 100, discountAmount: 0, deliveryFee: 30, totalAmount: 130, taxEnabled: true, gstRate: 5 };
    const s2 = computeCancellationRefund({ ...base, stage: 2 });
    expect(s2.keptDeliveryFee).toBe(30);
    expect(s2.foodGst).toBe(4.76);
    expect(s2.refundAmount).toBe(100);
    const s3 = computeCancellationRefund({ ...base, stage: 3 });
    expect(s3.keptDeliveryFee).toBe(30);
    expect(s3.foodGst).toBe(4.76);
    expect(s3.refundAmount).toBe(100);
  });

  it('retains the configured flat fee at stages 1-3 and reports it', () => {
    const base = { itemsSubtotal: 200, discountAmount: 0, deliveryFee: 40, totalAmount: 240, taxEnabled: true, gstRate: 5 };
    const s0 = computeCancellationRefund({ ...base, stage: 0, fee: 30 });
    expect(s0).toMatchObject({ refundAmount: 240, keptDeliveryFee: 0, cancellationFee: 0 });
    const s1 = computeCancellationRefund({ ...base, stage: 1, fee: 30 });
    expect(s1).toMatchObject({ refundAmount: 210, keptDeliveryFee: 0, cancellationFee: 30 });
    const s2 = computeCancellationRefund({ ...base, stage: 2, fee: 30 });
    expect(s2).toMatchObject({ refundAmount: 170, keptDeliveryFee: 40, cancellationFee: 30 });
    const s3 = computeCancellationRefund({ ...base, stage: 3, fee: 30 });
    expect(s3).toMatchObject({ refundAmount: 170, keptDeliveryFee: 40, cancellationFee: 30 });
  });
});
