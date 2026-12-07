import { describe, expect, it } from 'vitest';
import { resolveRefundAmountPaise, resolveStageRefundAmountPaise } from '@/lib/refundAmount';

describe('resolveRefundAmountPaise', () => {
  // F1: null/undefined = "not recorded" → legacy full-residual path
  it('refunds the full residual when no cancellation amount is recorded (null)', () => {
    expect(resolveRefundAmountPaise({ storedRefundRupees: null, paymentAmountPaise: 24000 })).toBe(24000);
  });

  it('refunds the full residual when no cancellation amount is recorded (undefined)', () => {
    expect(resolveRefundAmountPaise({ storedRefundRupees: undefined, paymentAmountPaise: 24000 })).toBe(24000);
  });

  // F1: stored 0 = explicit zero entitlement → refund nothing (was a ship-blocker bug)
  it('refunds ZERO when the stored cancellation amount is exactly 0 (zero-entitlement order)', () => {
    // e.g. 99% discount on low subtotal — food cost is fully wiped, delivery fee is non-refundable
    expect(resolveRefundAmountPaise({ storedRefundRupees: 0, paymentAmountPaise: 5000, alreadyRefundedPaise: 0 })).toBe(0);
  });

  it('refunds ZERO for zero-entitlement even when payment is large', () => {
    expect(resolveRefundAmountPaise({ storedRefundRupees: 0, paymentAmountPaise: 50000, alreadyRefundedPaise: 0 })).toBe(0);
  });

  it('refunds the recorded partial amount', () => {
    expect(resolveRefundAmountPaise({ storedRefundRupees: 190.48, paymentAmountPaise: 24000 })).toBe(19048);
  });

  it('clamps the recorded amount to the captured residual', () => {
    expect(resolveRefundAmountPaise({ storedRefundRupees: 500, paymentAmountPaise: 24000 })).toBe(24000);
  });

  it('subtracts amounts the provider already refunded from the entitlement', () => {
    expect(
      resolveRefundAmountPaise({
        storedRefundRupees: 190.48,
        paymentAmountPaise: 24000,
        alreadyRefundedPaise: 4000,
      }),
    ).toBe(15048);
  });

  it('never returns a negative or non-finite amount', () => {
    expect(
      resolveRefundAmountPaise({
        storedRefundRupees: 190.48,
        paymentAmountPaise: 24000,
        alreadyRefundedPaise: 24000,
      }),
    ).toBe(0);
    expect(resolveRefundAmountPaise({ storedRefundRupees: 190.48, paymentAmountPaise: NaN })).toBe(0);
  });

  it('treats negative stored amounts as zero (guard against bad data)', () => {
    expect(resolveRefundAmountPaise({ storedRefundRupees: -50, paymentAmountPaise: 24000 })).toBe(0);
  });

  // Hardening backlog (bug report): malformed-input edge cases.
  it('treats NaN stored amounts as zero (guard against bad data)', () => {
    expect(resolveRefundAmountPaise({ storedRefundRupees: NaN, paymentAmountPaise: 24000 })).toBe(0);
  });

  it('returns 0 for zero, negative, or non-finite captured amounts', () => {
    expect(resolveRefundAmountPaise({ storedRefundRupees: null, paymentAmountPaise: 0 })).toBe(0);
    expect(resolveRefundAmountPaise({ storedRefundRupees: null, paymentAmountPaise: -24000 })).toBe(0);
    expect(resolveRefundAmountPaise({ storedRefundRupees: null, paymentAmountPaise: Infinity })).toBe(0);
  });

  it('returns 0 when alreadyRefundedPaise is non-finite', () => {
    expect(
      resolveRefundAmountPaise({ storedRefundRupees: null, paymentAmountPaise: 24000, alreadyRefundedPaise: NaN }),
    ).toBe(0);
    expect(
      resolveRefundAmountPaise({ storedRefundRupees: null, paymentAmountPaise: 24000, alreadyRefundedPaise: Infinity }),
    ).toBe(0);
  });

  it('returns 0 for over-refund data (already refunded exceeds the captured amount)', () => {
    expect(
      resolveRefundAmountPaise({ storedRefundRupees: null, paymentAmountPaise: 24000, alreadyRefundedPaise: 30000 }),
    ).toBe(0);
  });

  it('returns 0 for explicit zero entitlement even with a prior partial refund', () => {
    expect(
      resolveRefundAmountPaise({ storedRefundRupees: 0, paymentAmountPaise: 24000, alreadyRefundedPaise: 4000 }),
    ).toBe(0);
  });

  it('rounds sub-paise stored amounts to the paise boundary', () => {
    expect(resolveRefundAmountPaise({ storedRefundRupees: 0.01, paymentAmountPaise: 100 })).toBe(1);
  });
});

describe('resolveStageRefundAmountPaise (stages 1-3 gateway-fee netting)', () => {
  it.each([1, 2, 3] as const)('nets the provider fee at stage %i', (cancellationStage) => {
    expect(resolveStageRefundAmountPaise({
      storedRefundRupees: 635,
      paymentAmountPaise: 63500,
      providerFeePaise: 1498,
      cancellationStage,
    })).toBe(62002);
  });

  it('refunds the full total at stage 0 — inside the free-cancel window', () => {
    expect(resolveStageRefundAmountPaise({
      storedRefundRupees: 635,
      paymentAmountPaise: 63500,
      providerFeePaise: 1498,
      cancellationStage: 0,
    })).toBe(63500);
  });

  it('never nets a fee for COD orders (no captured payment)', () => {
    expect(resolveStageRefundAmountPaise({
      storedRefundRupees: 635,
      paymentAmountPaise: 63500,
      providerFeePaise: 1498,
      cancellationStage: 2,
      paymentMethod: 'cod',
    })).toBe(63500);
  });

  it('keeps the legacy full-residual path for null stored amounts', () => {
    expect(resolveStageRefundAmountPaise({
      storedRefundRupees: null,
      paymentAmountPaise: 63500,
      cancellationStage: 2,
    })).toBe(63500);
  });

  it('treats a missing, zero, or invalid provider fee as zero', () => {
    for (const providerFeePaise of [undefined, 0, Number.NaN, -500]) {
      expect(resolveStageRefundAmountPaise({
        storedRefundRupees: 635,
        paymentAmountPaise: 63500,
        providerFeePaise,
        cancellationStage: 1,
      })).toBe(63500);
    }
  });

  it('clamps to zero when the fee exceeds the residual — never negative', () => {
    expect(resolveStageRefundAmountPaise({
      storedRefundRupees: 20,
      paymentAmountPaise: 2000,
      providerFeePaise: 10000,
      cancellationStage: 3,
    })).toBe(0);
  });

  it('deducts the fee exactly once when part of the net entitlement already landed', () => {
    // Gross entitlement 63500, fee 1498 → net 62002. A previous refund of
    // 60000 already had the fee taken out, so only 2002 remains — not 3500.
    expect(resolveStageRefundAmountPaise({
      storedRefundRupees: 635,
      paymentAmountPaise: 63500,
      alreadyRefundedPaise: 60000,
      providerFeePaise: 1498,
      cancellationStage: 1,
    })).toBe(2002);
    expect(resolveStageRefundAmountPaise({
      storedRefundRupees: 635,
      paymentAmountPaise: 63500,
      alreadyRefundedPaise: 62002,
      providerFeePaise: 1498,
      cancellationStage: 2,
    })).toBe(0);
  });
});
