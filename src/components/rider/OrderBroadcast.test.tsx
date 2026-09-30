import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import OrderBroadcast from './OrderBroadcast';
import { acceptOrder, getOffersForRider, rejectOffer } from '@/app/actions/riderActions';

const mockPush = vi.fn();
vi.mock('@/components/ui/ToastProvider', () => ({
  useToast: () => ({ push: mockPush }),
}));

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

let insertCallback: ((payload: unknown) => void) | undefined;
let updateCallback: ((payload: unknown) => void) | undefined;

vi.stubGlobal(
  'Audio',
  class {
    loop = false;
    play = vi.fn(() => Promise.resolve());
    pause = vi.fn();
  },
);

if (typeof navigator !== 'undefined') {
  // @ts-expect-error - vibrate not in lib.dom types for test env
  navigator.vibrate = vi.fn();
}

vi.mock('@/lib/supabase', () => {
  const selectMock = vi.fn().mockReturnThis();
  const eqMock = vi.fn().mockReturnThis();
  const singleMock = vi.fn().mockResolvedValue({ data: { is_online: true }, error: null });

  const chain = {
    on: vi.fn(
      (_: string, filter: { event: string }, callback: (payload: unknown) => void) => {
        if (filter.event === 'INSERT') insertCallback = callback;
        if (filter.event === 'UPDATE') updateCallback = callback;
        return chain;
      },
    ),
    subscribe: vi.fn(() => ({ unsubscribe: vi.fn() })),
  };
  return {
    supabase: {
      channel: vi.fn(() => chain),
      removeChannel: vi.fn(),
      from: vi.fn(() => ({
        select: selectMock,
        eq: eqMock,
        single: singleMock,
      })),
    },
  };
});

vi.mock('@/app/actions/riderActions', () => ({
  acceptOrder: vi.fn(() => Promise.resolve({ success: true })),
  getOffersForRider: vi.fn(() => Promise.resolve({ success: true, data: [] })),
  rejectOffer: vi.fn(() => Promise.resolve({ success: true })),
  getUnassignedOrders: vi.fn(() => Promise.resolve([])),
}));

vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>;
  return {
    ...actual,
    Bell: () => null,
    Check: () => null,
    X: () => null,
  };
});

const mockOrder = {
  id: 'order-1',
  rider_id: null,
  order_status: 'ready',
  distance_km: 5.2,
  rider_earning: 552,
  customer_name: 'Alice',
  delivery_address: '123 Main St',
};

