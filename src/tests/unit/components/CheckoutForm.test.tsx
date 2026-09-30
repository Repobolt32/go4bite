/* eslint-disable react/display-name */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CheckoutForm from '@/components/CheckoutForm';
import { expect, it, describe, vi, beforeEach, afterEach } from 'vitest';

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
  motion: new Proxy(
    {},
    {
      get: (_target: unknown, prop: string) => {
        if (prop === 'button') {
          return ({ children, ...props }: { children: React.ReactNode; [key: string]: unknown }) => {
            const { whileTap: _whileTap, ...rest } = props as Record<string, unknown> & { whileTap?: unknown };
            void _whileTap;
            return React.createElement('button', rest as React.ButtonHTMLAttributes<HTMLButtonElement>, children);
          };
        }
        return ({ children, ...props }: { children: React.ReactNode; [key: string]: unknown }) =>
          React.createElement('div', props as React.HTMLAttributes<HTMLDivElement>, children);
      },
    }
  ),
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

vi.mock('@/app/actions/settingsActions', () => ({
  getAppSettings: vi.fn().mockResolvedValue({ success: true, data: { delivery_enabled: true, max_delivery_radius: 10 } }),
}));

vi.mock('@/app/actions/distanceActions', () => ({
  getGoogleMapsRouteData: vi.fn().mockResolvedValue({ distanceKm: 2.5, durationSeconds: 300 }),
}));

import { createOrder, generateRazorpayOrder } from '@/app/actions/orderActions';

describe('CheckoutForm offers badge (BUG-029)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) } as unknown as Response));
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_test_dummy';
    process.env.NEXT_PUBLIC_APP_BUILD_ID = 'test-build';
    function RazorpayBeforeEach() {
      return { open: vi.fn(), on: vi.fn() };
    }
    (window as unknown as { Razorpay: unknown }).Razorpay = vi.fn(RazorpayBeforeEach) as unknown as typeof window.Razorpay;
    mockGetActiveOffers.mockResolvedValue({
      success: true,
      data: [
        { id: 'd1', type: 'discount_percent', config: { percent: 10 }, active: true, start_time: null, end_time: null },
        { id: 'f1', type: 'free_delivery', config: { threshold: 1000 }, active: true, start_time: null, end_time: null },
      ],
    });
  });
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

describe('price-rise consent (F3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    // preset customer cache so formData has lat/lng and fields prefilled
    localStorage.setItem(
      'resto_customer_v1',
      JSON.stringify({ name: 'John Doe', phone: '9876543210', address: '123 Test St', lat: 24.79, lng: 85.01, savedAt: Date.now() })
    );
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) } as unknown as Response));
    process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_test_dummy';
    process.env.NEXT_PUBLIC_APP_BUILD_ID = 'test-build';
    function RazorpayBeforeEach() {
      return { open: vi.fn(), on: vi.fn() };
    }
    (window as unknown as { Razorpay: unknown }).Razorpay = vi.fn(RazorpayBeforeEach) as unknown as typeof window.Razorpay;
  });

  afterEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('shows the price-confirmation dialog when the server total exceeds the displayed total', async () => {
    mockGetActiveOffers.mockResolvedValue({ success: true, data: [] });
    (createOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: { id: 'order-1', total_amount: 600 },
    });
    (generateRazorpayOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      razorpayOrderId: 'rzp_123',
      amount: 60000,
      currency: 'INR',
    });
    // window.Razorpay stub per brief inside test body that reaches STEP2
    function RazorpayMock2() {
      return { open: vi.fn(), on: vi.fn() };
    }
    (window as unknown as { Razorpay: unknown }).Razorpay = vi.fn(RazorpayMock2) as unknown as typeof window.Razorpay;

    render(<CheckoutForm />);

    // wait for form to hydrate customer cache
    await waitFor(() => expect(screen.getByDisplayValue('John Doe')).toBeInTheDocument());

    // ensure fields are filled (hydrated) and submit
    // fill fallback if not hydrated
    const nameInput = screen.getByLabelText(/Full Name/i);
    const phoneInput = screen.getByLabelText(/Phone Number/i);
    const addressInput = screen.getByPlaceholderText(/Complete Address/i);
    fireEvent.change(nameInput, { target: { value: 'John Doe' } });
    fireEvent.change(phoneInput, { target: { value: '9876543210' } });
    fireEvent.change(addressInput, { target: { value: '123 Test St' } });

    const payButton = screen.getByRole('button', { name: /Pay & Order/i });
    fireEvent.click(payButton);

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Pay ₹600/)).toBeInTheDocument();
  });

  it('proceeds to Razorpay only after consent', async () => {
    mockGetActiveOffers.mockResolvedValue({ success: true, data: [] });
    (createOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: { id: 'order-1', total_amount: 600 },
    });
    (generateRazorpayOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      razorpayOrderId: 'rzp_123',
      amount: 60000,
      currency: 'INR',
    });
    const openMock = vi.fn();
    const onMock = vi.fn();
    function RazorpayMock() {
      return { open: openMock, on: onMock };
    }
    (window as unknown as { Razorpay: unknown }).Razorpay = vi.fn(RazorpayMock) as unknown as typeof window.Razorpay;

    render(<CheckoutForm />);
    await waitFor(() => expect(screen.getByDisplayValue('John Doe')).toBeInTheDocument());
    const nameInput = screen.getByLabelText(/Full Name/i);
    const phoneInput = screen.getByLabelText(/Phone Number/i);
    const addressInput = screen.getByPlaceholderText(/Complete Address/i);
    fireEvent.change(nameInput, { target: { value: 'John Doe' } });
    fireEvent.change(phoneInput, { target: { value: '9876543210' } });
    fireEvent.change(addressInput, { target: { value: '123 Test St' } });

    fireEvent.click(screen.getByRole('button', { name: /Pay & Order/i }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();
    // before consent, should not have called Razorpay yet
    expect(generateRazorpayOrder as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();

    const payConfirm = screen.getByTestId('price-confirm');
    fireEvent.click(payConfirm);

    await waitFor(() => expect(generateRazorpayOrder as ReturnType<typeof vi.fn>).toHaveBeenCalledWith('order-1'));
  });

  it('dismiss closes the dialog and does not initialize payment', async () => {
    mockGetActiveOffers.mockResolvedValue({ success: true, data: [] });
    (createOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: { id: 'order-1', total_amount: 600 },
    });
    (generateRazorpayOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      razorpayOrderId: 'rzp_123',
      amount: 60000,
      currency: 'INR',
    });
    function RazorpayMock2() {
      return { open: vi.fn(), on: vi.fn() };
    }
    (window as unknown as { Razorpay: unknown }).Razorpay = vi.fn(RazorpayMock2) as unknown as typeof window.Razorpay;

    render(<CheckoutForm />);
    await waitFor(() => expect(screen.getByDisplayValue('John Doe')).toBeInTheDocument());
    const nameInput = screen.getByLabelText(/Full Name/i);
    const phoneInput = screen.getByLabelText(/Phone Number/i);
    const addressInput = screen.getByPlaceholderText(/Complete Address/i);
    fireEvent.change(nameInput, { target: { value: 'John Doe' } });
    fireEvent.change(phoneInput, { target: { value: '9876543210' } });
    fireEvent.change(addressInput, { target: { value: '123 Test St' } });

    fireEvent.click(screen.getByRole('button', { name: /Pay & Order/i }));
    await screen.findByRole('dialog');

    const cancelBtn = screen.getByTestId('price-cancel');
    fireEvent.click(cancelBtn);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(generateRazorpayOrder as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
  });
});
