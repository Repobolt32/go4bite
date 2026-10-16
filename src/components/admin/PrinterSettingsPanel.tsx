'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@/components/ui/ToastProvider';

interface PrintApi {
  getPrintConfig: () => Promise<{ ip: string } | null>;
  setPrintConfig: (ip: string) => Promise<{ success: boolean; data?: { ip: string }; error?: string }>;
  testPrint: (ip?: string) => Promise<{ ok: boolean; error?: string }>;
}

export default function PrinterSettingsPanel() {
  const { push } = useToast();
  const [ip, setIp] = useState('');
  const [visible, setVisible] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const api = (window as unknown as { electronAPI?: PrintApi }).electronAPI;
    if (!api) return;
    setVisible(true);
    api.getPrintConfig().then((cfg) => {
      if (cfg?.ip) setIp(cfg.ip);
    });
  }, []);

  if (!visible) return null;

  const api = () => (window as unknown as { electronAPI: PrintApi }).electronAPI;

  const save = async () => {
    setSaving(true);
    try {
      const res = await api().setPrintConfig(ip);
      if (res.success) push('Printer IP saved.', 'success');
      else push(res.error ?? 'Failed to save printer IP', 'error');
    } finally {
      setSaving(false);
    }
  };

  const testPrint = async () => {
    const res = await api().testPrint(ip.trim());
    if (res.ok) push('Test slip sent to printer.', 'success');
    else push(res.error ?? 'Test print failed', 'error');
  };

  return (
    <div className="mt-8 rounded-2xl border border-gray-100 bg-white p-6">
      <h2 className="text-sm font-black uppercase tracking-widest text-gray-500">Thermal Printer</h2>
      <p className="mt-1 text-xs text-gray-500">
        Epson network printer on the same WiFi router. The printer prints its own IP on startup.
      </p>
      <label className="mt-4 block text-sm font-bold text-gray-700" htmlFor="printer-ip">
        Printer IP
      </label>
      <input
        id="printer-ip"
        type="text"
        value={ip}
        onChange={(e) => setIp(e.target.value)}
        placeholder="192.168.1.50"
        className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm"
      />
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={saving || !ip.trim()}
          className="rounded-xl bg-blue-500 px-5 py-2 text-[10px] font-black uppercase tracking-widest text-white hover:bg-blue-600 disabled:opacity-50"
        >
          Save
        </button>
        <button
          type="button"
          onClick={testPrint}
          disabled={!ip.trim()}
          className="rounded-xl border border-gray-200 px-5 py-2 text-[10px] font-black uppercase tracking-widest text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          Test Print
        </button>
      </div>
    </div>
  );
}
