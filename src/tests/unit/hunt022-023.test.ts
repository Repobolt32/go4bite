import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';

const mocks = vi.hoisted(() => ({
  mockVerifyAdminSession: vi.fn(),
  mockVerifyRiderToken: vi.fn(),
  mockVerifyRiderSession: vi.fn(),
  mockSingle: vi.fn(),
  mockFrom: vi.fn(),
  mockSelect: vi.fn(),
  mockEq: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  verifyAdminSession: mocks.mockVerifyAdminSession,
  verifyRiderToken: mocks.mockVerifyRiderToken,
  verifyRiderSession: mocks.mockVerifyRiderSession,
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: mocks.mockFrom,
  },
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

import { getRestaurantSettings } from '@/app/actions/ownerActions';
import { getRiderStats, getRider24HHistory } from '@/app/actions/riderActions';
import { logger } from '@/lib/logger';

const PII_PHONE = ['98765', '43210'].join(' ');

describe('HUNT-022 — Operational reads callable without a gate', () => {
  const REAL_RIDER_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const RANDOM_RIDER_ID = '99999999-8888-7777-6666-555555555555';
  const VALID_UUID = '11111111-2222-3333-4444-555555555555';

  beforeEach(() => {
    vi.clearAllMocks();
    // Default chain for supabase
    const chain: Record<string, unknown> = {
      select: mocks.mockSelect,
      eq: mocks.mockEq,
      single: mocks.mockSingle,
    };
    chain.gte = vi.fn(() => chain);
    chain.order = vi.fn(() => chain);
    chain.limit = vi.fn(() => Promise.resolve({ data: [], error: null }));
    mocks.mockFrom.mockReturnValue(chain as unknown as ReturnType<typeof mocks.mockFrom>);
    mocks.mockSelect.mockReturnValue(chain as unknown as ReturnType<typeof mocks.mockSelect>);
    mocks.mockEq.mockReturnValue(chain as unknown as ReturnType<typeof mocks.mockEq>);
    // Default admin/rider auth: unauthorized (for unauthenticated tests)
    mocks.mockVerifyAdminSession.mockResolvedValue({ success: false, error: 'Unauthorized' });
    mocks.mockVerifyRiderToken.mockResolvedValue({ success: false, error: 'Unauthorized' });
    mocks.mockVerifyRiderSession.mockResolvedValue({ success: false, error: 'Unauthorized' });
  });

  it('getRestaurantSettings unauthenticated → Unauthorized, no data', async () => {
    mocks.mockVerifyAdminSession.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });

    const result = await getRestaurantSettings();

    expect(result.success).toBe(false);
    expect(result.error).toBe('Unauthorized');
    expect((result as unknown as { data?: unknown }).data).toBeUndefined();
    expect(mocks.mockFrom).not.toHaveBeenCalled();
  });

  it('operational rider reads without a session → identical generic results for real vs random ids, no DB', async () => {
    const realHistory = await getRider24HHistory('', REAL_RIDER_ID);
    const randomHistory = await getRider24HHistory('', RANDOM_RIDER_ID);

    expect(realHistory).toEqual({ success: false, error: 'Unauthorized', data: [] });
    expect(randomHistory).toEqual(realHistory);

    const realStats = await getRiderStats(REAL_RIDER_ID, 'bad-token');
    const randomStats = await getRiderStats(RANDOM_RIDER_ID, 'bad-token');
    expect(realStats).toEqual(randomStats);
    expect(mocks.mockFrom).not.toHaveBeenCalled();
  });

  it('a token for one rider cannot read another rider id → Unauthorized (no oracle)', async () => {
    mocks.mockVerifyRiderToken.mockResolvedValue({
      success: true,
      session: { id: REAL_RIDER_ID, name: 'Rider', phone: '9999999999' },
    });

    const history = await getRider24HHistory('valid-token-for-real-rider', RANDOM_RIDER_ID);
    expect(history).toEqual({
      success: false,
      error: 'Unauthorized: rider session does not match',
      data: [],
    });

    const stats = await getRiderStats(RANDOM_RIDER_ID, 'valid-token-for-real-rider');
    expect(stats).toEqual({
      totalDeliveries: 0, totalEarnings: 0, todayDeliveries: 0, todayEarnings: 0,
      todayDistanceKm: 0, weekDeliveries: 0, weekEarnings: 0,
    });
    expect(mocks.mockFrom).not.toHaveBeenCalled();
  });

  it('getRestaurantSettings authorized admin succeeds', async () => {
    mocks.mockVerifyAdminSession.mockResolvedValue({ success: true, session: { role: 'admin' } });
    mocks.mockSingle.mockResolvedValueOnce({ data: { id: 1, prep_time_minutes: 20 }, error: null });

    const result = await getRestaurantSettings();

    expect(result.success).toBe(true);
    expect(result.data).toEqual({ id: 1, prep_time_minutes: 20 });
  });

  it('authorized rider history passes the single auth gate and reads orders once', async () => {
    mocks.mockVerifyRiderToken.mockResolvedValue({
      success: true,
      session: { id: VALID_UUID, name: 'Rider', phone: '9999999999' },
    });

    const result = await getRider24HHistory('valid-token', VALID_UUID);

    expect(result).toEqual({ success: true, data: [] });
    expect(mocks.mockVerifyRiderToken).toHaveBeenCalledTimes(1);
    expect(mocks.mockFrom).toHaveBeenCalledWith('orders');
  });
});

