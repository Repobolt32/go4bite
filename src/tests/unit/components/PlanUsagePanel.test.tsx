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

  it('shows plan card with price and included orders', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({ success: true, data: baseData });
    render(<PlanUsagePanel />);
    expect(await screen.findByText('Starter')).toBeInTheDocument();
    expect(screen.getByText(/₹999 \/ month/)).toBeInTheDocument();
    expect(screen.getByText(/250 orders included/)).toBeInTheDocument();
  });

  it('shows usage + over-plan line', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({ success: true, data: baseData });
    render(<PlanUsagePanel />);
    expect(await screen.findByText('312 / 250')).toBeInTheDocument();
    expect(screen.getByText(/62 over plan \(₹155\)/)).toBeInTheDocument();
  });

  it('shows UPI statement: 999 + 155 = 1154', async () => {
    mocks.getMonthlyUsage.mockResolvedValue({ success: true, data: baseData });
    render(<PlanUsagePanel />);
    expect(await screen.findByText('Total due — ₹1154')).toBeInTheDocument();
    expect(screen.getByText(/Extra orders — 62 × ₹2.50 = ₹155/)).toBeInTheDocument();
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

  it('hides statement for legacy (no price) but still shows usage', async () => {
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
    expect(await screen.findByText(/orders this month/)).toBeInTheDocument();
    expect(screen.queryByText(/Total due/)).not.toBeInTheDocument();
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
