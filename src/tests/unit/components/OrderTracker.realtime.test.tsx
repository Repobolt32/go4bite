import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import OrderTracker from '@/components/OrderTracker';

const hoisted = vi.hoisted(() => ({
  getRiderLocationForOrder: vi.fn(),
  channel: vi.fn(),
  on: vi.fn(),
  subscribe: vi.fn(),
  removeChannel: vi.fn(),
}));

vi.mock('@/app/actions/trackActions', () => ({
  getRiderLocationForOrder: hoisted.getRiderLocationForOrder,
}));

vi.mock('@/lib/supabase', () => ({
  supabase: { channel: hoisted.channel, removeChannel: hoisted.removeChannel },
}));

vi.mock('framer-motion', () => ({
  motion: new Proxy(
    {},
    {
      get: () =>
        ({ children, ...rest }: { children?: ReactNode } & Record<string, unknown>) =>
          <div {...rest}>{children}</div>,
    },
  ),
  AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

describe('OrderTracker realtime rider dots', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.getRiderLocationForOrder.mockResolvedValue({ success: false });
    hoisted.subscribe.mockReturnValue({ unsubscribe: vi.fn() });
    hoisted.on.mockReturnValue({ subscribe: hoisted.subscribe });
    hoisted.channel.mockReturnValue({ on: hoisted.on, subscribe: hoisted.subscribe });
  });

  it('subscribes to rider_locations inserts filtered by the rider id', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="out_for_delivery"
        riderIdProp="rider-123"
        orderLat={24.8}
        orderLng={85.02}
        disableInternalPolling
      />,
    );

    expect(hoisted.channel).toHaveBeenCalledWith('order-tracker-conn-order-1');
    expect(hoisted.on).toHaveBeenCalledWith(
      'postgres_changes',
      expect.objectContaining({
        event: 'INSERT',
        schema: 'public',
        table: 'rider_locations',
        filter: 'rider_id=eq.rider-123',
      }),
      expect.any(Function),
    );
  });

  it('keeps the bare liveness probe when no rider id is known yet', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="out_for_delivery"
        riderIdProp={null}
        orderLat={24.8}
        orderLng={85.02}
        disableInternalPolling
      />,
    );

    expect(hoisted.channel).toHaveBeenCalledWith('order-tracker-conn-order-1');
    expect(hoisted.on).not.toHaveBeenCalled();
  });

  it('accepts a realtime dot and renders the map', async () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="out_for_delivery"
        riderIdProp="rider-123"
        orderLat={24.8}
        orderLng={85.02}
        disableInternalPolling
      />,
    );

    const handler = hoisted.on.mock.calls[0][2] as (payload: { new: unknown }) => void;
    await act(async () => {
      handler({ new: { lat: 24.801, lng: 85.021, created_at: new Date().toISOString() } });
    });

    expect(screen.getByTestId('live-rider-map')).toBeTruthy();
  });
});
