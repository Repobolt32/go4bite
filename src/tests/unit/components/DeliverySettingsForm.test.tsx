import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getAppSettings: vi.fn(),
  getRestaurantSettings: vi.fn(),
  updateAppSettings: vi.fn(),
  updateOperatingHours: vi.fn(),
  push: vi.fn(),
}));

vi.mock('@/app/actions/settingsActions', () => ({ getAppSettings: mocks.getAppSettings, updateAppSettings: mocks.updateAppSettings }));
vi.mock('@/app/actions/ownerActions', () => ({ getRestaurantSettings: mocks.getRestaurantSettings, updateOperatingHours: mocks.updateOperatingHours }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ push: mocks.push }) }));

import DeliverySettingsForm from '@/components/admin/DeliverySettingsForm';

describe('DeliverySettingsForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAppSettings.mockResolvedValue({
      success: true,
      data: { delivery_flat_upto_2_km: 20, delivery_per_km_above_2: 12 },
    });
    mocks.getRestaurantSettings.mockResolvedValue({
      success: true,
      data: { open_time: '09:00:00', close_time: '22:00:00' },
    });
  });

  it('loads unified delivery rates, normalizes HH:MM:SS → HH:MM, and shows live preview', async () => {
    render(<DeliverySettingsForm />);
    await waitFor(() => expect(screen.getByLabelText('Opens at')).toHaveValue('09:00'));
    expect(screen.getByLabelText('Closes at')).toHaveValue('22:00');
    expect(screen.getByLabelText('Flat charge up to 2 km (₹)')).toHaveValue(20);
    expect(screen.getByLabelText('Per-km rate above 2 km (₹/km)')).toHaveValue(12);
    expect(screen.getByTestId('delivery-rate-preview')).toHaveTextContent('Customer pays ₹20 · Rider earns ₹20');
    expect(screen.getByTestId('delivery-rate-preview')).toHaveTextContent('Customer pays ₹40 · Rider earns ₹40');
  });

  it('updates live preview as rates change and rejects 2 * rate < flat without calling the server', async () => {
    render(<DeliverySettingsForm />);
    const flat = await screen.findByLabelText('Flat charge up to 2 km (₹)');
    const rate = screen.getByLabelText('Per-km rate above 2 km (₹/km)');
    await waitFor(() => expect(flat).toHaveValue(20));

    fireEvent.change(rate, { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: /save delivery settings/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/at least ₹10\/km/i));
    expect(mocks.updateAppSettings).not.toHaveBeenCalled();
    expect(mocks.updateOperatingHours).not.toHaveBeenCalled();
  });

  it('saves unified delivery settings then operating hours and toasts success', async () => {
    mocks.updateAppSettings.mockResolvedValue({ success: true });
    mocks.updateOperatingHours.mockResolvedValue({ success: true });
    render(<DeliverySettingsForm />);
    await waitFor(() => expect(screen.getByLabelText('Opens at')).toHaveValue('09:00'));

    fireEvent.change(screen.getByLabelText('Flat charge up to 2 km (₹)'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('Per-km rate above 2 km (₹/km)'), { target: { value: '20' } });
    expect(screen.getByTestId('delivery-rate-preview')).toHaveTextContent('Customer pays ₹66 · Rider earns ₹66');

    fireEvent.click(screen.getByRole('button', { name: /save delivery settings/i }));
    await waitFor(() => expect(mocks.updateAppSettings).toHaveBeenCalledWith({
      delivery_flat_upto_2_km: 30,
      delivery_per_km_above_2: 20,
    }));
    expect(mocks.updateOperatingHours).toHaveBeenCalledWith('09:00', '22:00');
    expect(mocks.push).toHaveBeenCalledWith(expect.stringMatching(/saved/i), 'success');
  });

  it('blocks saving and shows a load error when settings cannot be read', async () => {
    mocks.getAppSettings.mockResolvedValue({ success: false, error: 'Database unreachable' });
    render(<DeliverySettingsForm />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load current delivery settings/i);
    const save = screen.getByRole('button', { name: /save delivery settings/i });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    const form = save.closest('form');
    if (form) fireEvent.submit(form);
    expect(mocks.updateAppSettings).not.toHaveBeenCalled();
    expect(mocks.updateOperatingHours).not.toHaveBeenCalled();
  });
});
