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

import PayoutSettingsForm from '@/components/admin/PayoutSettingsForm';

describe('PayoutSettingsForm (merged into delivery & payouts)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAppSettings.mockResolvedValue({
      success: true,
      data: { delivery_flat_upto_2_km: 30, delivery_per_km_above_2: 20 },
    });
    mocks.getRestaurantSettings.mockResolvedValue({
      success: true,
      data: { open_time: null, close_time: null },
    });
    mocks.updateAppSettings.mockResolvedValue({ success: true });
    mocks.updateOperatingHours.mockResolvedValue({ success: true });
  });

  it('renders the one merged form and saves the unified delivery charge', async () => {
    render(<PayoutSettingsForm />);

    const flat = await screen.findByLabelText('Flat charge up to 2 km (₹)') as HTMLInputElement;
    expect(flat.value).toBe('30');
    expect(screen.getByLabelText('Per-km rate above 2 km (₹/km)')).toHaveValue(20);

    fireEvent.change(flat, { target: { value: '35' } });
    fireEvent.click(screen.getByRole('button', { name: /save delivery settings/i }));

    await waitFor(() => {
      expect(mocks.updateAppSettings).toHaveBeenCalledWith({
        delivery_flat_upto_2_km: 35,
        delivery_per_km_above_2: 20,
      });
    });
    expect(mocks.push).toHaveBeenCalledWith('Delivery settings saved.', 'success');
  });
});
