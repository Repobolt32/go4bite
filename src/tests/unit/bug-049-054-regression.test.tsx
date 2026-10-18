import { render, screen, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mockGetRiderLocation = vi.fn();

vi.mock('@/app/actions/trackActions', () => ({
  getRiderLocationForOrder: (...args: unknown[]) => mockGetRiderLocation(...args),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) => <div {...props}>{children}</div>,
    button: ({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) => <button {...props}>{children}</button>,
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>;
  const Mock = (props: Record<string, unknown>) => <div {...props} />;
  return {
    ...actual,
    CheckCircle2: Mock,
    ChefHat: Mock,
    Truck: Mock,
    Package: Mock,
    AlertCircle: Mock,
    Wifi: Mock,
    Phone: Mock,
    Map: Mock,
    Clock: Mock,
    UtensilsCrossed: Mock,
    Maximize2: Mock,
    Minimize2: Mock,
  };
});

let channelSubscribeCallback: ((status: string) => void) | null = null;
const mockUnsubscribe = vi.fn();
const mockRemoveChannel = vi.fn();

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          single: vi.fn(() => Promise.resolve({ data: null, error: null })),
        })),
      })),
    })),
    channel: vi.fn(() => ({
      on: vi.fn(() => ({
        subscribe: vi.fn((cb?: (status: string) => void) => {
          if (cb) channelSubscribeCallback = cb;
          return { unsubscribe: mockUnsubscribe };
        }),
      })),
      subscribe: vi.fn((cb?: (status: string) => void) => {
        if (cb) channelSubscribeCallback = cb;
        return { unsubscribe: mockUnsubscribe };
      }),
    })),
    removeChannel: (...args: unknown[]) => mockRemoveChannel(...args),
  },
}));

vi.mock('@/lib/distance', () => ({
  calculateETA: vi.fn(() => 15),
}));

describe('BUG-049 OrderTracker poll interval leak', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockGetRiderLocation.mockReset();
    channelSubscribeCallback = null;
    mockUnsubscribe.mockClear();
    mockRemoveChannel.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('clears poll interval on unmount even when initial fetch is pending', async () => {
    let resolveDeferred!: (val: unknown) => void;
    const deferred = new Promise<unknown>((resolve) => { resolveDeferred = resolve; });
    mockGetRiderLocation.mockReturnValue(deferred);

    const clearIntervalSpy = vi.spyOn(global, 'clearInterval');
    const setIntervalSpy = vi.spyOn(global, 'setInterval');

    const { default: OrderTracker } = await import('@/components/OrderTracker');
    const { unmount } = render(<OrderTracker orderId="order-049" initialStatus="out_for_delivery" />);

    expect(mockGetRiderLocation).toHaveBeenCalledTimes(1);

    // Unmount while fetch is still pending
    unmount();

    // Resolve fetch after unmount — buggy code creates interval now and leaks
    await act(async () => {
      resolveDeferred({ riderId: 'r1', location: { lat: 1, lng: 1 } });
      await deferred;
    });

    // Give any microtasks a chance
    await act(async () => { vi.advanceTimersByTime(0); });

    const intervalsCreated = setIntervalSpy.mock.calls.length;
    const clears = clearIntervalSpy.mock.calls.length;

    // After fix, no interval should leak. Either no interval created after cancel, or it was cleared.
    // Before fix, interval is created and not cleared -> setInterval called, clear not called for it.
    if (intervalsCreated > 0) {
      expect(clears).toBeGreaterThanOrEqual(intervalsCreated);
    }

    // Also ensure polling does not continue after unmount
    mockGetRiderLocation.mockClear();
    await act(async () => { vi.advanceTimersByTime(11000); });
    expect(mockGetRiderLocation).not.toHaveBeenCalled();

    clearIntervalSpy.mockRestore();
    setIntervalSpy.mockRestore();
  });
});

describe('BUG-050 trailingTimerRef leak', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockGetRiderLocation.mockReset();
    mockGetRiderLocation.mockResolvedValue({ riderId: 'r1', location: { lat: 1, lng: 1 }, locationTs: '2026-10-12T11:00:00Z' });
    channelSubscribeCallback = null;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('has no throttle-timer machinery and leaks no timers on unmount', async () => {
    // The trailing-timer leak lived in the realtime-throttle path. That path was
    // removed (BUG-021: the orders channel is RLS-dead; order updates come from
    // polling), so no trailing timer can be orphaned on unmount.
    const src = readFileSync(join(process.cwd(), 'src/components/OrderTracker.tsx'), 'utf8');
    expect(src).not.toMatch(/trailingTimerRef/);
    expect(src).not.toMatch(/table: '(orders|orders_tracking|orders_broadcast|riders|riders_tracking)'/);

    const setSpy = vi.spyOn(global, 'setTimeout');
    const clearSpy = vi.spyOn(global, 'clearTimeout');

    const { default: OrderTracker } = await import('@/components/OrderTracker');
    const { unmount } = render(<OrderTracker orderId="order-050" initialStatus="confirmed" />);
    await act(async () => { vi.advanceTimersByTime(0); });

    unmount();
    await act(async () => { vi.advanceTimersByTime(1000); });

    // No dangling timers survive unmount, and every setTimeout was cleared.
    expect(vi.getTimerCount()).toBe(0);
    expect(clearSpy.mock.calls.length).toBeGreaterThanOrEqual(setSpy.mock.calls.length);

    setSpy.mockRestore();
    clearSpy.mockRestore();
  });
});

