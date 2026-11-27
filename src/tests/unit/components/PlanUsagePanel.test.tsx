import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ getMonthlyUsage: vi.fn() }));

vi.mock('@/app/actions/usageActions', () => ({ getMonthlyUsage: mocks.getMonthlyUsage }));

import PlanUsagePanel from '@/components/owner/PlanUsagePanel';

const baseData = {
  ordersUsed: 312,
  planId: 'starter',
  planName: 'Starter',
  priceINR: 999,
  includedOrders: 250,
  unlimited: false,
  overageOrders: 62,
  overageChargeINR: 155,
  priceLocked: false,
  planExpiry: '2027-03-31',
  licenseState: 'active' as const,
  daysUntilExpiry: 200,
  istDay: 15,
  istDaysInMonth: 30,
};

describe('PlanUsagePanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows plan card with price but no order allowance', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({ success: true, data: baseData });
    render(<PlanUsagePanel />);
    expect(await screen.findByText('Starter')).toBeInTheDocument();
    expect(screen.getByText(/₹999 \/ month/)).toBeInTheDocument();
    expect(screen.queryByText(/250 orders included/)).not.toBeInTheDocument();
  });

  it('shows days left in the trial and drops the order meter and statement', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, daysUntilExpiry: 24 },
    });
    render(<PlanUsagePanel />);
    expect(await screen.findByText('24 days left in your trial')).toBeInTheDocument();
    expect(screen.queryByText('312 / 250')).not.toBeInTheDocument();
    expect(screen.queryByText(/62 over plan/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('statement-card')).not.toBeInTheDocument();
    expect(screen.queryByText(/Day 15 of 30/)).not.toBeInTheDocument();
  });

  it('shows founding-member price lock when priceLocked', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, priceLocked: true },
    });
    render(<PlanUsagePanel />);
    expect(await screen.findByText(/price locked/i)).toBeInTheDocument();
  });

  it('shows renewal notice within 3 days', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, daysUntilExpiry: 2 },
    });
    render(<PlanUsagePanel />);
    expect(await screen.findByText(/Renewal due in 2 days/)).toBeInTheDocument();
  });

  it('shows the trial counter for a legacy plan with no price', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: {
        ...baseData,
        planId: null,
        planName: 'Legacy',
        priceINR: null,
        includedOrders: null,
        unlimited: true,
        overageOrders: 0,
        overageChargeINR: 0,
      },
    });
    render(<PlanUsagePanel />);
    expect(await screen.findByText('200 days left in your trial')).toBeInTheDocument();
    expect(screen.getByText(/Custom pricing/)).toBeInTheDocument();
    expect(screen.queryByTestId('statement-card')).not.toBeInTheDocument();
  });

  it('says the trial period is not set when plan_expiry is missing', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, planExpiry: null, daysUntilExpiry: null },
    });
    render(<PlanUsagePanel />);
    expect(await screen.findByText('Trial period not set')).toBeInTheDocument();
  });

  it('shows friendly failure state when usage is unavailable', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({ success: false, error: 'x' });
    render(<PlanUsagePanel />);
    expect(await screen.findByText(/Usage unavailable/)).toBeInTheDocument();
  });

  it('shows Pro fair-use line (credit-system.md Rule 4)', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: {
        ...baseData,
        planId: 'pro',
        planName: 'Pro',
        priceINR: 6999,
        includedOrders: null,
        unlimited: true,
        overageOrders: 0,
        overageChargeINR: 0,
      },
    });
    render(<PlanUsagePanel />);
    expect(await screen.findByText(/Unlimited orders \(fair use 10,000\/mo\)/)).toBeInTheDocument();
  });

  it('links to UPI and WhatsApp with the plan price inside the renewal notice', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, daysUntilExpiry: 2 },
    });
    render(<PlanUsagePanel upiId="owner@upi" platformWhatsApp="919999999999" />);
    const upi = await screen.findByTestId('renewal-upi');
    expect(upi.getAttribute('href')).toContain('am=999');
    const wa = screen.getByTestId('renewal-wa');
    expect(wa.getAttribute('href')).toContain(encodeURIComponent('₹999'));
  });

  it('omits renewal links when destinations are not configured', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, daysUntilExpiry: 2 },
    });
    render(<PlanUsagePanel />);
    expect(await screen.findByTestId('renewal-notice')).toBeInTheDocument();
    expect(screen.queryByTestId('renewal-upi')).not.toBeInTheDocument();
    expect(screen.queryByTestId('renewal-wa')).not.toBeInTheDocument();
  });

  it('hides the renewal notice outside 3 days', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({ success: true, data: baseData });
    render(<PlanUsagePanel upiId="owner@upi" platformWhatsApp="919999999999" />);
    expect(await screen.findByText('Starter')).toBeInTheDocument();
    expect(screen.queryByTestId('renewal-notice')).not.toBeInTheDocument();
  });

  it('links to UPI without an amount when the price is unknown', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({
      success: true,
      data: { ...baseData, priceINR: null, daysUntilExpiry: 2 },
    });
    render(<PlanUsagePanel upiId="owner@upi" platformWhatsApp="919999999999" />);
    const upi = await screen.findByTestId('renewal-upi');
    expect(upi.getAttribute('href')).not.toContain('am=');
  });
});
