import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
}));

vi.mock('@/lib/adminGuard', () => ({
  requireAdminSession: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/restoLocation', () => ({
  getRestoCoordinatesFromDb: vi.fn().mockResolvedValue({ lat: 24.8, lng: 85.0 }),
}));

vi.mock('@/components/admin/DeliverySettingsForm', () => ({
  default: () => <div data-testid="merged-delivery-settings">Merged Delivery Form</div>,
}));
vi.mock('@/components/admin/RestaurantInfoForm', () => ({ default: () => <div /> }));
vi.mock('@/components/admin/LocationSettingsForm', () => ({ default: () => <div /> }));
vi.mock('@/components/admin/OrderSettingsForm', () => ({ default: () => <div /> }));
vi.mock('@/components/admin/PrinterSettingsTab', () => ({ default: () => <div /> }));
vi.mock('@/components/admin/PaymentsSettingsForm', () => ({ default: () => <div /> }));
vi.mock('@/components/admin/ChangePasswordForm', () => ({ default: () => <div /> }));
vi.mock('@/components/admin/TotpSettings', () => ({ default: () => <div /> }));

import AdminSettingsPage from '@/app/admin/settings/page';

describe('AdminSettingsPage merged Delivery & payouts tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redirects ?tab=payout to ?tab=delivery so old links never 404', async () => {
    await expect(
      AdminSettingsPage({ searchParams: Promise.resolve({ tab: 'payout' }) }),
    ).rejects.toThrow('NEXT_REDIRECT:/admin/settings?tab=delivery');
    expect(mocks.redirect).toHaveBeenCalledWith('/admin/settings?tab=delivery');
  });

  it('renders a single "Delivery & payouts" nav tab and mounts DeliverySettingsForm', async () => {
    const ui = await AdminSettingsPage({ searchParams: Promise.resolve({ tab: 'delivery' }) });
    render(ui);

    expect(screen.getByRole('link', { name: /delivery & payouts/i })).toHaveAttribute(
      'href',
      '/admin/settings?tab=delivery',
    );
    expect(screen.queryByRole('link', { name: /^rider payout$/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('merged-delivery-settings')).toBeInTheDocument();
  });
});