describe('BUG-053 fake Live Sync badge', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockGetRiderLocation.mockResolvedValue({ riderId: 'r1', location: { lat: 1, lng: 1 }, locationTs: '2026-10-12T11:00:00Z' });
    channelSubscribeCallback = null;
    mockUnsubscribe.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows Reconnecting initially and Live Sync only after SUBSCRIBED', async () => {
    const { default: OrderTracker } = await import('@/components/OrderTracker');
    render(<OrderTracker orderId="order-053" initialStatus="confirmed" />);

    await act(async () => { vi.advanceTimersByTime(0); });

    // Before fix, badge always shows Live Sync: Active
    // After fix, initially Reconnecting... until SUBSCRIBED
    expect(screen.getByText(/Reconnecting/i)).toBeInTheDocument();
    expect(screen.queryByText(/Live Sync: Active/i)).not.toBeInTheDocument();

    // Simulate successful subscription
    await act(async () => { channelSubscribeCallback?.('SUBSCRIBED'); });

    expect(screen.getByText(/Live Sync: Active/i)).toBeInTheDocument();
  });

  it('shows Reconnecting on CHANNEL_ERROR', async () => {
    const { default: OrderTracker } = await import('@/components/OrderTracker');
    render(<OrderTracker orderId="order-053-err" initialStatus="confirmed" />);
    await act(async () => { vi.advanceTimersByTime(0); });
    await act(async () => { channelSubscribeCallback?.('SUBSCRIBED'); });
    expect(screen.getByText(/Live Sync: Active/i)).toBeInTheDocument();

    await act(async () => { channelSubscribeCallback?.('CHANNEL_ERROR'); });
    expect(screen.getByText(/Reconnecting/i)).toBeInTheDocument();
  });
});

describe('BUG-054 TerminalView non-null assertion crash', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not crash and hides modal when order missing', { timeout: 20000 }, async () => {
    const { default: TerminalView } = await import('@/components/rider/TerminalView');
    const orderA = {
      id: 'order-a',
      friendly_id: 'FR-001',
      order_status: 'out_for_delivery',
      customer_name: 'Alice',
      delivery_address: '123 Street',
      distance_km: 2,
      rider_earning: 50,
      lat: 1,
      lng: 1,
      manual_dispatch: true,
      batch_id: null,
      batch_index: null,
    };
    const orderB = {
      id: 'order-b',
      friendly_id: 'FR-002',
      order_status: 'out_for_delivery',
      customer_name: 'Bob',
      delivery_address: '456 Street',
      distance_km: 3,
      rider_earning: 60,
      lat: 2,
      lng: 2,
      manual_dispatch: true,
      batch_id: null,
      batch_index: null,
    };

    const { rerender } = render(
      <TerminalView
        riderId="r1"
        sessionToken="tok"
        isOnline={true}
        geoError={null}
        stats={null}
        activeOrders={[orderA, orderB]}
        actionLoading={false}
        onToggleOnline={vi.fn()}
        onStartRiding={vi.fn()}
        onArrived={vi.fn()}
        onVerifyOtp={vi.fn()}
        onDelivered={vi.fn().mockResolvedValue({ success: true })}
        onAcceptBroadcast={vi.fn()}
      />
    );

    // Click Delivered for orderA to open modal
    const deliveredButtons = screen.getAllByText(/Delivered/i);
    // first button corresponds to orderA
    await act(async () => { deliveredButtons[0].click(); });

    // Modal should be open with orderA details
    expect(screen.getByText(/Confirm Delivery/i)).toBeInTheDocument();

    // Simulate 5s poll dropping orderA before modal renders/while open: rerender without orderA
    expect(() => {
      rerender(
        <TerminalView
          riderId="r1"
          sessionToken="tok"
          isOnline={true}
          geoError={null}
          stats={null}
          activeOrders={[orderB]}
          actionLoading={false}
          onToggleOnline={vi.fn()}
          onStartRiding={vi.fn()}
          onArrived={vi.fn()}
          onVerifyOtp={vi.fn()}
          onDelivered={vi.fn().mockResolvedValue({ success: true })}
          onAcceptBroadcast={vi.fn()}
        />
      );
    }).not.toThrow();

    // Modal should be hidden / closed when order missing, not crash
    expect(screen.queryByText(/Confirm Delivery/i)).not.toBeInTheDocument();
  });
});
