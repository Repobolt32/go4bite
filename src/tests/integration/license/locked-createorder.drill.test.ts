import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetLicenseCache } from '@/lib/license';
import type { OrderInput } from '@/app/actions/orderActions';

// NO vi.mock('@/lib/license') — real getLicenseState against fetch

const mocks = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockSingle: vi.fn(),
  mockEq: vi.fn(),
  mockNeq: vi.fn(),
  mockIn: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
}));

const authMocks = vi.hoisted(() => ({
  verifyCustomerSession: vi.fn(),
  signCustomerSession: vi.fn(),
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: mocks.mockFrom,
    rpc: mocks.mockRpc,
  },
}));

vi.mock('@/lib/auth', () => ({
  verifyCustomerSession: authMocks.verifyCustomerSession,
  signCustomerSession: authMocks.signCustomerSession,
}));

vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({
    set: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
  }),
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

vi.mock('@/lib/rateLimit', () => ({
  rateLimit: vi.fn(() => ({ allowed: true, remaining: 9 })),
}));

vi.mock('@/app/actions/distanceActions', () => ({
  getGoogleMapsRouteData: vi.fn().mockResolvedValue({ distanceKm: 2.5, durationSeconds: 300 }),
}));

import { createOrder } from '@/app/actions/orderActions';

function tenDaysAgo(): string {
  const d = new Date();
  d.setDate(d.getDate() - 10);
  return d.toISOString().slice(0, 10);
}

function yesterday(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

function mockCentralRow(row: { plan_expiry: string; active: boolean } | null) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve(row ? [row] : []),
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const validCodInput: OrderInput = {
  customer_name: 'Drill User',
  customer_phone: '9876543210',
  delivery_address: '123 Drill Street, Test City',
  payment_method: 'cod',
  items: [{ id: 'item1', name: 'Pizza', price: 200, quantity: 2 } as unknown as OrderInput['items'][number]],
  total_amount: 400,
  lat: 24.79,
  lng: 85.01,
} as unknown as OrderInput;

describe('locked createOrder gate (live license drill)', () => {
  let currentTable = '';
  const originalEnv: Record<string, string | undefined> = {};
  const chain = {
    select: mocks.mockSelect,
    insert: mocks.mockInsert,
    update: mocks.mockUpdate,
    eq: mocks.mockEq,
    neq: mocks.mockNeq,
    in: mocks.mockIn,
    single: mocks.mockSingle,
  };

  beforeEach(() => {
    originalEnv.NEXT_PUBLIC_RESTO_ID = process.env.NEXT_PUBLIC_RESTO_ID;
    originalEnv.NEXT_PUBLIC_LICENSE_URL = process.env.NEXT_PUBLIC_LICENSE_URL;
    originalEnv.NEXT_PUBLIC_LICENSE_ANON_KEY = process.env.NEXT_PUBLIC_LICENSE_ANON_KEY;
    originalEnv.NEXT_PUBLIC_RESTO_LAT = process.env.NEXT_PUBLIC_RESTO_LAT;
    originalEnv.NEXT_PUBLIC_RESTO_LNG = process.env.NEXT_PUBLIC_RESTO_LNG;
    process.env.NEXT_PUBLIC_RESTO_ID = 'test-resto-id';
    process.env.NEXT_PUBLIC_LICENSE_URL = 'https://license.supabase.co';
    process.env.NEXT_PUBLIC_LICENSE_ANON_KEY = 'test-anon-key';
    process.env.NEXT_PUBLIC_RESTO_LAT = '24.79';
    process.env.NEXT_PUBLIC_RESTO_LNG = '85.01';

    resetLicenseCache();
    vi.unstubAllGlobals();

    currentTable = '';
    mocks.mockFrom.mockReset();
    mocks.mockSelect.mockReset();
    mocks.mockSingle.mockReset();
    mocks.mockEq.mockReset();
    mocks.mockNeq.mockReset();
    mocks.mockIn.mockReset();
    mocks.mockRpc.mockReset();
    authMocks.verifyCustomerSession.mockReset();
    authMocks.signCustomerSession.mockReset();
    authMocks.verifyCustomerSession.mockResolvedValue({ success: true, session: { phone: '9876543210', orderIds: [] } });
    authMocks.signCustomerSession.mockResolvedValue('mock-jwt');

    mocks.mockFrom.mockImplementation((table: string) => {
      currentTable = table;
      return chain as unknown as ReturnType<typeof mocks.mockFrom>;
    });
    mocks.mockSelect.mockReturnValue(chain as unknown as ReturnType<typeof mocks.mockSelect>);
    mocks.mockNeq.mockReturnValue(chain as unknown as ReturnType<typeof mocks.mockNeq>);
    mocks.mockEq.mockImplementation(() => {
      if (currentTable === 'offers') {
        return Promise.resolve({ data: [], error: null }) as unknown as ReturnType<typeof mocks.mockEq>;
      }
      return chain as unknown as ReturnType<typeof mocks.mockEq>;
    });
    mocks.mockIn.mockImplementation(() => {
      if (currentTable === 'menu_items') {
        return Promise.resolve({ data: [{ id: 'item1', price: 200 }], error: null }) as unknown as ReturnType<typeof mocks.mockIn>;
      }
      return chain as unknown as ReturnType<typeof mocks.mockIn>;
    });
    mocks.mockSingle.mockResolvedValue({
      data: { id: 'order-1', online_status: true, payment_status: 'pending', total_amount: 400, razorpay_order_id: null, customer_phone: '9876543210', order_status: 'confirmed' },
      error: null,
    });
    mocks.mockRpc.mockResolvedValue({ data: 'order-1', error: null });
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(originalEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetLicenseCache();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('rejects COD createOrder when central row is locked', async () => {
    mockCentralRow({ active: false, plan_expiry: tenDaysAgo() });
    resetLicenseCache();
    const result = await createOrder(validCodInput);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toContain('temporarily unavailable');
    }
  });

  it('accepts COD createOrder during grace', async () => {
    mockCentralRow({ active: true, plan_expiry: yesterday() });
    resetLicenseCache();
    const result = await createOrder(validCodInput);
    expect(result.success).toBe(true);
    expect(result.data?.id).toBe('order-1');
  });
});
