export interface BillMathInput {
  itemsSubtotal: number;
  discountAmount?: number;
  deliveryFee?: number;
  totalAmount: number;
  taxEnabled: boolean;
  gstRate?: number;
}

export interface BillMath {
  taxable: number;
  base: number;
  cgst: number;
  sgst: number;
  taxTotal: number;
  roundOff: number;
}

export function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function computeBillMath(input: BillMathInput): BillMath {
  const subtotal = round2(input.itemsSubtotal);
  const discount = round2(input.discountAmount || 0);
  const delivery = round2(input.deliveryFee || 0);
  const grand = round2(input.totalAmount);
  const taxable = round2(subtotal - discount);
  const rate = Number(input.gstRate) > 0 ? Number(input.gstRate) : 5;

  if (!input.taxEnabled) {
    return {
      taxable,
      base: taxable,
      cgst: 0,
      sgst: 0,
      taxTotal: 0,
      roundOff: round2(grand - (taxable + delivery)),
    };
  }

  const taxTotal = round2((taxable * rate) / (100 + rate));
  const cgst = round2(taxTotal / 2);
  const sgst = round2(taxTotal - cgst);
  const base = round2(taxable - taxTotal);
  const roundOff = round2(grand - (base + taxTotal + delivery));
  return { taxable, base, cgst, sgst, taxTotal, roundOff };
}
