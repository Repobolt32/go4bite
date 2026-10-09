const { formatDateTime, money, row } = require('./format');
const { computeBillMath } = require('./billMath');

function itemRow(item) {
  const name = String(item.name || '').slice(0, 24);
  const qty = String(item.quantity || 0).padStart(4);
  const price = money(item.price).padStart(9);
  const amount = money(Number(item.price || 0) * Number(item.quantity || 0)).padStart(11);
  return `${name.padEnd(24)}${qty}${price}${amount}`.slice(0, 48);
}

function buildBill(printer, dto) {
  const r = dto.restaurant || {};
  const items = Array.isArray(dto.items) ? dto.items : [];
  const math = computeBillMath({
    itemsSubtotal: dto.itemsSubtotal,
    discountAmount: dto.discountAmount,
    deliveryFee: dto.deliveryFee,
    totalAmount: dto.totalAmount,
    taxEnabled: !!r.taxEnabled,
  });
  const totalQty = items.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
  const discount = Number(dto.discountAmount || 0);

  printer.alignCenter();
  printer.bold(true);
  printer.println('PAID');
  printer.bold(false);
  printer.setTextDoubleHeight();
  printer.println(r.name || 'Restaurant');
  printer.setTextNormal();
  if (r.address) printer.println(r.address);
  const cityLine = [r.city, r.pincode].filter(Boolean).join(' - ');
  if (cityLine) printer.println(cityLine);
  if (r.taxEnabled && r.gstin) printer.println(`GSTIN: ${r.gstin}`);
  if (r.phone) printer.println(`Ph: ${r.phone}`);
  printer.drawLine();

  printer.println(`Online Order ${dto.orderNo}`);
  if (dto.customerName) printer.println(`Name: ${dto.customerName}`);
  if (dto.customerAddress) printer.println(`Addr: ${dto.customerAddress}`);
  printer.drawLine();

  printer.println(`Date: ${formatDateTime(dto.createdAt)}`);
  printer.println(`Bill No: ${dto.orderNo}`);
  printer.drawLine();

  printer.alignLeft();
  printer.println(`${'Item'.padEnd(24)}${'Qty'.padStart(4)}${'Price'.padStart(9)}${'Amount'.padStart(11)}`);
  for (const item of items) {
    printer.println(itemRow(item));
  }
  printer.drawLine();

  printer.println(row(`Total Qty: ${totalQty}`, ''));
  printer.println(row('Sub Total', money(dto.itemsSubtotal)));
  if (discount > 0) {
    printer.println(row('Discount', `-${money(discount)}`));
  }
  if (math.taxTotal > 0) {
    printer.println(row('CGST 2.5%', money(math.cgst)));
    printer.println(row('SGST 2.5%', money(math.sgst)));
  }
  if (Number(dto.deliveryFee) > 0) {
    printer.println(row('Delivery Fee', money(dto.deliveryFee)));
  }
  if (math.roundOff !== 0) {
    printer.println(row('Round off', `${math.roundOff > 0 ? '+' : ''}${money(math.roundOff)}`));
  }
  printer.bold(true);
  printer.setTextDoubleHeight();
  printer.println(row('GRAND TOTAL', `Rs. ${money(dto.totalAmount)}`));
  printer.setTextNormal();
  printer.bold(false);
  printer.println(dto.paymentMethod === 'cod' ? 'Cash on Delivery' : 'Paid Online');
  printer.drawLine();
  printer.println('Thanks & Visit Again !!!');
  printer.cut();
}

module.exports = { buildBill };
