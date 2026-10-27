const { formatDateTime, money, row } = require('./format');
const { computeBillMath } = require('./billMath');

function itemLine(item) {
  const qty = String(item.quantity || 0);
  const name = String(item.name || '').slice(0, 30);
  const left = `${qty} x ${name}`.slice(0, 37);
  const amount = money(Number(item.price || 0) * Number(item.quantity || 0)).padStart(11);
  return left.padEnd(37) + amount;
}

function paymentLine(dto) {
  if (dto.paymentMethod === 'cod') return 'Pay on Delivery';
  return dto.paymentStatus === 'paid' ? 'Paid Online' : 'Payment Pending';
}

function buildBill(printer, dto) {
  const r = dto.restaurant || {};
  const items = Array.isArray(dto.items) ? dto.items : [];
  const taxed =
    dto.taxAmount !== undefined && dto.taxAmount !== null
      ? Number(dto.taxAmount) > 0
      : !!r.taxEnabled;
  const rate =
    dto.taxRate !== undefined && dto.taxRate !== null && Number(dto.taxRate) > 0
      ? Number(dto.taxRate)
      : Number(r.gstRate) > 0
        ? Number(r.gstRate)
        : 5;
  const math = computeBillMath({
    itemsSubtotal: dto.itemsSubtotal,
    discountAmount: dto.discountAmount,
    deliveryFee: dto.deliveryFee,
    totalAmount: dto.totalAmount,
    taxEnabled: taxed,
    gstRate: rate,
  });
  const discount = Number(dto.discountAmount || 0);

  printer.alignCenter();
  printer.setTextDoubleHeight();
  printer.println(r.name || 'Restaurant');
  printer.setTextNormal();
  if (r.address) printer.println(r.address);
  const cityLine = [r.city, r.pincode].filter(Boolean).join(' - ');
  if (cityLine) printer.println(cityLine);
  if (r.phone) printer.println(`Ph: ${r.phone}`);
  if (r.gstin) printer.println(`GSTIN: ${r.gstin}`);
  if (r.fssaiLicense) printer.println(`FSSAI: ${r.fssaiLicense}`);
  printer.println(taxed ? 'TAX INVOICE' : 'RECEIPT');
  printer.drawLine();

  printer.println(`Bill No: ${dto.orderNo}   Date: ${formatDateTime(dto.createdAt)}`);
  if (dto.customerName) printer.println(`Customer: ${dto.customerName}`);
  if (dto.customerAddress) printer.println(`Addr: ${dto.customerAddress}`);
  printer.drawLine();

  printer.alignLeft();
  printer.println(`${'Qty Item'.padEnd(37)}${'Amount'.padStart(11)}`);
  for (const item of items) printer.println(itemLine(item));
  printer.drawLine();

  printer.println(row('Sub Total', money(dto.itemsSubtotal)));
  if (discount > 0) printer.println(row('Discount', `-${money(discount)}`));
  if (taxed) {
    printer.println(row('Taxable Value', money(math.taxable)));
    if (math.taxTotal > 0) {
      printer.println(row(`CGST ${rate / 2}%`, money(math.cgst)));
      printer.println(row(`SGST ${rate / 2}%`, money(math.sgst)));
    }
  }
  if (Number(dto.deliveryFee) > 0) printer.println(row('Delivery Fee', money(dto.deliveryFee)));
  if (math.roundOff !== 0) {
    printer.println(row('Round off', `${math.roundOff > 0 ? '+' : ''}${money(math.roundOff)}`));
  }
  printer.bold(true);
  printer.setTextDoubleHeight();
  printer.println(row('GRAND TOTAL', `Rs. ${money(dto.totalAmount)}`));
  printer.setTextNormal();
  printer.bold(false);
  printer.drawLine();
  printer.println(paymentLine(dto));
  printer.println(r.billFooter || 'Thanks & Visit Again !!!');
  printer.drawLine();
  printer.cut();
}

module.exports = { buildBill, itemLine };
