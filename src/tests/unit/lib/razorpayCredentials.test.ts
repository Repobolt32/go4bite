import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const db = vi.hoisted(() => ({ from: vi.fn() }));

vi.mock('@/lib/supabaseAdmin', () => ({ supabaseAdmin: { from: db.from } }));

import {
  resolveRazorpayCredentials,
  getDeploymentTenantId,
  resetRazorpayTenantCache,
  PaymentTenantError,
} from '@/lib/razorpayCredentials';

const ENV_KEYS = [
  'NEXT_PUBLIC_RESTO_ID',
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
] as const;
const saved: Record<string, string | undefined> = {};

function selectRestaurantsRow(id: string | null): void {
  db.from.mockReturnValue({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({ data: id ? { id } : null, error: null }),
      }),
    }),
  });
}

beforeEach(() => {
  resetRazorpayTenantCache();
  db.from.mockReset();
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('resolveRazorpayCredentials', () => {
  it('throws PaymentTenantError when tenantId is null', async () => {
    await expect(resolveRazorpayCredentials(null)).rejects.toThrow(PaymentTenantError);
    await expect(resolveRazorpayCredentials(null)).rejects.toThrow(/Payment tenant not configured/);
  });

  it('throws when tenantId is empty or whitespace', async () => {
    await expect(resolveRazorpayCredentials('')).rejects.toThrow(/Payment tenant not configured/);
    await expect(resolveRazorpayCredentials('   ')).rejects.toThrow(/Payment tenant not configured/);
  });

  it('validates the tenant BEFORE reading credentials env (VC-1 ordering)', async () => {
    process.env.NEXT_PUBLIC_RESTO_ID = 'resto-a';
    selectRestaurantsRow('tenant-A');
    // RAZORPAY_KEY_ID/SECRET intentionally absent: a mismatch error (not a key
    // error) proves tenant validation runs first.
    await expect(resolveRazorpayCredentials('tenant-B')).rejects.toThrow(/mismatch/);
  });

  it('throws when tenantId does not match the deployment tenant', async () => {
    process.env.NEXT_PUBLIC_RESTO_ID = 'resto-a';
    selectRestaurantsRow('tenant-A');
    await expect(resolveRazorpayCredentials('tenant-B')).rejects.toThrow(/mismatch/);
  });

  it('throws when RAZORPAY_KEY_ID is missing', async () => {
    process.env.NEXT_PUBLIC_RESTO_ID = 'resto-a';
    selectRestaurantsRow('tenant-A');
    process.env.RAZORPAY_KEY_SECRET = 'sk_test';
    await expect(resolveRazorpayCredentials('tenant-A')).rejects.toThrow(/RAZORPAY_KEY_ID/);
  });

  it('throws when RAZORPAY_KEY_SECRET is missing', async () => {
    process.env.NEXT_PUBLIC_RESTO_ID = 'resto-a';
    selectRestaurantsRow('tenant-A');
    process.env.RAZORPAY_KEY_ID = 'rzp_test_x';
    await expect(resolveRazorpayCredentials('tenant-A')).rejects.toThrow(/RAZORPAY_KEY_SECRET/);
  });

  it('returns env credentials after tenant validation passes', async () => {
    process.env.NEXT_PUBLIC_RESTO_ID = 'resto-a';
    selectRestaurantsRow('tenant-A');
    process.env.RAZORPAY_KEY_ID = 'rzp_test_x';
    process.env.RAZORPAY_KEY_SECRET = 'sk_test';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test';
    const creds = await resolveRazorpayCredentials('tenant-A');
    expect(creds).toEqual({ keyId: 'rzp_test_x', keySecret: 'sk_test', webhookSecret: 'whsec_test' });
  });

  it('returns empty webhookSecret when env var unset (never throws on it)', async () => {
    process.env.NEXT_PUBLIC_RESTO_ID = 'resto-a';
    selectRestaurantsRow('tenant-A');
    process.env.RAZORPAY_KEY_ID = 'rzp_test_x';
    process.env.RAZORPAY_KEY_SECRET = 'sk_test';
    const creds = await resolveRazorpayCredentials('tenant-A');
    expect(creds.webhookSecret).toBe('');
  });

  it('never returns a default tenant: every invalid input rejects (VC-6)', async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_x';
    process.env.RAZORPAY_KEY_SECRET = 'sk_test';
    for (const t of [null, '', 'unknown-tenant']) {
      await expect(resolveRazorpayCredentials(t)).rejects.toBeInstanceOf(PaymentTenantError);
    }
  });
});

describe('getDeploymentTenantId', () => {
  it('returns null when NEXT_PUBLIC_RESTO_ID is unset — no DB hit', async () => {
    expect(await getDeploymentTenantId()).toBeNull();
    expect(db.from).not.toHaveBeenCalled();
  });

  it('throws an actionable error when env set but no restaurants row exists', async () => {
    process.env.NEXT_PUBLIC_RESTO_ID = 'resto-x';
    selectRestaurantsRow(null);
    await expect(getDeploymentTenantId()).rejects.toThrow(/clone-config\.sql step 3/);
  });

  it('resolves the env value to restaurants.id', async () => {
    process.env.NEXT_PUBLIC_RESTO_ID = 'resto-a';
    selectRestaurantsRow('tenant-A');
    expect(await getDeploymentTenantId()).toBe('tenant-A');
  });

  it('caches the resolved tenant — DB hit exactly once (VC-6e)', async () => {
    process.env.NEXT_PUBLIC_RESTO_ID = 'resto-a';
    selectRestaurantsRow('tenant-A');
    expect(await getDeploymentTenantId()).toBe('tenant-A');
    expect(await getDeploymentTenantId()).toBe('tenant-A');
    expect(db.from).toHaveBeenCalledTimes(1);
  });

  it('does not cache errors', async () => {
    process.env.NEXT_PUBLIC_RESTO_ID = 'resto-a';
    selectRestaurantsRow(null);
    await expect(getDeploymentTenantId()).rejects.toThrow();
    selectRestaurantsRow('tenant-A');
    expect(await getDeploymentTenantId()).toBe('tenant-A');
  });
});
