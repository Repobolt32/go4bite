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

describe('DeliverySettingsForm (merged delivery & payouts)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAppSettings.mockResolvedValue({
      success: true,
      data: { delivery_flat_upto_2_km: 40, delivery_per_km_above_2: 20 },
    });
    mocks.getRestaurantSettings.mockResolvedValue({
      success: true,
      data: { open_time: '09:00:00', close_time: '22:00:00' },
    });
  });

  it('loads the unified charge and normalizes HH:MM:SS → HH:MM into the inputs', async () => {
    render(<DeliverySettingsForm />);
    await waitFor(() => expect(screen.getByLabelText('Opens at')).toHaveValue('09:00'));
    expect(screen.getByLabelText('Closes at')).toHaveValue('22:00');
    expect(screen.getByLabelText('Flat charge up to 2 km (₹)')).toHaveValue(40);
    expect(screen.getByLabelText('Per-km rate above 2 km (₹/km)')).toHaveValue(20);
  });

  it('shows a live preview where the customer charge equals the rider earning', async () => {
    render(<DeliverySettingsForm />);
    const flat = await screen.findByLabelText('Flat charge up to 2 km (₹)');
    await waitFor(() => expect(flat).toHaveValue(40));
    expect(screen.getByTestId('fee-preview-2km')).toHaveTextContent('Customer pays ₹40 · Rider earns ₹40');
    expect(screen.getByTestId('fee-preview-5km')).toHaveTextContent('Customer pays ₹100 · Rider earns ₹100');

    fireEvent.change(flat, { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText('Per-km rate above 2 km (₹/km)'), { target: { value: '12.5' } });
    expect(screen.getByTestId('fee-preview-2km')).toHaveTextContent('Customer pays ₹25 · Rider earns ₹25');
    expect(screen.getByTestId('fee-preview-5km')).toHaveTextContent('Customer pays ₹63 · Rider earns ₹63');
  });

  it('shows the boundary error without calling the server when 2 × rate < flat', async () => {
    render(<DeliverySettingsForm />);
    const flat = await screen.findByLabelText('Flat charge up to 2 km (₹)');
    await waitFor(() => expect(flat).toHaveValue(40));
    fireEvent.change(flat, { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('Per-km rate above 2 km (₹/km)'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: /save delivery settings/i }));
    await waitFor(() => expect(screen.getByText(/at least ₹15\/km/i)).toBeVisible());
    expect(mocks.updateAppSettings).not.toHaveBeenCalled();
    expect(mocks.updateOperatingHours).not.toHaveBeenCalled();
  });

  it('saves the unified pair then hours', async () => {
    mocks.updateAppSettings.mockResolvedValue({ success: true });
    mocks.updateOperatingHours.mockResolvedValue({ success: true });
    render(<DeliverySettingsForm />);
    await waitFor(() => expect(screen.getByLabelText('Opens at')).toHaveValue('09:00'));
    fireEvent.click(screen.getByRole('button', { name: /save delivery settings/i }));
    await waitFor(() => expect(mocks.updateAppSettings).toHaveBeenCalledWith({
      delivery_flat_upto_2_km: 40,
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
