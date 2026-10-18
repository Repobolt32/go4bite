import { describe, it, expect } from 'vitest';
import { computeBillMath, round2, type BillMathInput } from '@/lib/billMath';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const cjsBillMath = require('../../../../electron/printer/billMath.js');

describe('billMath (TS port)', () => {
  it('splits 479 taxable into base 456.19 + tax 22.81 (cgst 11.41 / sgst 11.40)', () => {
    const m = computeBillMath({
      itemsSubtotal: 479,
      discountAmount: 0,
      deliveryFee: 20,
      totalAmount: 499,
      taxEnabled: true,
      gstRate: 5,
    });
    expect(m.taxable).toBe(479);
    expect(m.base).toBe(456.19);
    expect(m.cgst).toBe(11.41);
    expect(m.sgst).toBe(11.40);
    expect(m.taxTotal).toBe(22.81);
    expect(m.roundOff).toBe(0);
    expect(round2(m.base + m.taxTotal)).toBe(m.taxable);
  });

  it('applies discount before tax', () => {
    const m = computeBillMath({
      itemsSubtotal: 399,
      discountAmount: 49,
      deliveryFee: 20,
      totalAmount: 370,
      taxEnabled: true,
      gstRate: 5,
    });
    expect(m.taxable).toBe(350);
    expect(m.base).toBe(333.33);
    expect(m.cgst).toBe(8.34);
    expect(m.sgst).toBe(8.33);
    expect(m.taxTotal).toBe(16.67);
    expect(m.roundOff).toBe(0);
    expect(round2(m.base + m.taxTotal)).toBe(m.taxable);
  });

  it('returns zero tax and reconciliation roundOff when disabled', () => {
    const m = computeBillMath({
      itemsSubtotal: 479,
      discountAmount: 0,
      deliveryFee: 20,
      totalAmount: 499,
      taxEnabled: false,
    });
    expect(m.taxable).toBe(479);
    expect(m.base).toBe(479);
    expect(m.cgst).toBe(0);
    expect(m.sgst).toBe(0);
    expect(m.taxTotal).toBe(0);
    expect(m.roundOff).toBe(0);
  });

  it('splits inclusive tax at a custom rate (12% -> 112 = 100 + 6 + 6)', () => {
    const m = computeBillMath({
      itemsSubtotal: 112,
      discountAmount: 0,
      deliveryFee: 0,
      totalAmount: 112,
      taxEnabled: true,
      gstRate: 12,
    });
    expect(m.taxable).toBe(112);
    expect(m.base).toBe(100);
    expect(m.cgst).toBe(6);
    expect(m.sgst).toBe(6);
    expect(m.taxTotal).toBe(12);
    expect(m.roundOff).toBe(0);
    expect(round2(m.base + m.taxTotal)).toBe(m.taxable);
  });

  it('matches electron/printer/billMath.js byte-for-byte across all four vectors (VC-2)', () => {
    const vectors: BillMathInput[] = [
      { itemsSubtotal: 479, discountAmount: 0, deliveryFee: 20, totalAmount: 499, taxEnabled: true, gstRate: 5 },
      { itemsSubtotal: 399, discountAmount: 49, deliveryFee: 20, totalAmount: 370, taxEnabled: true, gstRate: 5 },
      { itemsSubtotal: 479, discountAmount: 0, deliveryFee: 20, totalAmount: 499, taxEnabled: false, gstRate: 5 },
      { itemsSubtotal: 112, discountAmount: 0, deliveryFee: 0, totalAmount: 112, taxEnabled: true, gstRate: 12 },
    ];

    for (const v of vectors) {
      const tsResult = computeBillMath(v);
      const cjsResult = cjsBillMath.computeBillMath(v);
      expect(tsResult).toEqual(cjsResult);
      if (v.taxEnabled) {
        expect(round2(tsResult.base + tsResult.taxTotal)).toBe(tsResult.taxable);
      }
    }
  });
});
