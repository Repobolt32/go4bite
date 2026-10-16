import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/components/ui/ToastProvider', () => ({
  useToast: () => ({ push: vi.fn() }),
}));

import PrinterSettingsPanel from '@/components/admin/PrinterSettingsPanel';

beforeEach(() => {
  // @ts-expect-error cleanup injected global
  delete window.electronAPI;
});

describe('PrinterSettingsPanel', () => {
  it('renders nothing outside Electron', () => {
    const { container } = render(<PrinterSettingsPanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it('loads saved IP, saves a new one, and runs test print', async () => {
    const api = {
      getPrintConfig: vi.fn().mockResolvedValue({ ip: '192.168.1.50' }),
      setPrintConfig: vi.fn().mockResolvedValue({ success: true, data: { ip: '192.168.1.60' } }),
      testPrint: vi.fn().mockResolvedValue({ ok: true }),
    };
    // @ts-expect-error test injection
    window.electronAPI = api;

    render(<PrinterSettingsPanel />);
    await waitFor(() =>
      expect(screen.getByLabelText(/printer ip/i)).toHaveValue('192.168.1.50')
    );

    fireEvent.change(screen.getByLabelText(/printer ip/i), { target: { value: '192.168.1.60' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(api.setPrintConfig).toHaveBeenCalledWith('192.168.1.60'));

    fireEvent.click(screen.getByRole('button', { name: /test print/i }));
    await waitFor(() => expect(api.testPrint).toHaveBeenCalledWith('192.168.1.60'));
  });

  it('tests the typed IP even before saving (no "not configured" trap)', async () => {
    const api = {
      getPrintConfig: vi.fn().mockResolvedValue(null),
      setPrintConfig: vi.fn(),
      testPrint: vi.fn().mockResolvedValue({ ok: true }),
    };
    // @ts-expect-error test injection
    window.electronAPI = api;

    render(<PrinterSettingsPanel />);
    const input = await screen.findByLabelText(/printer ip/i);
    fireEvent.change(input, { target: { value: '192.168.1.77' } });
    fireEvent.click(screen.getByRole('button', { name: /test print/i }));

    await waitFor(() => expect(api.testPrint).toHaveBeenCalledWith('192.168.1.77'));
    expect(api.setPrintConfig).not.toHaveBeenCalled();
  });
});
