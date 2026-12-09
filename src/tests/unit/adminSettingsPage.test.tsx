import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn(),
  requireAdminSession: vi.fn(),
  getRestoCoordinatesFromDb: vi.fn(),
}));

vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/lib/adminGuard', () => ({ requireAdminSession: mocks.requireAdminSession }));
vi.mock('@/lib/restoLocation', () => ({ getRestoCoordinatesFromDb: mocks.getRestoCoordinatesFromDb }));
vi.mock('@/components/admin/ChangePasswordForm', () => ({ default: () => null }));
vi.mock('@/components/admin/PaymentsSettingsForm', () => ({ default: () => null }));
vi.mock('@/components/admin/RestaurantInfoForm', () => ({ default: () => null }));
vi.mock('@/components/admin/LocationSettingsForm', () => ({ default: () => null }));
vi.mock('@/components/admin/PrinterSettingsTab', () => ({ default: () => null }));
vi.mock('@/components/admin/OrderSettingsForm', () => ({ default: () => null }));
vi.mock('@/components/admin/DeliverySettingsForm', () => ({ default: () => null }));
vi.mock('@/components/admin/TotpSettings', () => ({ default: () => null }));

import AdminSettingsPage from '@/app/admin/settings/page';

function collectText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  const element = node as React.ReactElement<{ children?: React.ReactNode }>;
  return element.props?.children ? collectText(element.props.children) : '';
}

describe('admin settings page (ticket #68 merge)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdminSession.mockResolvedValue(undefined);
    mocks.getRestoCoordinatesFromDb.mockResolvedValue(null);
  });

  it('redirects the old ?tab=payout link to the merged delivery tab', async () => {
    await AdminSettingsPage({ searchParams: Promise.resolve({ tab: 'payout' }) });
    expect(mocks.redirect).toHaveBeenCalledWith('/admin/settings?tab=delivery');
  });

  it('shows one Delivery & payouts tab and no standalone Rider payout tab', async () => {
    const tree = await AdminSettingsPage({ searchParams: Promise.resolve({ tab: 'delivery' }) });
    const text = collectText(tree);
    expect(text).toContain('Delivery & payouts');
    expect(text).not.toContain('Rider payout');
  });
});
