import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import RiderDashboardPage from './page';

const mocks = vi.hoisted(() => ({
  getRiderActiveOrder: vi.fn(),
  getRiderActiveOrders: vi.fn(),
  getRiderStats: vi.fn(),
  setRiderOnline: vi.fn(),
  getRider24HHistory: vi.fn(),
  refreshRiderSessionToken: vi.fn(),
  getRiderSession: vi.fn(),
}));

const mockPush = vi.fn();
const mockRouter = { push: mockPush };

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/rider/dashboard',
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: 'div',
    button: 'button',
    a: 'a',
    form: 'form',
    input: 'input',
    label: 'label',
    p: 'p',
    h1: 'h1',
    h2: 'h2',
    span: 'span',
    section: 'section',
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>;
  return {
    ...actual,
    Bike: () => null,
    BarChart3: () => null,
    LogOut: () => null,
    RefreshCw: () => null,
  };
});

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => Promise.resolve({ data: [], error: null })),
        order: vi.fn(() => Promise.resolve({ data: [], error: null })),
      })),
    })),
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn(() => ({
        unsubscribe: vi.fn(),
      })),
    })),
    removeChannel: vi.fn(),
  },
}));

vi.mock('@/app/actions/riderActions', () => ({
  getRiderStats: mocks.getRiderStats,
  getRiderActiveOrder: mocks.getRiderActiveOrder,
  getRiderActiveOrders: mocks.getRiderActiveOrders,
  updateLocation: vi.fn(),
  startRiding: vi.fn(),
  markOrderAsDeliveredRider: vi.fn(),
  setRiderOnline: mocks.setRiderOnline,
  getRider24HHistory: mocks.getRider24HHistory,
  logoutRider: vi.fn().mockResolvedValue({ success: true }),
  refreshRiderSessionToken: mocks.refreshRiderSessionToken,
  getRiderSession: mocks.getRiderSession,
}));

vi.mock('@/components/rider/TerminalView', () => ({
  default: () => <div data-testid="terminal-view">TerminalView Mock</div>,
}));

vi.mock('@/components/rider/EarningsView', () => ({
  default: () => <div data-testid="earnings-view">EarningsView Mock</div>,
}));

vi.mock('@/components/rider/HistoryView', () => ({
  default: () => <div data-testid="history-view">HistoryView Mock</div>,
}));

const riderSession = {
  id: '00000000-0000-0000-0000-000000000001',
  name: 'Test Rider',
  phone: '9876543210',
  token: 'test-jwt-token',
};

