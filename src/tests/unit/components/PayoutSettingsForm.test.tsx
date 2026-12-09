import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  mockGetAppSettings: vi.fn(),
  mockGetRestaurantSettings: vi.fn(),
  mockUpdateAppSettings: vi.fn(),
  mockUpdateOperatingHours: vi.fn(),
  mockPush: vi.fn(),
}));

vi.mock('@/app/actions/settingsActions', () => ({
  getAppSettings: mocks.mockGetAppSettings,
  updateAppSettings: mocks.mockUpdateAppSettings,
}));

vi.mock('@/app/actions/ownerActions', () => ({
  getRestaurantSettings: mocks.mockGetRestaurantSettings,
  updateOperatingHours: mocks.mockUpdateOperatingHours,
}));

vi.mock('@/components/ui/ToastProvider', () => ({
  useToast: () => ({ push: mocks.mockPush }),
}));

import PayoutSettingsForm from '@/components/admin/PayoutSettingsForm';

describe('PayoutSettingsForm (collapsed into DeliverySettingsForm)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mockGetAppSettings.mockResolvedValue({
      success: true,
      data: { delivery_flat_upto_2_km: 20, delivery_per_km_above_2: 12 },
    });
    mocks.mockGetRestaurantSettings.mockResolvedValue({
      success: true,
      data: { open_time: null, close_time: null },
    });
  });

  it('renders the merged Delivery & payouts form', async () => {
    render(<PayoutSettingsForm />);

    expect(screen.getByRole('heading', { name: /delivery & payouts/i })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText('Flat charge up to 2 km (₹)')).toHaveValue(20);
      expect(screen.getByLabelText('Per-km rate above 2 km (₹/km)')).toHaveValue(12);
    });
  });
});
