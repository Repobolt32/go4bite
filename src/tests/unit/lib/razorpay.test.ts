import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/razorpayCredentials', () => {
  class PaymentTenantError extends Error {
    constructor(m: string) {
      super(m);
      this.name = 'PaymentTenantError';
    }
  }
  return {
    PaymentTenantError,
    getDeploymentTenantId: vi.fn(async () => 'tenant-1'),
    resolveRazorpayCredentials: vi.fn(async (t: string | null) => {
      if (!t) throw new PaymentTenantError('Payment tenant not configured');
      return { keyId: 'rzp_test_unit', keySecret: 'test_secret', webhookSecret: '' };
    }),
  };
});

describe('getRazorpayClient (tenant factory)', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('returns the same SDK instance for the same tenant', async () => {
    const { getRazorpayClient } = await import('@/lib/razorpay');
    const a = await getRazorpayClient('tenant-1');
    const b = await getRazorpayClient('tenant-1');
    expect(a).toBe(b);
  });

  it('returns distinct SDK instances for distinct tenants', async () => {
    const { getRazorpayClient } = await import('@/lib/razorpay');
    const a = await getRazorpayClient('tenant-1');
    const b = await getRazorpayClient('tenant-2');
    expect(a).not.toBe(b);
  });

  it('rejects when the resolver rejects (null tenant)', async () => {
    const { getRazorpayClient } = await import('@/lib/razorpay');
    await expect(getRazorpayClient(null)).rejects.toThrow(/Payment tenant not configured/);
  });
});

describe('razorpay', () => {
  const ORIGINAL_KEY_ID = process.env.RAZORPAY_KEY_ID;
  const ORIGINAL_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET;

  afterEach(() => {
    process.env.RAZORPAY_KEY_ID = ORIGINAL_KEY_ID;
    process.env.RAZORPAY_KEY_SECRET = ORIGINAL_KEY_SECRET;
    vi.resetModules();
  });

  it('should export razorpay instance when env vars are set', { timeout: 15000 }, async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_xxx';
    process.env.RAZORPAY_KEY_SECRET = 'test_secret';

    const { razorpay } = await import('@/lib/razorpay');
    expect(razorpay).toBeDefined();
    expect(razorpay.orders).toBeDefined();
  });

  it('should throw if RAZORPAY_KEY_ID is missing', async () => {
    delete process.env.RAZORPAY_KEY_ID;
    process.env.RAZORPAY_KEY_SECRET = 'test_secret';

    await expect(import('@/lib/razorpay')).rejects.toThrow(
      'RAZORPAY_KEY_ID is not defined'
    );
  });

  it('should throw if RAZORPAY_KEY_SECRET is missing', async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_xxx';
    delete process.env.RAZORPAY_KEY_SECRET;

    await expect(import('@/lib/razorpay')).rejects.toThrow(
      'RAZORPAY_KEY_SECRET is not defined'
    );
  });
});
