import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import CancelledOrdersClient from '@/components/admin/CancelledOrdersClient';
import type { OrderRecord } from '@/types/orders';

vi.mock('@/app/actions/orderActions', () => ({
  updateRefundStatus: vi.fn(),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLProps<HTMLDivElement>) => <div {...props}>{children}</div>,
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const order = {
  id: '11111111-1111-4111-8111-111111111111',
  friendly_id: 'G4B-1001',
  customer_name: 'Test Customer',
  customer_phone: '9876543210',
  delivery_address: '12 Test Road',
  items: [{ id: 'item-1', name: 'Thali', quantity: 1, price: 500 }],
  total_amount: 545,
  payment_method: 'online',
  payment_status: 'requires_refund',
  order_status: 'cancelled',
  cancelled_by: 'customer',
  cancel_reason: 'Changed my mind',
  customer_help_message: null,
  refund_status: 'none',
  cancellation_stage: 2,
  cancellation_refund_amount: 500,
  created_at: new Date('2026-10-26T13:00:00Z').toISOString(),
} as unknown as OrderRecord;

describe('CancelledOrdersClient — refund amount on the card', () => {
  it('shows the refunded and retained amounts for a cancelled order', () => {
    render(<CancelledOrdersClient initialOrders={[order]} />);

    expect(screen.getByTestId('cancelled-order-card')).toBeDefined();
    expect(screen.getByText(/Refund Amount · Stage 2/i)).toBeDefined();
    expect(screen.getByText('₹500')).toBeDefined();
    expect(screen.getByText('₹45')).toBeDefined();
    expect(screen.getByText(/Retained/i)).toBeDefined();
  });
});
