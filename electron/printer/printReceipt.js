const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { ThermalPrinter, PrinterTypes } = require('node-thermal-printer');
const { buildKOT } = require('./kot');
const { buildBill } = require('./bill');

function configPath() {
  return path.join(app.getPath('userData'), 'print-config.json');
}

function loadPrintConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    if (parsed && typeof parsed.ip === 'string' && parsed.ip.trim()) {
      return { ip: parsed.ip.trim() };
    }
  } catch {
    /* no config yet */
  }
  return null;
}

function validateIp(ip) {
  const clean = String(ip || '').trim();
  if (!/^[0-9]{1,3}(\.[0-9]{1,3}){3}$/.test(clean)) {
    throw new Error('Enter a valid printer IP, e.g. 192.168.1.50');
  }
  return clean;
}

function savePrintConfig(ip) {
  const clean = validateIp(ip);
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify({ ip: clean }, null, 2));
  return { ip: clean };
}

function makePrinter(cfg) {
  return new ThermalPrinter({
    type: PrinterTypes.EPSON,
    interface: `tcp://${cfg.ip}:9100`,
    width: 48,
    options: { timeout: 3000 },
  });
}

function friendlyError(err, ip) {
  const message = err instanceof Error ? err.message : String(err);
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|timeout|EHOSTUNREACH/i.test(message)) {
    return `Printer offline at ${ip}:9100 — check power, LAN cable/WiFi, and IP`;
  }
  return `Print failed: ${message}`;
}

async function printReceipt(kind, dto) {
  const cfg = loadPrintConfig();
  if (!cfg) return { ok: false, error: 'Printer not configured — set printer IP in Settings' };
  try {
    const printer = makePrinter(cfg);
    if (kind === 'kot') buildKOT(printer, dto);
    else buildBill(printer, dto);
    await printer.execute();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: friendlyError(err, cfg.ip) };
  }
}

async function testPrint(ip) {
  let cfg;
  try {
    cfg = typeof ip === 'string' && ip.trim() ? { ip: validateIp(ip) } : loadPrintConfig();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  if (!cfg) return { ok: false, error: 'Printer not configured — set printer IP in Settings' };
  try {
    const printer = makePrinter(cfg);
    printer.alignCenter();
    printer.setTextDoubleHeight();
    printer.println('PRINTER TEST');
    printer.setTextNormal();
    printer.println(`IP: ${cfg.ip}`);
    printer.cut();
    await printer.execute();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: friendlyError(err, cfg.ip) };
  }
}

module.exports = { printReceipt, testPrint, loadPrintConfig, savePrintConfig, validateIp };
