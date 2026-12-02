import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  sendWhatsAppOtp: vi.fn(),
  signCustomerSession: vi.fn(),
  headers: vi.fn(),
  cookies: vi.fn(),
  cookieSet: vi.fn(),
  loggerLog: vi.fn(),
  loggerWarn: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
}));

vi.mock('@/lib/whatsapp', () => ({
  sendWhatsAppOtp: mocks.sendWhatsAppOtp,
}));

vi.mock('@/lib/auth', () => ({
  signCustomerSession: mocks.signCustomerSession,
}));

vi.mock('next/headers', () => ({
  headers: mocks.headers,
  cookies: mocks.cookies,
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    log: mocks.loggerLog,
    warn: mocks.loggerWarn,
    error: mocks.loggerError,
  },
}));

import { requestRecoveryOtp } from '@/app/actions/recoveryActions';
import { hashRecoveryOtp } from '@/lib/recoveryOtp';

const TEST_SECRET = 'test-recovery-otp-secret-32-chars!!';

const ENV_KEYS = [
  'RECOVERY_OTP_ENABLED',
  'RECOVERY_OTP_SECRET',
  'RECOVERY_PHONE_COUNTRY_CODE',
  'RECOVERY_OTP_TTL_SECONDS',
  'RECOVERY_OTP_MAX_ATTEMPTS',
  'TRUST_PROXY',
] as const;

