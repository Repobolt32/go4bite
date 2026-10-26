import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import OrderTracker from '@/components/OrderTracker';

const mocks = vi.hoisted(() => ({
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockGetRiderLocationForOrder: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: { channel: mocks.mockChannel, removeChannel: mocks.mockRemoveChannel },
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

const preview = {
  stage: 2 as const,
  refundAmount: 500,
  keptDeliveryFee: 45,
  foodGst: 23.81,
  totalAmount: 545,
};

describe('OrderTracker — exact cancellation refund amounts', () => {
  beforeEach(() => {
    mocks.mockChannel.mockReturnValue({ on: vi.fn().mockReturnThis(), subscribe: vi.fn() });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('shows the exact refund before the customer opens the confirm panel', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="preparing"
        initialRiderPhone="9876543210"
        createdAt={new Date(Date.now() - 10 * 60_000).toISOString()}
        cancelPreview={preview}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getAllByText(/₹500/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/₹45/).length).toBeGreaterThan(0);
  });

  it('shows the refund and retained amount inside the confirm panel', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="preparing"
        initialRiderPhone="9876543210"
        createdAt={new Date(Date.now() - 10 * 60_000).toISOString()}
        cancelPreview={preview}
        onCancel={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /^Cancel Order$/i }));

    expect(screen.getByText(/Refund if you cancel now/i)).toBeDefined();
    expect(screen.getAllByText(/₹500/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/₹45/).length).toBeGreaterThan(0);
  });

  it('shows how much was refunded after the cancellation succeeds', async () => {
    const onCancel = vi.fn().mockResolvedValue({
      success: true,
      data: { cancellation_stage: 2, cancellation_refund_amount: 500 },
    });

    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="preparing"
        initialRiderPhone="9876543210"
        initialPaymentStatus="paid"
        createdAt={new Date(Date.now() - 10 * 60_000).toISOString()}
        cancelPreview={preview}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /^Cancel Order$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Yes, Cancel Order/i }));

    expect(await screen.findByText(/Refund: ₹500/i)).toBeDefined();
  });

  it('shows the stored refund amount for an already-cancelled order after reload', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="cancelled"
        initialCancelledBy="customer"
        initialPaymentStatus="refunded"
        initialRefundAmount={500}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByText(/Refund: ₹500/i)).toBeDefined();
    expect(screen.getByText(/has been refunded/i)).toBeDefined();
  });
});
