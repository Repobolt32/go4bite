function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function computeBillMath({ itemsSubtotal, discountAmount, deliveryFee, totalAmount, taxEnabled, gstRate }) {
  const subtotal = round2(itemsSubtotal);
  const discount = round2(discountAmount || 0);
  const delivery = round2(deliveryFee || 0);
  const grand = round2(totalAmount);
  const taxable = round2(subtotal - discount);
  const rate = Number(gstRate) > 0 ? Number(gstRate) : 5;

  if (!taxEnabled) {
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

module.exports = { computeBillMath, round2 };