describe('requestRecoveryOtp', () => {
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    process.env.RECOVERY_OTP_ENABLED = 'true';
    process.env.RECOVERY_OTP_SECRET = TEST_SECRET;
    process.env.TRUST_PROXY = '1';

    mocks.headers.mockResolvedValue(new Headers({ 'x-real-ip': '203.0.113.10' }));
    mocks.cookies.mockResolvedValue({ set: mocks.cookieSet, get: vi.fn() });
    mocks.rpc.mockResolvedValue({ data: 'ok', error: null });
    mocks.sendWhatsAppOtp.mockResolvedValue({ status: 'sent', messageId: 'wamid.test-1' });
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] !== undefined) {
        process.env[key] = savedEnv[key];
      } else {
        delete process.env[key];
      }
    }
  });

  it('returns unavailable when RECOVERY_OTP_ENABLED is unset or false without touching DB or WhatsApp', async () => {
    delete process.env.RECOVERY_OTP_ENABLED;
    const resUnset = await requestRecoveryOtp('9876543210');
    expect(resUnset).toEqual({ success: false, error: 'Recovery is unavailable' });

    process.env.RECOVERY_OTP_ENABLED = 'false';
    const resFalse = await requestRecoveryOtp('9876543210');
    expect(resFalse).toEqual({ success: false, error: 'Recovery is unavailable' });

    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.sendWhatsAppOtp).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('returns Invalid phone for malformed phone numbers without touching DB or WhatsApp', async () => {
    for (const bad of ['', '12345', 'not-a-phone', '+449876543210']) {
      const res = await requestRecoveryOtp(bad);
      expect(res).toEqual({ success: false, error: 'Invalid phone' });
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.sendWhatsAppOtp).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('issues hashed OTP, sends WhatsApp OTP, never queries orders, and never mints session/cookie', async () => {
    const res = await requestRecoveryOtp('+91 98765-43210');

    expect(res).toEqual({ success: true });
    expect(Object.keys(res)).toEqual(['success']);

    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    const [rpcName, rpcArgs] = mocks.rpc.mock.calls[0] as [string, Record<string, unknown>];
    expect(rpcName).toBe('issue_recovery_otp');
    expect(rpcArgs).toMatchObject({
      p_id: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      ),
      p_phone_local: '9876543210',
      p_phone_e164: '+919876543210',
      p_code_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      p_request_ip: '203.0.113.10',
      p_ttl_seconds: 300,
      p_max_attempts: 3,
    });

    expect(mocks.sendWhatsAppOtp).toHaveBeenCalledTimes(1);
    const [sentE164, sentCode] = mocks.sendWhatsAppOtp.mock.calls[0] as [string, string];
    expect(sentE164).toBe('+919876543210');
    expect(sentCode).toMatch(/^\d{6}$/);
    expect(rpcArgs.p_code_hash).not.toBe(sentCode);
    expect(rpcArgs.p_code_hash).toBe(
      hashRecoveryOtp(rpcArgs.p_id as string, '9876543210', sentCode)
    );

    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.signCustomerSession).not.toHaveBeenCalled();
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it('returns generic rate-limit error for phone_rate_limited and ip_rate_limited without sending WhatsApp', async () => {
    for (const status of ['phone_rate_limited', 'ip_rate_limited']) {
      mocks.rpc.mockResolvedValueOnce({ data: status, error: null });
      const res = await requestRecoveryOtp('9876543210');
      expect(res).toEqual({ success: false, error: 'Too many attempts. Try again later.' });
    }
    expect(mocks.sendWhatsAppOtp).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.signCustomerSession).not.toHaveBeenCalled();
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it('returns generic error on DB RPC failure without sending WhatsApp', async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'db error for 9876543210' },
    });

    const res = await requestRecoveryOtp('9876543210');
    expect(res).toEqual({
      success: false,
      error: "Couldn't send a WhatsApp code. Try again or call the restaurant.",
    });
    expect(mocks.sendWhatsAppOtp).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('returns generic error on WhatsApp terminal or retryable failure, leaves row unconsumed, and mints no session', async () => {
    mocks.sendWhatsAppOtp.mockResolvedValueOnce({
      status: 'terminal',
      error: 'Invalid template',
      statusCode: 400,
    });
    const resTerminal = await requestRecoveryOtp('9876543210');
    expect(resTerminal).toEqual({
      success: false,
      error: "Couldn't send a WhatsApp code. Try again or call the restaurant.",
    });

    mocks.sendWhatsAppOtp.mockResolvedValueOnce({
      status: 'retryable',
      error: 'Rate limited',
      statusCode: 429,
    });
    const resRetryable = await requestRecoveryOtp('9876543210');
    expect(resRetryable).toEqual({
      success: false,
      error: "Couldn't send a WhatsApp code. Try again or call the restaurant.",
    });

    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc.mock.calls.every((call) => call[0] === 'issue_recovery_otp')).toBe(true);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.signCustomerSession).not.toHaveBeenCalled();
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it('falls back to unknown IP when headers() throws outside a request scope', async () => {
    mocks.headers.mockRejectedValueOnce(new Error('headers outside request'));

    const res = await requestRecoveryOtp('9876543210');
    expect(res).toEqual({ success: true });
    expect(mocks.rpc).toHaveBeenCalledWith(
      'issue_recovery_otp',
      expect.objectContaining({ p_request_ip: 'unknown' })
    );
  });

  it('never logs phone, OTP code, or hash on success or failure', async () => {
    const phoneInput = '+91 98765-43210';
    await requestRecoveryOtp(phoneInput);

    mocks.rpc.mockResolvedValueOnce({ data: 'phone_rate_limited', error: null });
    await requestRecoveryOtp(phoneInput);

    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'failed for +919876543210' },
    });
    await requestRecoveryOtp(phoneInput);

    mocks.sendWhatsAppOtp.mockResolvedValueOnce({
      status: 'terminal',
      error: 'send failed for +919876543210',
      statusCode: 400,
    });
    await requestRecoveryOtp(phoneInput);

    const allLogged = JSON.stringify([
      ...mocks.loggerLog.mock.calls,
      ...mocks.loggerWarn.mock.calls,
      ...mocks.loggerError.mock.calls,
    ]);

    expect(allLogged).not.toContain('9876543210');
    expect(allLogged).not.toContain('+919876543210');
    expect(allLogged).not.toContain(phoneInput);

    for (const [, rpcArgs] of mocks.rpc.mock.calls as Array<[string, Record<string, unknown>]>) {
      expect(allLogged).not.toContain(String(rpcArgs.p_code_hash));
    }
    for (const [, sentCode] of mocks.sendWhatsAppOtp.mock.calls as Array<[string, string]>) {
      expect(allLogged).not.toContain(sentCode);
    }
  });
});