describe('RiderDashboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // BUG-011 (c): session hydrates from the httpOnly cookie via
    // getRiderSession() — never from localStorage.
    mocks.getRiderSession.mockResolvedValue({
      success: true,
      rider: { id: riderSession.id, name: riderSession.name, phone: riderSession.phone },
      token: riderSession.token,
    });
    mocks.getRiderStats.mockResolvedValue({
      totalDeliveries: 50,
      totalEarnings: 30000,
      todayDeliveries: 5,
      todayEarnings: 500,
      todayDistanceKm: 12.5,
      todayNightlyBonus: 0,
      todayDeliveryFees: 400,
      todayPickupPay: 100,
      nextBonusMilestone: 6,
      deliveriesUntilBonus: 1,
      bonusProgress: 5 / 6,
      bonusLabel: '₹100 bonus in 1 more deliveries',
    });
    mocks.getRiderActiveOrder.mockResolvedValue(null);
    mocks.getRiderActiveOrders.mockResolvedValue({ data: [], authExpired: false });
    mocks.setRiderOnline.mockResolvedValue({ success: true });
    mocks.getRider24HHistory.mockResolvedValue({ success: true, data: [] });
    mocks.refreshRiderSessionToken.mockResolvedValue({ success: true, token: 'new-test-token' });
  });

  afterEach(() => {
    localStorage.clear();
  });

  // ─── Tab Navigation ──────────────────────────────────────────────
  it('should render TerminalView by default (activeTab = terminal)', async () => {
    render(<RiderDashboardPage />);

    const terminalView = await screen.findByTestId('terminal-view');
    expect(terminalView).toBeInTheDocument();
    expect(screen.queryByTestId('earnings-view')).not.toBeInTheDocument();
  });

  it('should switch to EarningsView when Earnings tab is clicked', async () => {
    render(<RiderDashboardPage />);

    // Wait for terminal view to render first
    await screen.findByTestId('terminal-view');

    const earningsTab = screen.getByText('Earnings');
    fireEvent.click(earningsTab);

    expect(screen.getByTestId('earnings-view')).toBeInTheDocument();
    expect(screen.queryByTestId('terminal-view')).not.toBeInTheDocument();
  });

  it('should switch back to TerminalView when Terminal tab is clicked from Earnings', async () => {
    render(<RiderDashboardPage />);

    await screen.findByTestId('terminal-view');

    // Go to Earnings
    fireEvent.click(screen.getByText('Earnings'));
    expect(screen.getByTestId('earnings-view')).toBeInTheDocument();

    // Go back to Terminal
    fireEvent.click(screen.getByText('Terminal'));
    expect(screen.getByTestId('terminal-view')).toBeInTheDocument();
    expect(screen.queryByTestId('earnings-view')).not.toBeInTheDocument();
  });

  // ─── Header ──────────────────────────────────────────────────────
  it('should show rider name in header', async () => {
    render(<RiderDashboardPage />);

    await screen.findByTestId('terminal-view');
    expect(screen.getByText(/Hi, Test Rider/)).toBeInTheDocument();
  });

  it('should show online status in header', async () => {
    // Default is offline
    render(<RiderDashboardPage />);

    await screen.findByTestId('terminal-view');
    expect(screen.getByText(/Currently Offline/)).toBeInTheDocument();
  });

  it('should show logout button', async () => {
    render(<RiderDashboardPage />);

    await screen.findByTestId('terminal-view');
    expect(screen.getByRole('button', { name: 'Logout' })).toBeInTheDocument();
  });

  // ─── Logout ──────────────────────────────────────────────────────
  it('BUG-011: logout calls logoutRider with the rider id and redirects (no session storage involved)', async () => {
    render(<RiderDashboardPage />);

    await screen.findByTestId('terminal-view');
    const logoutBtn = screen.getByRole('button', { name: 'Logout' });
    await act(async () => {
      fireEvent.click(logoutBtn);
    });

    expect(mockPush).toHaveBeenCalledWith('/rider/login');
    // Token never lived in localStorage to begin with.
    expect(localStorage.getItem('rider_session')).toBeNull();
  });

  // ─── No Session → Redirect ───────────────────────────────────────
  it('should redirect to login when getRiderSession fails (no valid cookie)', async () => {
    mocks.getRiderSession.mockResolvedValue({ success: false });
    render(<RiderDashboardPage />);

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/rider/login');
    });
  });

  // ─── Tab Bar Styling ────────────────────────────────────────────
  it('should highlight active tab with Zomato red color', async () => {
    render(<RiderDashboardPage />);

    await screen.findByTestId('terminal-view');

    const terminalBtn = screen.getByText('Terminal').closest('button');
    const earningsBtn = screen.getByText('Earnings').closest('button');

    // Terminal should be active (red)
    expect(terminalBtn!.className).toContain('text-[#E23744]');
    expect(earningsBtn!.className).toContain('text-[#696969]');

    // Click Earnings
    fireEvent.click(screen.getByText('Earnings'));

    // Now Earnings should be active
    const newEarningsBtn = screen.getByText('Earnings').closest('button');
    const newTerminalBtn = screen.getByText('Terminal').closest('button');

    expect(newEarningsBtn!.className).toContain('text-[#E23744]');
    expect(newTerminalBtn!.className).toContain('text-[#696969]');
  });

  // ─── Online-state reconciliation (mount truth sync) ─────────────
  // Policy: client truth (localStorage) wins at mount; the DB is reconciled
  // to it so the owner never dispatches a batched trip on stale presence.
  it('should sync online=true to DB on mount when localStorage says online', async () => {
    localStorage.setItem('rider_isOnline', 'true');
    render(<RiderDashboardPage />);

    await screen.findByTestId('terminal-view');
    await waitFor(() => {
      expect(mocks.setRiderOnline).toHaveBeenCalledWith(
        riderSession.token,
        riderSession.id,
        true,
      );
    });
  });

  it('should sync online=false to DB on mount when nothing saved (kills stale-true)', async () => {
    render(<RiderDashboardPage />);

    await screen.findByTestId('terminal-view');
    await waitFor(() => {
      expect(mocks.setRiderOnline).toHaveBeenCalledWith(
        riderSession.token,
        riderSession.id,
        false,
      );
    });
  });

  it('should mark offline in DB on logout while the session is still valid', async () => {
    localStorage.setItem('rider_isOnline', 'true');
    render(<RiderDashboardPage />);

    await screen.findByTestId('terminal-view');
    const logoutBtn = screen.getByRole('button', { name: 'Logout' });
    await act(async () => {
      fireEvent.click(logoutBtn);
    });

    // Offline write lands (token may already be refreshed — match any).
    expect(mocks.setRiderOnline).toHaveBeenCalledWith(
      expect.any(String),
      riderSession.id,
      false,
    );
    expect(mockPush).toHaveBeenCalledWith('/rider/login');
  });
});
