import { describe, expect, it } from 'vitest';
import { resolveRefundAmountPaise } from '@/lib/refundAmount';

describe('resolveRefundAmountPaise', () => {
  it('refunds the full residual when no cancellation amount is recorded', () => {
    expect(resolveRefundAmountPaise({ storedRefundRupees: null, paymentAmountPaise: 24000 })).toBe(24000);
    expect(resolveRefundAmountPaise({ storedRefundRupees: 0, paymentAmountPaise: 24000 })).toBe(24000);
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
});
