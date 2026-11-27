import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ getMonthlyUsage: vi.fn() }));

vi.mock('@/app/actions/usageActions', () => ({ getMonthlyUsage: mocks.getMonthlyUsage }));

import PlanUsageBanner from '@/components/owner/PlanUsageBanner';

const baseData = {
  ordersUsed: 42,
  planId: 'starter',
  planName: 'Starter',
  priceINR: 999,
  includedOrders: 250,
  unlimited: false,
  overageOrders: 0,
  overageChargeINR: 0,
  priceLocked: false,
  planExpiry: '2027-03-31',
  licenseState: 'active' as const,
  daysUntilExpiry: 200,
  istDay: 15,
  istDaysInMonth: 30,
};

describe('PlanUsageBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('shows days left in the trial instead of an order meter', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, daysUntilExpiry: 24 },
    });
    render(<PlanUsageBanner />);
    expect(await screen.findByText('24 days left in your trial')).toBeInTheDocument();
    expect(screen.queryByText('42 / 250')).not.toBeInTheDocument();
    expect(screen.queryByText(/Day 15 of 30/)).not.toBeInTheDocument();
  });

  it('uses the singular day label on the final day', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, daysUntilExpiry: 1 },
    });
    render(<PlanUsageBanner />);
    expect(await screen.findByText('1 day left in your trial')).toBeInTheDocument();
  });

  it('shows "Trial ended" once the expiry date has passed', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, daysUntilExpiry: 0 },
    });
    render(<PlanUsageBanner />);
    expect(await screen.findByText('Trial ended')).toBeInTheDocument();
  });

  it('renders nothing when the plan has no expiry date', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, daysUntilExpiry: null },
    });
    const { container } = render(<PlanUsageBanner />);
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  it('renders nothing when usage fetch fails', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({ success: false, error: 'x' });
    const { container } = render(<PlanUsageBanner />);
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  it('renders nothing when the action rejects', async () => {
    mocks.getMonthlyUsage.mockRejectedValue(new Error('boom'));
    const { container } = render(<PlanUsageBanner />);
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  it('shows renewal notice within 3 days', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, daysUntilExpiry: 2 },
    });
    render(<PlanUsageBanner />);
    expect(await screen.findByText(/Renewal due in 2 days/)).toBeInTheDocument();
  });

  it('links to UPI and WhatsApp inside the renewal notice when env destinations are set', async () => {
    vi.stubEnv('NEXT_PUBLIC_RENEWAL_UPI', 'owner@upi');
    vi.stubEnv('NEXT_PUBLIC_PLATFORM_WHATSAPP', '919999999999');
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, daysUntilExpiry: 2 },
    });
    render(<PlanUsageBanner />);
    expect((await screen.findByTestId('banner-renewal-upi')).getAttribute('href')).toContain('am=999');
    expect(screen.getByTestId('banner-renewal-wa').getAttribute('href')).toContain('919999999999');
  });

  it('omits renewal links when env destinations are unset', async () => {
    vi.stubEnv('NEXT_PUBLIC_RENEWAL_UPI', '');
    vi.stubEnv('NEXT_PUBLIC_PLATFORM_WHATSAPP', '');
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, daysUntilExpiry: 2 },
    });
    render(<PlanUsageBanner />);
    expect(await screen.findByText(/Renewal due in 2 days/)).toBeInTheDocument();
    expect(screen.queryByTestId('banner-renewal-upi')).not.toBeInTheDocument();
    expect(screen.queryByTestId('banner-renewal-wa')).not.toBeInTheDocument();
  });
});