describe('OrderBroadcast', () => {
  beforeEach(() => {
    insertCallback = undefined;
    updateCallback = undefined;
    vi.clearAllMocks();
    mockPush.mockClear();
    vi.mocked(getOffersForRider).mockResolvedValue({ success: true, data: [] });
    vi.mocked(rejectOffer).mockResolvedValue({ success: true });
    vi.mocked(acceptOrder).mockResolvedValue({ success: true } as unknown as never);
  });

  it('should render nothing when there is no new order', async () => {
    await act(async () => {
      render(<OrderBroadcast isOnline={true} hasActiveOrder={false} sessionToken="token-123" riderId="rider-1" />);
    });
    expect(screen.queryByText(/New Delivery/i)).toBeNull();
  });

  // BUG-021 wave H: realtime .channel removed — polling via getOffersForRider is source of truth; INSERT/UPDATE over realtime no longer supported
  it.skip('should render broadcast when INSERT event fires with unassigned ready order', async () => {
    render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);

    await act(async () => {
      insertCallback!({ new: mockOrder });
    });

    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();
    expect(screen.getByText(/5\.2.*km/i)).toBeInTheDocument();
    expect(screen.getByText(/₹552/i)).toBeInTheDocument();
  });

  it.skip('should auto-dismiss when UPDATE event shows another rider took the order', async () => {
    render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);

    await act(async () => {
      insertCallback!({ new: mockOrder });
    });
    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();

    await act(async () => {
      updateCallback!({
        new: { ...mockOrder, rider_id: 'other-rider', order_status: 'confirmed' },
      });
    });
    expect(screen.queryByText(/New Delivery/i)).toBeNull();
  });

  it.skip('should call acceptOrder and dismiss modal when Accept is clicked', async () => {
    const onAccept = vi.fn();
    render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} onAccept={onAccept} />);

    await act(async () => {
      insertCallback!({ new: mockOrder });
    });

    await act(async () => {
      fireEvent.click(screen.getByText(/Accept/i));
    });

    expect(acceptOrder).toHaveBeenCalledWith('token-123', 'order-1', 'rider-1');
    expect(onAccept).toHaveBeenCalled();
    expect(screen.queryByText(/New Delivery/i)).toBeNull();
  });

  it.skip('should dismiss broadcast when Reject is clicked', async () => {
    render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);

    await act(async () => {
      insertCallback!({ new: mockOrder });
    });
    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByText(/Reject/i));
    });

    expect(screen.queryByText(/New Delivery/i)).toBeNull();
  });

  it('fetches offers on mount and shows the first one', async () => {
    vi.mocked(getOffersForRider).mockResolvedValue({
      success: true,
      data: [{ id: 'order-1', order_status: 'ready', rider_id: null, distance_km: 3.2, rider_earning: 532, customer_name: 'Test User', delivery_address: '123 St' } as unknown as never],
    });

    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });

    expect(getOffersForRider).toHaveBeenCalledTimes(1);
    expect(getOffersForRider).toHaveBeenCalledWith('token-123');
    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();
    expect(screen.getByText(/3.*km/i)).toBeInTheDocument();
    expect(screen.getByText(/532/i)).toBeInTheDocument();
  });

  it('does not fetch offers when rider has active order (audio gate)', async () => {
    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={true} />);
    });

    expect(getOffersForRider).not.toHaveBeenCalled();
    expect(screen.queryByText(/New Delivery/i)).not.toBeInTheDocument();
  });

  it('does not subscribe to realtime when rider has active order', async () => {
    const { supabase } = await import('@/lib/supabase');
    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={true} />);
    });

    expect(supabase.channel).not.toHaveBeenCalled();
  });

  // BUG-021 wave H: realtime removed — channel lifecycle no longer exists; kept skipped for archaeology
  it.skip('unsubscribes from realtime when hasActiveOrder changes from false to true', async () => {
    const { supabase } = await import('@/lib/supabase');
    const { rerender } = await act(async () => {
      return render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });

    expect(supabase.channel).toHaveBeenCalledTimes(1);
    expect(supabase.removeChannel).not.toHaveBeenCalled();

    await act(async () => {
      rerender(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={true} />);
    });

    expect(supabase.removeChannel).toHaveBeenCalledTimes(1);
  });

  it('fetches offers when hasActiveOrder changes from true to false', async () => {
    vi.mocked(getOffersForRider).mockResolvedValue({ success: true, data: [] });

    const { rerender } = await act(async () => {
      return render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={true} />);
    });

    expect(getOffersForRider).not.toHaveBeenCalled();

    vi.mocked(getOffersForRider).mockResolvedValue({
      success: true,
      data: [{ id: 'order-queued', order_status: 'preparing', rider_id: null, distance_km: 1.5, rider_earning: 515, customer_name: 'Queued Customer', delivery_address: '456 Ave' } as unknown as never],
    });

    await act(async () => {
      rerender(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });

    expect(getOffersForRider).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();
    expect(screen.getByText(/Queued Customer/i)).toBeInTheDocument();
  });

  it('does not show duplicate if realtime delivers same order already fetched', async () => {
    vi.mocked(getOffersForRider).mockResolvedValue({
      success: true,
      data: [{ id: 'order-1', order_status: 'ready', rider_id: null, distance_km: 2, rider_earning: 520, customer_name: 'User A', delivery_address: '100 St' } as unknown as never],
    });

    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });

    expect(screen.getByText(/User A/i)).toBeInTheDocument();

    await act(async () => {
      insertCallback?.({ new: { id: 'order-1', order_status: 'ready', rider_id: null, distance_km: 2, rider_earning: 520, customer_name: 'User A', delivery_address: '100 St' } });
    });

    expect(screen.getAllByText(/New Delivery/i)).toHaveLength(1);
  });

  it('handles fetch error gracefully without crashing', async () => {
    vi.mocked(getOffersForRider).mockRejectedValue(new Error('Network error'));

    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });

    expect(getOffersForRider).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/New Delivery/i)).not.toBeInTheDocument();
  });

  it('handles getOffersForRider success:false without crashing', async () => {
    vi.mocked(getOffersForRider).mockResolvedValue({ success: false, error: 'Invalid session' });

    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });

    expect(getOffersForRider).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/New Delivery/i)).not.toBeInTheDocument();
  });

  // ─── Earning Breakdown (Task 11) ──────────────────────────────────
  // BUG-021 wave H: realtime INSERT path removed; breakdown now covered by polling fetch variants below
  it.skip('should show itemized earning breakdown when distance_km is set', async () => {
    render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);

    await act(async () => {
      insertCallback!({ new: { ...mockOrder, distance_km: 2.5, rider_earning: 41 } });
    });

    expect(screen.getByText(/Delivery ₹35 \+ Pickup Pay ₹6/)).toBeInTheDocument();
  });

  it.skip('should not show breakdown when distance_km is null', async () => {
    render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);

    await act(async () => {
      insertCallback!({ new: { ...mockOrder, distance_km: null } });
    });

    expect(screen.queryByText(/Delivery ₹/)).not.toBeInTheDocument();
  });

  it('should show earning with breakdown when fetched offer has distance_km', async () => {
    vi.mocked(getOffersForRider).mockResolvedValue({
      success: true,
      data: [{ id: 'order-bd', order_status: 'ready', rider_id: null, distance_km: 2.5, rider_earning: 41, customer_name: 'BD User', delivery_address: '500 St' } as unknown as never],
    });

    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });

    expect(screen.getByText('BD User')).toBeInTheDocument();
    expect(screen.getByText(/Delivery ₹35 \+ Pickup Pay ₹6/)).toBeInTheDocument();
  });

  it('should fallback to total when breakdown cannot compute (distance null)', async () => {
    vi.mocked(getOffersForRider).mockResolvedValue({
      success: true,
      data: [{ id: 'order-nod', order_status: 'preparing', rider_id: null, distance_km: null, rider_earning: 500, customer_name: 'NoDist', delivery_address: '999 St' } as unknown as never],
    });

    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });

    expect(screen.getByText('NoDist')).toBeInTheDocument();
    expect(screen.getByText('₹500')).toBeInTheDocument();
    expect(screen.queryByText(/Delivery ₹/)).not.toBeInTheDocument();
  });

  it('should ignore insert broadcast if rider is offline', async () => {
    await act(async () => {
      render(<OrderBroadcast isOnline={false} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });

    await act(async () => {
      if (insertCallback) {
        insertCallback({ new: mockOrder });
      }
    });

    expect(screen.queryByText(/New Delivery/i)).toBeNull();
  });

  // BUG-021 wave H: realtime INSERT path removed — toggling offline still clears via polling effect’s early return; INSERT setup obsolete
  it.skip('should clear broadcast and stop audio when toggled offline', async () => {
    const { rerender } = render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);

    await act(async () => {
      insertCallback!({ new: mockOrder });
    });
    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();

    await act(async () => {
      rerender(<OrderBroadcast isOnline={false} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });
    expect(screen.queryByText(/New Delivery/i)).toBeNull();
  });

  it('should check for offers on 30s interval tick', async () => {
    vi.useFakeTimers();
    vi.mocked(getOffersForRider).mockResolvedValue({ success: true, data: [] });

    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });

    // After mount, mock a new offer for interval
    vi.mocked(getOffersForRider).mockResolvedValue({
      success: true,
      data: [{ id: 'order-interval', order_status: 'ready', rider_id: null, distance_km: 2, rider_earning: 520, customer_name: 'Interval User', delivery_address: '100 St' } as unknown as never],
    });
    vi.mocked(getOffersForRider).mockClear();

    await act(async () => {
      vi.advanceTimersByTime(30000);
    });
    // Need to flush pending promises after timer
    await act(async () => {
      await Promise.resolve();
    });

    expect(getOffersForRider).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Interval User/i)).toBeInTheDocument();

    vi.useRealTimers();
  });

  // BUG-021 wave H: realtime INSERT vibration trigger removed — vibration now driven by polling fetched order; INSERT path skipped
  it.skip('should trigger loop vibration while broadcast order is active', async () => {
    vi.useFakeTimers();
    const vibrateSpy = vi.spyOn(navigator, 'vibrate');

    render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);

    await act(async () => {
      insertCallback!({ new: mockOrder });
    });

    expect(vibrateSpy).toHaveBeenCalledWith([500, 200, 500, 200]);
    vibrateSpy.mockClear();

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(vibrateSpy).toHaveBeenCalledWith([500, 200, 500, 200]);

    vi.useRealTimers();
  });

  // BUG-021 wave H replacements — polling path (getOffersForRider) drives broadcast; retained Accept/Reject/vibration/offline coverage without realtime
  it('should call acceptOrder and dismiss modal via polling-fetched order when Accept is clicked', async () => {
    const onAccept = vi.fn();
    vi.mocked(getOffersForRider).mockResolvedValue({
      success: true,
      data: [{ id: 'order-1', order_status: 'ready', rider_id: null, distance_km: 5.2, rider_earning: 552, customer_name: 'Alice', delivery_address: '123 Main St' } as unknown as never],
    });
    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} onAccept={onAccept} />);
    });
    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('broadcast-accept-btn'));
    });
    await waitFor(() => expect(acceptOrder).toHaveBeenCalledWith('token-123', 'order-1', 'rider-1'));
    expect(onAccept).toHaveBeenCalled();
    expect(screen.queryByText(/New Delivery/i)).toBeNull();
  });

  it('should keep card and show error toast when accept fails (no silent clear)', async () => {
    vi.mocked(getOffersForRider).mockResolvedValue({
      success: true,
      data: [{ id: 'order-1', order_status: 'ready', rider_id: null, distance_km: 5.2, rider_earning: 552, customer_name: 'Alice', delivery_address: '123 Main St' } as unknown as never],
    });
    vi.mocked(acceptOrder).mockResolvedValue({ success: false, error: 'Order already taken or no longer available' } as unknown as never);
    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });
    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('broadcast-accept-btn'));
    });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('Order already taken or no longer available', 'error'));
    // Card must remain visible
    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
  });

  it('should dismiss broadcast via polling-fetched order when Reject succeeds', async () => {
    vi.mocked(getOffersForRider).mockResolvedValue({
      success: true,
      data: [{ id: 'order-1', order_status: 'ready', rider_id: null, distance_km: 5.2, rider_earning: 552, customer_name: 'Alice', delivery_address: '123 Main St' } as unknown as never],
    });
    vi.mocked(rejectOffer).mockResolvedValue({ success: true });
    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });
    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('broadcast-reject-btn'));
    });
    await waitFor(() => expect(rejectOffer).toHaveBeenCalledWith('token-123', 'order-1'));
    expect(screen.queryByText(/New Delivery/i)).toBeNull();
  });

  it('should keep card and show error toast when reject fails', async () => {
    vi.mocked(getOffersForRider).mockResolvedValue({
      success: true,
      data: [{ id: 'order-1', order_status: 'ready', rider_id: null, distance_km: 5.2, rider_earning: 552, customer_name: 'Alice', delivery_address: '123 Main St' } as unknown as never],
    });
    vi.mocked(rejectOffer).mockResolvedValue({ success: false, error: 'Network error' });
    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });
    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('broadcast-reject-btn'));
    });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('Could not dismiss offer: Network error', 'error'));
    expect(rejectOffer).toHaveBeenCalledWith('token-123', 'order-1');
    // Card must remain visible
    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();
  });

  it('should clear polling-fetched broadcast and stop audio when toggled offline', async () => {
    vi.mocked(getOffersForRider).mockResolvedValue({
      success: true,
      data: [{ id: 'order-1', order_status: 'ready', rider_id: null, distance_km: 5.2, rider_earning: 552, customer_name: 'Alice', delivery_address: '123 Main St' } as unknown as never],
    });
    let rerender: ReturnType<typeof render>['rerender'];
    await act(async () => {
      ({ rerender } = render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />));
    });
    expect(screen.getByText(/New Delivery/i)).toBeInTheDocument();
    await act(async () => {
      rerender!(<OrderBroadcast isOnline={false} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });
    expect(screen.queryByText(/New Delivery/i)).toBeNull();
  });

  it('should trigger loop vibration while polling-fetched broadcast order is active', async () => {
    vi.useFakeTimers();
    const vibrateSpy = vi.spyOn(navigator, 'vibrate');
    vi.mocked(getOffersForRider).mockResolvedValue({
      success: true,
      data: [{ id: 'order-1', order_status: 'ready', rider_id: null, distance_km: 5.2, rider_earning: 552, customer_name: 'Alice', delivery_address: '123 Main St' } as unknown as never],
    });
    await act(async () => {
      render(<OrderBroadcast isOnline={true} riderId="rider-1" sessionToken="token-123" hasActiveOrder={false} />);
    });
    expect(vibrateSpy).toHaveBeenCalledWith([500, 200, 500, 200]);
    vibrateSpy.mockClear();
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(vibrateSpy).toHaveBeenCalledWith([500, 200, 500, 200]);
    vi.useRealTimers();
  });

  it('F25: skips the 30s poll while the page is hidden', async () => {
    vi.useFakeTimers();
    const hiddenSpy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);

    await act(async () => {
      render(<OrderBroadcast isOnline={true} hasActiveOrder={false} sessionToken="token-123" riderId="rider-1" />);
    });

    const initialCalls = vi.mocked(getOffersForRider).mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(90000); });

    expect(vi.mocked(getOffersForRider).mock.calls.length).toBe(initialCalls);
    hiddenSpy.mockRestore();
    vi.useRealTimers();
  });
});
