import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import React from 'react';
import OrderTracker from '@/components/OrderTracker';

let registeredCallbacks: Array<(payload: Record<string, unknown>) => void> = [];

const mocks = vi.hoisted(() => ({
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockGetRiderLocationForOrder: vi.fn().mockResolvedValue({
    riderId: '11111111-1111-1111-1111-111111111111',
    location: { lat: 24.7803, lng: 85.0071 },
    locationTs: '2026-10-12T11:00:00Z',
  }),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    channel: mocks.mockChannel,
    removeChannel: mocks.mockRemoveChannel,
  },
}));

vi.mock('@/lib/distance', () => ({
  calculateETA: vi.fn().mockReturnValue(15),
}));

vi.mock('@/app/actions/trackActions', () => ({
  getRiderLocationForOrder: mocks.mockGetRiderLocationForOrder,
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLProps<HTMLDivElement>) => <div {...props}>{children}</div>,
    button: ({ children, ...props }: React.HTMLProps<HTMLButtonElement>) => <button {...props}>{children}</button>,
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe('OrderTracker Realtime Throttle (BUG-16)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    registeredCallbacks = [];
    mocks.mockChannel.mockReturnValue({
      on: vi.fn((event: string, filter: Record<string, unknown>, callback: (payload: Record<string, unknown>) => void) => {
        registeredCallbacks.push(callback);
        return {
          subscribe: vi.fn(),
        };
      }),
      subscribe: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it.skip('should throttle rapid realtime updates but apply the final trailing update [SKIP BUG-021: Realtime removed]', async () => {
    render(
      <OrderTracker
        orderId="test-order-id"
        initialStatus="confirmed"
        onCancel={vi.fn()}
      />
    );

    expect(registeredCallbacks.length).toBeGreaterThan(0);
    const callback = registeredCallbacks[0];

    // 1. First update arrives: status change to 'preparing'.
    // Leading-edge: should be applied immediately at time = 1000.
    act(() => {
      callback({
        new: {
          id: 'test-order-id',
          order_status: 'preparing',
        },
      });
    });

    expect(screen.getByTestId('tracker-step-preparing').getAttribute('data-step-status')).toBe('current');

    // 2. Second update arrives rapidly (e.g., after 100ms, at time = 1100): status change to 'ready'.
    // Should NOT be applied immediately due to 500ms throttle.
    act(() => {
      vi.setSystemTime(1100);
      callback({
        new: {
          id: 'test-order-id',
          order_status: 'ready',
        },
      });
    });

    // Still preparing (current) rather than ready
    expect(screen.getByTestId('tracker-step-preparing').getAttribute('data-step-status')).toBe('current');
    expect(screen.getByTestId('tracker-step-ready').getAttribute('data-step-status')).toBe('pending');

    // 3. Third update arrives rapidly (e.g., after another 100ms, at time = 1200): status change to 'out_for_delivery'.
    // Should overwrite the pending 'ready' update and NOT be applied immediately.
    act(() => {
      vi.setSystemTime(1200);
      callback({
        new: {
          id: 'test-order-id',
          order_status: 'out_for_delivery',
        },
      });
    });

    expect(screen.getByTestId('tracker-step-preparing').getAttribute('data-step-status')).toBe('current');
    expect(screen.getByTestId('tracker-step-out_for_delivery').getAttribute('data-step-status')).toBe('pending');

    // 4. Advance timers past the 500ms throttle window (remaining 500ms since lastUpdateRef was set to 1000, so until time = 1500+)
    // Trailing edge: should apply the latest status ('out_for_delivery')
    await act(async () => {
      await vi.advanceTimersByTime(500);
    });

    expect(screen.getByTestId('tracker-step-out_for_delivery').getAttribute('data-step-status')).toBe('current');
  });
});
