import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import React from 'react';

let registeredCallbacks: Array<(payload: Record<string, unknown>) => void> = [];

const mocks = vi.hoisted(() => ({
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockGetOrdersForOwner: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    channel: mocks.mockChannel,
    removeChannel: mocks.mockRemoveChannel,
  },
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: 'div',
    button: 'button',
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/app/actions/ownerActions', () => ({
  acceptOrder: vi.fn().mockResolvedValue({ success: true }),
  markFoodReady: vi.fn().mockResolvedValue({ success: true }),
  dispatchOrder: vi.fn().mockResolvedValue({ success: true }),
  toggleOnlineStatus: vi.fn().mockResolvedValue({ success: true, data: { online_status: true } }),
  getRestaurantSettings: vi.fn().mockResolvedValue({
    success: true,
    data: { online_status: true, prep_time_minutes: 20, auto_reject_minutes: 5 },
  }),
  getWeeklyRiderPayouts: vi.fn().mockResolvedValue([]),
  getOrdersForOwner: mocks.mockGetOrdersForOwner,
}));

vi.mock('@/app/actions/usageActions', () => ({
  getMonthlyUsage: vi.fn().mockResolvedValue({ success: false }),
}));

import OwnerDashboardClient from '@/components/owner/OwnerDashboardClient';
import type { OrderRow } from '@/types/orders';

const mockOrder = {
  id: '00000000-0000-0000-0000-000000000009',
  friendly_id: '#1009',
  customer_name: 'Grace Period Customer',
  customer_phone: '9876543210',
  delivery_address: '123 Test St',
  order_status: 'confirmed',
  payment_status: 'paid',
  payment_method: 'online',
  total_amount: 500,
  items: [{ name: 'Test Item', quantity: 2, price: 250 }],
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
} as unknown as OrderRow;

describe('OwnerDashboardClient Grace Period Timer (RUN-03)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    registeredCallbacks = [];
    mocks.mockChannel.mockReturnValue({
      on: vi.fn((event, filter, callback) => {
        registeredCallbacks.push(callback);
        return {
          subscribe: vi.fn(() => ({
            unsubscribe: vi.fn(),
          })),
        };
      }),
      subscribe: vi.fn(() => ({
        unsubscribe: vi.fn(),
      })),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it.skip('should clear the 30-second grace period timer if customer cancels before it fires [SKIP BUG-021: Realtime grace removed; polling only]', async () => {
    // Mock getOrdersForOwner to return the cancelled order on query
    mocks.mockGetOrdersForOwner.mockResolvedValue({
      success: true,
      data: [{ ...mockOrder, order_status: 'cancelled' }],
    });

    render(<OwnerDashboardClient initialOrders={[]} initialOnlineStatus={true} />);

    expect(registeredCallbacks.length).toBeGreaterThan(0);
    const callback = registeredCallbacks[0];

    // 1. Simulate INSERT of confirmed order
    const insertPayload = {
      eventType: 'INSERT' as const,
      new: { ...mockOrder, created_at: new Date().toISOString() },
      old: null,
      errors: null,
      schema: 'public',
      table: 'orders',
    };
    act(() => {
      callback(insertPayload);
    });

    // Dash should not render the order yet
    expect(screen.queryByText('Grace Period Customer')).toBeNull();

    // 2. Simulate UPDATE to cancelled within 15 seconds
    vi.advanceTimersByTime(15000);
    const updatePayload = {
      eventType: 'UPDATE' as const,
      new: { ...mockOrder, order_status: 'cancelled' },
      old: mockOrder,
      errors: null,
      schema: 'public',
      table: 'orders',
    };
    act(() => {
      callback(updatePayload);
    });

    // 3. Advance timers past the 30 seconds mark (another 20 seconds)
    vi.advanceTimersByTime(20000);

    // Assert: Order should NOT be rendered in the dashboard
    expect(screen.queryByText('Grace Period Customer')).toBeNull();
  });
});
