import { describe, it, expect } from 'vitest';
// @ts-expect-error - CJS module under electron/, imported directly (same pattern as electronPrint.test.ts)
import { normalizePrintConfig } from '../../../../electron/printer/printReceipt.js';

describe('normalizePrintConfig', () => {
  it('treats a legacy { ip } config as wireless (backward compatible)', () => {
    expect(normalizePrintConfig({ ip: '192.168.1.50' })).toEqual({
      connectionType: 'wireless', ip: '192.168.1.50',
    });
  });

  it('keeps an explicit wireless config', () => {
    expect(normalizePrintConfig({ connectionType: 'wireless', ip: '10.0.0.2' })).toEqual({
      connectionType: 'wireless', ip: '10.0.0.2',
    });
  });

  it('accepts a wired config with a Windows printer name', () => {
    expect(normalizePrintConfig({ connectionType: 'wired', printerName: 'EPSON TM-T82' })).toEqual({
      connectionType: 'wired', printerName: 'EPSON TM-T82',
    });
  });

  it('treats a bare string as a wireless IP (legacy setPrintConfig(ip))', () => {
    expect(normalizePrintConfig('192.168.1.9')).toEqual({ connectionType: 'wireless', ip: '192.168.1.9' });
  });

  it('returns null for empty/invalid input', () => {
    expect(normalizePrintConfig(null)).toBeNull();
    expect(normalizePrintConfig({})).toBeNull();
    expect(normalizePrintConfig({ connectionType: 'wired', printerName: '   ' })).toBeNull();
    expect(normalizePrintConfig({ connectionType: 'wireless', ip: '' })).toBeNull();
  });
});