describe('HUNT-023 — Runtime env docs + error observability drift', () => {
  it('.env.example documents TRUST_PROXY, NEXT_PUBLIC_GRACE_PERIOD_MS, NEXT_PUBLIC_APP_BUILD_ID, E2E_ALLOWED', () => {
    const envExamplePath = path.resolve(process.cwd(), '.env.example');
    const content = fs.readFileSync(envExamplePath, 'utf-8');
    expect(content).toContain('TRUST_PROXY');
    expect(content).toContain('NEXT_PUBLIC_GRACE_PERIOD_MS');
    expect(content).toContain('NEXT_PUBLIC_APP_BUILD_ID');
    expect(content).toContain('E2E_ALLOWED');
    // Ensure they have safe placeholders, not empty or real secrets
    expect(content).toMatch(/TRUST_PROXY\s*=\s*(false|0|true|1)/);
    expect(content).toMatch(/NEXT_PUBLIC_GRACE_PERIOD_MS\s*=\s*\d+/);
    expect(content).toMatch(/NEXT_PUBLIC_APP_BUILD_ID\s*=\s*\S+/);
    expect(content).toMatch(/^E2E_ALLOWED\s*=\s*false$/m);
    // No real secret values should appear
    expect(content).not.toMatch(/sk_live|rzp_live|your_real_secret/i);
  });

  it('logger.error sanitizes PII/secrets and records actionable redacted runtime failure', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const errorWithPii = {
      message: 'DB failed',
      customer_phone: '+91 9876543210',
      address: '123 Main St',
      token: 'secret-jwt-token',
      password: 'hunter2',
      nested: { phone: '9876543210', address: 'hidden' },
    };

    logger.error('[test] Controlled non-prod server/action error:', 'phone +91 ' + PII_PHONE, errorWithPii);

    expect(consoleSpy).toHaveBeenCalled();
    const callArgs = consoleSpy.mock.calls[0];
    // prefix is first arg, sanitized rest are subsequent args
    expect(callArgs[0]).toBe('[test] Controlled non-prod server/action error:');
    // phone in rest string should be masked
    const phoneArg = callArgs[1] as string;
    expect(phoneArg).not.toContain(PII_PHONE);
    expect(phoneArg).toContain('***-***-****');
    // object keys with pii should be redacted
    const objArg = callArgs[2] as Record<string, unknown>;
    expect(objArg.customer_phone).toBe('[REDACTED]');
    expect(objArg.address).toBe('[REDACTED]');
    expect(objArg.token).toBe('[REDACTED]');
    expect(objArg.password).toBe('[REDACTED]');
    expect((objArg.nested as Record<string, unknown>).phone).toBe('[REDACTED]');
    // Ensure raw secrets not present in serialized call
    const serialized = JSON.stringify(callArgs);
    expect(serialized).not.toContain('secret-jwt-token');
    expect(serialized).not.toContain('hunter2');
    expect(serialized).not.toContain('+91 9876543210');

    consoleSpy.mockRestore();
  });

  it('logger.error redacts phone pattern in plain string arg', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    logger.error('[prefix]', 'call failed for +91 ' + PII_PHONE + ' at address');
    const callArgs = spy.mock.calls[0];
    const phoneString = callArgs[1] as string;
    expect(phoneString).not.toContain(PII_PHONE);
    expect(phoneString).toContain('***-***-****');
    spy.mockRestore();
  });
});
