const { formatDateTime } = require('./format');

function buildKOT(printer, dto) {
  printer.alignCenter();
  printer.println(`${formatDateTime(dto.createdAt)}  KOT ${dto.orderNo}`);
  printer.println('Delivery');
  printer.drawLine();
  printer.alignLeft();
  for (const item of dto.items) {
    const name = String(item.name || '').slice(0, 43);
    const qty = String(item.quantity || 0).padStart(4);
    printer.println(`${name.padEnd(44)}${qty}`);
  }
  printer.drawLine();
  printer.cut();
}

module.exports = { buildKOT };
