import { render, screen } from '@testing-library/react';
import CheckoutForm from '@/components/CheckoutForm';
import { expect, it, describe, vi } from 'vitest';

const { mockGetActiveOffers } = vi.hoisted(() => ({
  mockGetActiveOffers: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('next/script', () => ({
  default: () => null,
}));

vi.mock('framer-motion', () => ({
  motion: new Proxy({}, {
    get: (_target, prop) => prop,
  }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/hooks/useCart', () => ({
  useCart: () => ({
    items: [{ id: 'item-1', name: 'Pizza', price: 500, quantity: 1 }],
    totalPrice: 500,
    clearCart: vi.fn(),
    mounted: true,
  }),
}));

vi.mock('@/app/actions/orderActions', () => ({
  createOrder: vi.fn(),
  generateRazorpayOrder: vi.fn(),
  verifyPaymentSignature: vi.fn(),
}));

vi.mock('@/app/actions/offerActions', () => ({
  getActiveOffers: mockGetActiveOffers,
}));

describe('CheckoutForm offers badge (BUG-029)', () => {
  it('counts only applied offers, not every active offer in the window', async () => {
    mockGetActiveOffers.mockResolvedValue({
      success: true,
      data: [
        { id: 'd1', type: 'discount_percent', config: { percent: 10 }, active: true, start_time: null, end_time: null },
        { id: 'f1', type: 'free_delivery', config: { threshold: 1000 }, active: true, start_time: null, end_time: null },
      ],
    });

    render(<CheckoutForm />);

    await screen.findByText(/1 offer applied/);
    expect(screen.queryByText(/2 offers applied/)).toBeNull();
  });
});
