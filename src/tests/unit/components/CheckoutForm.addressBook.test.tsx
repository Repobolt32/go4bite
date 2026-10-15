import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import CheckoutForm from '@/components/CheckoutForm';
import { ADDRESS_BOOK_KEY, ADDRESS_BOOK_CAP, findAddressByCoords } from '@/lib/addressBook';
import { quoteDeliveryFee } from '@/app/actions/distanceActions';

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('next/script', () => ({ default: () => null }));
vi.mock('framer-motion', () => ({
  motion: new Proxy(
    {},
    {
      get: (_t: unknown, prop: string) =>
        prop === 'button'
          ? ({ children, ...p }: { children: React.ReactNode }) => React.createElement('button', p, children)
          : ({ children, ...p }: { children: React.ReactNode }) => React.createElement('div', p, children),
    },
  ),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
}));

const mockClearCart = vi.fn();
vi.mock('@/hooks/useCart', () => ({
  useCart: () => ({
    items: [{ id: 'item-1', name: 'Butter Chicken', price: 450, quantity: 1 }],
    totalPrice: 450,
    clearCart: mockClearCart,
    mounted: true,
  }),
}));

vi.mock('@/app/actions/orderActions', () => ({
  createOrder: vi.fn(),
  generateRazorpayOrder: vi.fn(),
  verifyPaymentSignature: vi.fn(),
  quoteOrder: vi.fn().mockResolvedValue({ success: true, data: { total_amount: 480, delivery_fee: 30, distance_km: 0, discount_amount: 0 } }),
  cancelOrder: vi.fn(),
}));
vi.mock('@/app/actions/offerActions', () => ({
  getActiveOffers: vi.fn().mockResolvedValue({ success: true, data: [] }),
}));
vi.mock('@/app/actions/settingsActions', () => ({
  getAppSettings: vi.fn().mockResolvedValue({ success: true, data: { delivery_enabled: true, max_delivery_radius: 10 } }),
}));
vi.mock('@/app/actions/distanceActions', () => ({
  quoteDeliveryFee: vi.fn(),
  getGoogleMapsRouteData: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/validation', () => ({
  getRestoCoordinates: () => ({ lat: 28.6, lng: 77.2 }),
}));
vi.mock('@/lib/pricing', () => ({
  calculateDeliveryFee: (km: number) => (km <= 2 ? 30 : km <= 3 ? 35 : km <= 5 ? 45 : 15 + Math.ceil(km) * 7),
}));
vi.mock('@/lib/batch', () => ({
  estimateRoadRoute: () => ({ distanceKm: 4.35, durationSeconds: 700 }),
}));

const savedAddresses = [
  { id: 'a1', label: 'Home', address: 'Flat 402, Sector 15, Rohini', lat: 28.7041, lng: 77.1025, distanceKm: 4.6, savedAt: 1 },
  { id: 'a2', label: 'Office', address: 'Tower B, Cyber Hub', lat: 28.495, lng: 77.089, distanceKm: 6.2, savedAt: 2 },
];
const seedBook = () => localStorage.setItem(ADDRESS_BOOK_KEY, JSON.stringify(savedAddresses));
const seedCustomer = (lat: number, lng: number) => localStorage.setItem(
  'resto_customer_v1',
  JSON.stringify({ name: 'John Doe', phone: '9876543210', address: 'Flat 402, Sector 15, Rohini', lat, lng, savedAt: Date.now() })
);

describe('address book wiring (VC-1/VC-2/VC-3)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    (quoteDeliveryFee as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, data: { distanceKm: 5.4, deliveryFee: 15 + Math.ceil(5.4) * 7 } });
  });
  afterEach(() => { localStorage.clear(); });

  it('selecting a saved address sets the exact slab fee without any server call (VC-1)', async () => {
    seedBook(); // no customer cache: book loads on mount regardless
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CheckoutForm />); });
    expect(quoteDeliveryFee).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('address-radio-a2')); // 6.2 km -> 15+7*7 = 64
    const addressInput = screen.getByLabelText(/Complete Delivery Address/i) as HTMLTextAreaElement;
    expect(addressInput.value).toBe('Tower B, Cyber Hub');
    expect(screen.getAllByText('₹64').length).toBeGreaterThan(0);
    expect(screen.getByText(/fee is exact/i)).toBeInTheDocument();
    expect(quoteDeliveryFee).not.toHaveBeenCalled(); // zero API cost on select
    view!.unmount();
  });

  it('hydration prefers the matching saved entry over the estimate (VC-2)', async () => {
    seedBook();
    seedCustomer(28.7041, 77.1025);
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CheckoutForm />); });
    expect(screen.getByTestId('address-radio-a1')).toBeChecked();
    const addressInput = screen.getByLabelText(/Complete Delivery Address/i) as HTMLTextAreaElement;
    expect(addressInput.value).toBe('Flat 402, Sector 15, Rohini');
    view!.unmount();
  });

  it('save-current-pin issues exactly one quote and persists distanceKm (VC-3)', async () => {
    seedCustomer(28.5355, 77.391); // hydrated confirmed pin, no matching radio
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CheckoutForm />); });
    fireEvent.change(screen.getByLabelText(/Save this pin as/i), { target: { value: 'Work' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-address-row'));
    });
    expect(quoteDeliveryFee).toHaveBeenCalledTimes(1);
    const entry = findAddressByCoords(28.5355, 77.391)!;
    expect(entry).not.toBeNull();
    expect(entry.distanceKm).toBe(5.4);
    expect(entry.label).toBe('Work');
    view!.unmount();
    await act(async () => { render(<CheckoutForm />); });
    expect(screen.getByTestId('address-radio-' + findAddressByCoords(28.5355, 77.391)!.id)).toBeTruthy();
  });

  it('crossing or removing one address card removes only that card and keeps the other (no 2-for-1 delete bug)', async () => {
    seedBook(); // loads a1 (Home) and a2 (Office)
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(<CheckoutForm />); });
    expect(screen.getByTestId('address-radio-a1')).toBeInTheDocument();
    expect(screen.getByTestId('address-radio-a2')).toBeInTheDocument();

    // Remove only a1
    await act(async () => {
      fireEvent.click(screen.getByTestId('address-remove-a1'));
    });

    // a1 is removed, a2 remains!
    expect(screen.queryByTestId('address-radio-a1')).toBeNull();
    expect(screen.getByTestId('address-radio-a2')).toBeInTheDocument();
    view!.unmount();
  });

  it('cap constant is 5 (lib contract referenced by the save flow)', () => {
    expect(ADDRESS_BOOK_CAP).toBe(5);
  });
});
