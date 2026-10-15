import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { OrderInput } from '@/app/actions/orderActions';

const svc = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
const dist = vi.hoisted(() => ({ getGoogleMapsRouteData: vi.fn() }));

vi.mock('@/lib/supabaseAdmin', () => ({ supabaseAdmin: { from: svc.from, rpc: svc.rpc } }));
vi.mock('@/app/actions/distanceActions', () => ({ getGoogleMapsRouteData: dist.getGoogleMapsRouteData }));
vi.mock('@/lib/license', () => ({ getLicenseState: vi.fn().mockResolvedValue('active') }));
vi.mock('@/lib/rateLimit', () => ({ rateLimit: vi.fn(() => ({ allowed: true, remaining: 9 })) }));
vi.mock('@/lib/razorpayCredentials', () => ({
  PaymentTenantError: class PaymentTenantError extends Error {
    constructor(m: string) {
      super(m);
      this.name = 'PaymentTenantError';
    }
  },
  getDeploymentTenantId: vi.fn(async () => null),
  resolveRazorpayCredentials: vi.fn(async () => ({ keyId: 'rzp_test_unit', keySecret: 'test_secret', webhookSecret: 'whsec_test' })),
}));

import { calculateDeliveryFee } from '@/lib/pricing';
import { quoteOrder } from '@/app/actions/orderActions';

const validInput: OrderInput = {
  customer_name: 'Test User',
  customer_phone: '1234567890',
  delivery_address: '123 Test St',
  items: [{ id: 'item1', name: 'Pizza', price: 200, quantity: 2 }],
  total_amount: 499,
  payment_method: 'cod',
  lat: 24.79,
  lng: 85.01,
};

const chainFor = (table: string) => {
  if (table === 'menu_items')
    return { select: () => ({ eq: () => ({ in: async () => ({ data: [{ id: 'item1', price: 200, name: 'Pizza' }], error: null }) }) }) };
  if (table === 'offers') return { select: () => ({ eq: async () => ({ data: [], error: null }) }) };
  if (table === 'restaurant_settings') return { select: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }) };
  if (table === 'app_settings') return { select: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }) };
  throw new Error(`quote test: unexpected table ${table}`);
};

describe('quoteOrder (price preview — no DB write)', () => {
  beforeEach(() => {
    svc.from.mockReset();
    svc.rpc.mockReset();
    svc.rpc.mockImplementation(() => {
      throw new Error('quoteOrder must never write: rpc() called');
    });
    svc.from.mockImplementation((table: string) => chainFor(table));
    dist.getGoogleMapsRouteData.mockResolvedValue({ distanceKm: 2.5, durationSeconds: 300 });
  });

  it('returns success:false without any DB hit when validation fails', async () => {
    const result = await quoteOrder({ ...validInput, customer_name: '' });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBe('Name must be at least 2 characters.');
    expect(svc.from).not.toHaveBeenCalled();
    expect(svc.rpc).not.toHaveBeenCalled();
  });

  it('returns the server-computed total (items + real-route fee − offers) and never writes', async () => {
    const result = await quoteOrder(validInput);
    expect(result.success).toBe(true);
    if (result.success) {
      const expected = 200 * 2 + calculateDeliveryFee(2.5);
      expect(result.data.total_amount).toBe(expected);
      expect(result.data.delivery_fee).toBe(calculateDeliveryFee(2.5));
      expect(result.data.distance_km).toBe(2.5);
      expect(result.data.discount_amount).toBe(0);
    }
    expect(svc.rpc).not.toHaveBeenCalled();
  });

  it('fails with the same menu-unavailable error as createOrder', async () => {
    svc.from.mockImplementation((table: string) =>
      table === 'menu_items'
        ? { select: () => ({ eq: () => ({ in: async () => ({ data: [], error: null }) }) }) }
        : chainFor(table)
    );
    const result = await quoteOrder(validInput);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBe('Invalid menu items: Pizza');
  });
});
