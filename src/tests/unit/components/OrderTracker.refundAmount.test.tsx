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
  refundAmount: 545,
  keptDeliveryFee: 0,
  foodGst: 23.81,
  cancellationFee: 0,
  totalAmount: 545,
  gatewayFee: 0,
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
        initialPaymentMethod="online"
        createdAt={new Date(Date.now() - 10 * 60_000).toISOString()}
        cancelPreview={preview}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getAllByText(/₹545/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/is retained/i)).toBeNull();
  });

  it('shows the refund inside the confirm panel without a retained line when stage-2 fee is 0', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="preparing"
        initialRiderPhone="9876543210"
        initialPaymentMethod="online"
        createdAt={new Date(Date.now() - 10 * 60_000).toISOString()}
        cancelPreview={preview}
        onCancel={vi.fn()}
      />
    );

    fireEvent.click(screen.getAllByRole('button', { name: /^Cancel Order$/i })[0]);

    expect(screen.getByText(/Refund if you cancel now/i)).toBeDefined();
    expect(screen.getAllByText(/₹545/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/is retained/i)).toBeNull();
  });

  it('shows how much was refunded after the cancellation succeeds', async () => {
    const onCancel = vi.fn().mockResolvedValue({
      success: true,
      data: { cancellation_stage: 2, cancellation_refund_amount: 545 },
    });

    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="preparing"
        initialRiderPhone="9876543210"
        initialPaymentMethod="online"
        initialPaymentStatus="paid"
        createdAt={new Date(Date.now() - 10 * 60_000).toISOString()}
        cancelPreview={preview}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getAllByRole('button', { name: /^Cancel Order$/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /Yes, Cancel Order/i }));

    expect(await screen.findByText(/Refund: ₹545/i)).toBeDefined();
  });

  it('shows the stored refund amount for an already-cancelled order after reload', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="cancelled"
        initialCancelledBy="customer"
        initialPaymentMethod="online"
        initialPaymentStatus="refunded"
        initialRefundAmount={500}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByText(/Refund: ₹500/i)).toBeDefined();
    expect(screen.getByText(/has been refunded/i)).toBeDefined();
  });

  it('hides all refund copy for a COD order', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="preparing"
        initialPaymentMethod="cod"
        createdAt={new Date(Date.now() - 10 * 60_000).toISOString()}
        cancelPreview={{ ...preview }}
        onCancel={vi.fn()}
      />
    );
    expect(screen.queryByText(/You will get/)).toBeNull();
    expect(screen.queryByText(/Refund:/)).toBeNull();
  });

  it('shows the exact partially-refunded amount while the remainder is queued', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="cancelled"
        initialCancelledBy="customer"
        initialPaymentMethod="online"
        initialPaymentStatus="requires_refund"
        initialRefundAmount={500}
        refundedAmount={117.5}
        onCancel={vi.fn()}
      />
    );
    expect(screen.getByText(/₹117\.50 of ₹500 refunded so far/i)).toBeDefined();
    expect(screen.getByText(/₹117\.50 of ₹500 refunded — the remainder is queued and will retry/i)).toBeDefined();
  });

  it('stage-3 preview lists the retained fee, delivery fee, and gateway charges', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="out_for_delivery"
        initialPaymentMethod="online"
        orderLat={24.8}
        orderLng={85.02}
        onCancel={vi.fn()}
        cancelPreview={{
          stage: 3,
          refundAmount: 416.21,
          keptDeliveryFee: 45,
          foodGst: 23.81,
          cancellationFee: 45,
          totalAmount: 545,
          gatewayFee: 14.98,
        }}
      />
    );
    expect(
      screen.getByText(/₹45 cancellation fee, ₹45 delivery fee and ₹14\.98 payment gateway fee are retained/i),
    ).toBeInTheDocument();
  });

  it('stage-2 preview shows the provider gateway fee and the net refund', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="preparing"
        initialRiderPhone="9876543210"
        initialPaymentMethod="online"
        createdAt={new Date(Date.now() - 10 * 60_000).toISOString()}
        cancelPreview={{ ...preview, refundAmount: 530.02, gatewayFee: 14.98 }}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByText(/You will get ₹530\.02 back/i)).toBeInTheDocument();
    expect(screen.getByText(/₹14\.98 payment gateway fee is retained/i)).toBeInTheDocument();
  });

  it('stage-2 preview with a configured fee mentions only the cancellation fee', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="preparing"
        initialPaymentMethod="online"
        orderLat={24.8}
        orderLng={85.02}
        onCancel={vi.fn()}
        cancelPreview={{
          stage: 2,
          refundAmount: 500,
          keptDeliveryFee: 0,
          foodGst: 23.81,
          cancellationFee: 45,
          totalAmount: 545,
          gatewayFee: 0,
        }}
      />
    );
    expect(screen.getByText(/₹45 cancellation fee is retained/i)).toBeInTheDocument();
  });

  it('stage-2 preview includes the retained delivery fee when keptDeliveryFee > 0', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="preparing"
        initialRiderPhone="9876543210"
        initialPaymentMethod="online"
        createdAt={new Date(Date.now() - 10 * 60_000).toISOString()}
        cancelPreview={{
          ...preview,
          refundAmount: 500,
          keptDeliveryFee: 45,
          itemsSubtotal: 500,
          discountAmount: 0,
          deliveryFee: 45,
          taxEnabled: true,
          taxRate: 5,
        }}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByText(/You will get ₹500 back/i)).toBeInTheDocument();
    expect(screen.getByText(/₹45 delivery fee is retained/i)).toBeInTheDocument();
  });

  it('itemises Sub Total, GST (when tax is on), Delivery fee, Order total, retained lines, and Refund to you', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="out_for_delivery"
        initialPaymentMethod="online"
        orderLat={24.8}
        orderLng={85.02}
        onCancel={vi.fn()}
        cancelPreview={{
          stage: 3,
          refundAmount: 440.02,
          keptDeliveryFee: 45,
          foodGst: 23.81,
          cancellationFee: 45,
          totalAmount: 545,
          gatewayFee: 14.98,
          itemsSubtotal: 500,
          discountAmount: 0,
          deliveryFee: 45,
          taxEnabled: true,
          taxRate: 5,
        }}
      />
    );

    expect(screen.getByText(/Cancelling retains the delivery fee; food GST is refunded/i)).toBeInTheDocument();
    expect(screen.queryByText(/retains the delivery fee and food GST/i)).toBeNull();

    fireEvent.click(screen.getAllByRole('button', { name: /^Cancel Order$/i })[0]);
    const confirmBox = screen.getByTestId('cancel-refund-confirm');
    expect(confirmBox).toHaveTextContent(/Sub Total/i);
    expect(confirmBox).toHaveTextContent(/GST \(5%\)/i);
    expect(confirmBox).toHaveTextContent(/₹23\.81/);
    expect(confirmBox).toHaveTextContent(/Delivery fee/i);
    expect(confirmBox).toHaveTextContent(/Order total/i);
    expect(confirmBox).toHaveTextContent(/Refund to you/i);
    expect(confirmBox).toHaveTextContent(/₹440\.02/);
  });

  it('hides the GST line in the itemised cancel preview when tax is off', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="preparing"
        initialPaymentMethod="online"
        orderLat={24.8}
        orderLng={85.02}
        onCancel={vi.fn()}
        cancelPreview={{
          stage: 2,
          refundAmount: 200,
          keptDeliveryFee: 40,
          foodGst: 0,
          cancellationFee: 0,
          totalAmount: 240,
          gatewayFee: 0,
          itemsSubtotal: 200,
          discountAmount: 0,
          deliveryFee: 40,
          taxEnabled: false,
          taxRate: 0,
        }}
      />
    );

    fireEvent.click(screen.getAllByRole('button', { name: /^Cancel Order$/i })[0]);
    const confirmBox = screen.getByTestId('cancel-refund-confirm');
    expect(confirmBox).toHaveTextContent(/Sub Total/i);
    expect(confirmBox).toHaveTextContent(/Delivery fee/i);
    expect(confirmBox).toHaveTextContent(/Order total/i);
    expect(confirmBox).toHaveTextContent(/Refund to you/i);
    expect(confirmBox).not.toHaveTextContent(/GST/i);
  });
});
