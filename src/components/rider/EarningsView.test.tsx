import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import EarningsView from './EarningsView';

vi.mock('framer-motion', () => ({
  motion: {
    div: 'div',
    button: 'button',
    p: 'p',
    span: 'span',
    section: 'section',
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('./WeeklyChart', () => ({
  default: ({ data }: { data: Array<{ date: string; deliveries: number; total: number }> }) => (
    <div data-testid="weekly-chart" data-days={String(data.length)}>
      WeeklyChart Mock
    </div>
  ),
}));

const mocks = vi.hoisted(() => ({
  getRiderEarningHistory: vi.fn(),
}));

vi.mock('@/app/actions/riderActions', () => ({
  getRiderEarningHistory: mocks.getRiderEarningHistory,
}));

vi.mock('@/lib/payout', () => ({
  getPayoutWeekday: () => 4,
  getNextPayoutDate: () => '2026-05-28',
  formatPayoutDate: () => 'Thursday, 28 May',
}));

const emptyResult = {
  weekly: [
    { date: '2026-05-25', deliveries: 0, deliveryFees: 0, pickupPay: 0, bonus: 0, total: 0 },
    { date: '2026-05-26', deliveries: 0, deliveryFees: 0, pickupPay: 0, bonus: 0, total: 0 },
    { date: '2026-05-27', deliveries: 0, deliveryFees: 0, pickupPay: 0, bonus: 0, total: 0 },
    { date: '2026-05-28', deliveries: 0, deliveryFees: 0, pickupPay: 0, bonus: 0, total: 0 },
    { date: '2026-05-29', deliveries: 0, deliveryFees: 0, pickupPay: 0, bonus: 0, total: 0 },
    { date: '2026-05-30', deliveries: 0, deliveryFees: 0, pickupPay: 0, bonus: 0, total: 0 },
    { date: '2026-05-31', deliveries: 0, deliveryFees: 0, pickupPay: 0, bonus: 0, total: 0 },
  ],
  weekTotal: { deliveries: 0, earnings: 0, bonus: 0, total: 0 },
};

const populatedResult = {
  weekly: [
    { date: '2026-05-25', deliveries: 0, deliveryFees: 0, pickupPay: 0, bonus: 0, total: 0 },
    { date: '2026-05-26', deliveries: 3, deliveryFees: 250, pickupPay: 30, bonus: 0, total: 280 },
    { date: '2026-05-27', deliveries: 0, deliveryFees: 0, pickupPay: 0, bonus: 0, total: 0 },
    { date: '2026-05-28', deliveries: 5, deliveryFees: 400, pickupPay: 50, bonus: 0, total: 450 },
    { date: '2026-05-29', deliveries: 6, deliveryFees: 500, pickupPay: 60, bonus: 100, total: 660 },
    { date: '2026-05-30', deliveries: 2, deliveryFees: 150, pickupPay: 20, bonus: 0, total: 170 },
    { date: '2026-05-31', deliveries: 4, deliveryFees: 300, pickupPay: 40, bonus: 0, total: 340 },
  ],
  weekTotal: { deliveries: 20, earnings: 1600, bonus: 100, total: 1700 },
};

const penaltyResult = {
  ...populatedResult,
  penalties: [
    {
      orderId: '11111111-2222-3333-4444-555555555555',
      friendlyId: 'A12',
      amount: 410,
      reason: '410',
      confirmedAt: '2026-05-28T12:00:00.000Z',
    },
    {
      orderId: '99999999-8888-7777-6666-555555555555',
      friendlyId: null,
      amount: 30,
      reason: 'Food not handed back',
      confirmedAt: '2026-05-29T09:00:00.000Z',
    },
  ],
  weekPreview: {
    deliveredEarnings: 1600,
    cancelledLegEarnings: 49,
    returnLegEarnings: 49,
    penaltyTotal: 440,
    netTotal: 1258,
  },
};

const defaultProps = {
  riderId: '00000000-0000-0000-0000-000000000001',
  todayEarnings: 500,
  todayDeliveries: 3,
  todayDistanceKm: 12.5,
};

describe('EarningsView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: emptyResult });
  });

  // ─── Loading State ────────────────────────────────────────────────
  it('should show loading skeleton initially', async () => {
    // Don't resolve the promise yet
    mocks.getRiderEarningHistory.mockReturnValue(new Promise(() => { }));

    render(<EarningsView {...defaultProps} />);

    // Loading skeleton has animate-pulse class
    expect(screen.getByText(/Today's Earnings/i)).toBeInTheDocument();
    const loadingBars = document.querySelectorAll('.animate-pulse');
    expect(loadingBars.length).toBeGreaterThanOrEqual(1);
  });

  // ─── Today Summary Card ────────────────────────────────────────────
  it('should render today earnings summary card', async () => {
    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.getByText("Today's Earnings")).toBeInTheDocument();
    // formatCurrency(500) = ₹500
    expect(screen.getByText('₹500')).toBeInTheDocument();
    expect(screen.getByText(/3 deliveries/)).toBeInTheDocument();
    expect(screen.getByText(/12.5 km/)).toBeInTheDocument();
  });

  it('should not show bonus or fee breakdown in summary', async () => {
    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.queryByText(/Bonus:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Pickup Pay/)).not.toBeInTheDocument();
  });

  // ─── Weekly Chart Integration ─────────────────────────────────────
  it('should render WeeklyChart when loaded', async () => {
    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.getByTestId('weekly-chart')).toBeInTheDocument();
  });

  it('should pass correct number of days to WeeklyChart', async () => {
    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    const chart = screen.getByTestId('weekly-chart');
    expect(chart.getAttribute('data-days')).toBe('7');
  });

  // ─── Daily Breakdown Accordion ─────────────────────────────────────
  it('should render daily breakdown accordion headers', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: populatedResult });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.getByText('Daily Breakdown')).toBeInTheDocument();

    // Only days with deliveries > 0 should appear, reversed order
    // populatedResult has deliveries on days: 26, 28, 29, 30, 31
    // Reversed => 31, 30, 29, 28, 26
    expect(screen.getByText(/4 orders/)).toBeInTheDocument();
    expect(screen.getByText(/2 orders/)).toBeInTheDocument();
    expect(screen.getByText(/6 orders/)).toBeInTheDocument();
    expect(screen.getByText(/5 orders/)).toBeInTheDocument();
    expect(screen.getByText(/3 orders/)).toBeInTheDocument();
  });

  it('should expand accordion on click', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: populatedResult });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    // Click on the first accordion header (latest day with deliveries = day 31, 4 orders)
    const headers = screen.getAllByRole('button');
    const firstDayBtn = headers[0]; // First accordion button

    await act(async () => {
      fireEvent.click(firstDayBtn);
    });

    // Should show expanded content
    expect(screen.getByText('Orders')).toBeInTheDocument();
  });

  it('should collapse accordion on second click', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: populatedResult });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    const headers = screen.getAllByRole('button');
    const firstDayBtn = headers[0];

    await act(async () => {
      fireEvent.click(firstDayBtn);
    });
    expect(screen.getByText('Orders')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(firstDayBtn);
    });
    // After AnimatePresence exit, we need to wait; in mock, children are always rendered
    // The key check is that the expanded state toggles
    // Since we mock AnimatePresence to always render children, we check for presence
    expect(screen.queryByText('Orders')).not.toBeInTheDocument();
  });

  it('should not show Nightly Bonus in expanded accordion', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: populatedResult });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    // Find the day with bonus (day 29, 6 deliveries, bonus 100)
    // In reversed order, it should be the 3rd button
    const headers = screen.getAllByRole('button');

    // Click the day with 6 orders (bonus day)
    const bonusDayBtn = headers[2]; // 3rd in reversed list = day 29
    await act(async () => {
      fireEvent.click(bonusDayBtn);
    });

    expect(screen.getByText('Orders')).toBeInTheDocument();
    expect(screen.queryByText('Nightly Bonus')).not.toBeInTheDocument();
  });

  it('should not show Nightly Bonus when bonus is 0', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: populatedResult });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    const headers = screen.getAllByRole('button');

    // Click day with 4 orders (day 31, no bonus)
    const noBonusDayBtn = headers[0];
    await act(async () => {
      fireEvent.click(noBonusDayBtn);
    });

    expect(screen.queryByText('Nightly Bonus')).not.toBeInTheDocument();
  });

  // ─── Empty State ──────────────────────────────────────────────────
  it('should show "No deliveries this week yet" when all days are empty', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: emptyResult });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.getByText('No deliveries this week yet')).toBeInTheDocument();
  });

  // ─── Week Total Footer ────────────────────────────────────────────
  it('should show week total footer when total > 0', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: populatedResult });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.getByText('This Week')).toBeInTheDocument();
    expect(screen.getByText('₹1,700')).toBeInTheDocument();
    expect(screen.getByText(/20 deliveries/)).toBeInTheDocument();
  });

  it('should not show week total footer when total is 0', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: emptyResult });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.queryByText(/This Week.*₹/)).toBeNull();
  });

  it('shows settlement net total in footer, not delivered-only total', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: penaltyResult });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    const footer = screen.getByTestId('week-total-footer');
    expect(within(footer).getByText('₹1,258')).toBeInTheDocument();
    expect(within(footer).queryByText('₹1,700')).not.toBeInTheDocument();
  });

  // ─── Edge Cases ──────────────────────────────────────────────────
  it('should handle zero today earnings', async () => {
    await act(async () => {
      render(<EarningsView {...defaultProps} todayEarnings={0} todayDeliveries={0} todayDistanceKm={0} />);
    });

    expect(screen.getByText('₹0')).toBeInTheDocument();
    expect(screen.getByText(/0 deliveries/)).toBeInTheDocument();
  });

  it('should fetch earning history on mount', async () => {
    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(mocks.getRiderEarningHistory).toHaveBeenCalledWith(defaultProps.riderId, undefined);
    expect(mocks.getRiderEarningHistory).toHaveBeenCalledTimes(1);
  });

  it('should refresh when riderId changes', async () => {
    const { rerender } = await act(async () => {
      return render(<EarningsView {...defaultProps} />);
    });

    expect(mocks.getRiderEarningHistory).toHaveBeenCalledTimes(1);

    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: populatedResult });
    await act(async () => {
      rerender(<EarningsView {...defaultProps} riderId="different-rider-id" />);
    });

    expect(mocks.getRiderEarningHistory).toHaveBeenCalledTimes(2);
    expect(mocks.getRiderEarningHistory).toHaveBeenLastCalledWith('different-rider-id', undefined);
  });

  it('shows the next payout date line', async () => {
    await act(async () => {
      render(<EarningsView riderId="r1" todayEarnings={0} todayDeliveries={0} todayDistanceKm={0} />);
    });
    expect(screen.getByText(/next payout/i)).toBeInTheDocument();
    expect(screen.getByTestId('next-payout-date')).toHaveTextContent('Thursday, 28 May');
  });

  // ─── Penalty Deductions ──────────────────────────────────────────
  it('renders the deductions card with order, amount and net week', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: penaltyResult });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.getByTestId('penalty-deductions')).toBeInTheDocument();
    expect(screen.getByText('Order #A12')).toBeInTheDocument();
    expect(screen.getByText('Order #99999999')).toBeInTheDocument();
    expect(screen.getByText('−₹410')).toBeInTheDocument();
    expect(screen.getByText('−₹30')).toBeInTheDocument();
    // Numeric-only reasons are replaced with human copy.
    expect(screen.getByText(/Food return penalty/)).toBeInTheDocument();
    // Non-numeric reasons are shown verbatim.
    expect(screen.getByText(/Food not handed back/)).toBeInTheDocument();
    // Preview lines: week earnings 1600 delivered + 49 cancelled = 1649
    expect(screen.getByText('Week earnings')).toBeInTheDocument();
    expect(screen.getByText('₹1,649')).toBeInTheDocument();
    expect(screen.getByText('Return legs')).toBeInTheDocument();
    expect(screen.getByText('₹49')).toBeInTheDocument();
    expect(screen.getByText('Penalties')).toBeInTheDocument();
    expect(screen.getByText('−₹440')).toBeInTheDocument();
    // Net line: 1600 + 49 + 49 − 440 = 1258
    expect(screen.getByText('Net this week')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('penalty-deductions')).getByText('₹1,258')
    ).toBeInTheDocument();
  });

  it('styles the net line red when the week nets negative', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({
      success: true,
      data: {
        ...penaltyResult,
        weekPreview: { ...penaltyResult.weekPreview, netTotal: -145 },
      },
    });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    const netValue = within(screen.getByTestId('penalty-deductions')).getByText('-₹145');
    expect(netValue.className).toContain('text-[#E23744]');
  });

  it('hides the deductions card when the week has no penalties', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({ success: true, data: populatedResult });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.queryByTestId('penalty-deductions')).not.toBeInTheDocument();
  });

  it('shows remaining balance against net, not delivered-only total', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({
      success: true,
      data: {
        ...penaltyResult,
        settledAmount: 69,
        settledAt: '2026-05-28T10:00:00.000Z',
        settlementNotes: null,
      },
    });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.getByTestId('settlement-partial')).toBeInTheDocument();
    expect(screen.getByText(/Paid ₹69 of ₹1,258/)).toBeInTheDocument();
    expect(screen.getByText(/Remaining ₹1,189/)).toBeInTheDocument();
    expect(screen.getByText(/nets ₹1,258 after ₹440 in penalties/)).toBeInTheDocument();
  });

  it('shows rider owes owner when the paid amount exceeds the net', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({
      success: true,
      data: {
        ...penaltyResult,
        weekPreview: { ...penaltyResult.weekPreview, netTotal: -145 },
        settledAmount: 69,
        settledAt: '2026-05-28T10:00:00.000Z',
        settlementNotes: null,
      },
    });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.getByTestId('settlement-owes')).toBeInTheDocument();
    expect(screen.getByText(/Owe ₹214/)).toBeInTheDocument();
    expect(screen.queryByText(/Partial Settlement Done/)).not.toBeInTheDocument();
  });

  it('shows fully settled when balance is zero', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({
      success: true,
      data: {
        ...penaltyResult,
        settledAmount: 1258,
        settledAt: '2026-05-28T10:00:00.000Z',
        settlementNotes: null,
      },
    });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.getByTestId('settlement-settled')).toBeInTheDocument();
    expect(screen.queryByText(/Partial Settlement Done/)).not.toBeInTheDocument();
  });

  it('forwards the session token to the earnings action', async () => {
    await act(async () => {
      render(<EarningsView {...defaultProps} sessionToken="tok-1" />);
    });

    expect(mocks.getRiderEarningHistory).toHaveBeenCalledWith(defaultProps.riderId, 'tok-1');
  });

  it('shows an error card and hides settlement totals when the action fails', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue({
      success: true,
      data: {
        ...penaltyResult,
        settledAmount: 1258,
        settledAt: '2026-05-28T10:00:00.000Z',
        settlementNotes: null,
      },
    });

    const { rerender } = await act(async () => {
      return render(<EarningsView {...defaultProps} />);
    });

    // Populated success render proves the settlement badge, footer and
    // deductions sections are present before the failing refetch.
    expect(screen.getByTestId('settlement-settled')).toBeInTheDocument();
    expect(screen.getByTestId('week-total-footer')).toBeInTheDocument();
    expect(screen.getByTestId('penalty-deductions')).toBeInTheDocument();

    mocks.getRiderEarningHistory.mockResolvedValue({
      success: false,
      error: 'Could not load earnings',
    });

    await act(async () => {
      rerender(<EarningsView {...defaultProps} riderId="different-rider-id" />);
    });

    expect(screen.getByTestId('earnings-error')).toHaveTextContent('Could not load earnings');
    // These were rendered by the prior success payload; their absence now
    // proves the !error gates, not the empty state.
    expect(screen.queryByTestId('settlement-settled')).not.toBeInTheDocument();
    expect(screen.queryByTestId('settlement-partial')).not.toBeInTheDocument();
    expect(screen.queryByTestId('settlement-owes')).not.toBeInTheDocument();
    expect(screen.queryByTestId('week-total-footer')).not.toBeInTheDocument();
    expect(screen.queryByTestId('penalty-deductions')).not.toBeInTheDocument();
    // Today's Earnings is independent of the failing action.
    expect(screen.getByText("Today's Earnings")).toBeInTheDocument();
    expect(screen.getByText('₹500')).toBeInTheDocument();
  });
});
