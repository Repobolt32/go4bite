import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as OTPAuth from 'otpauth';

// ── Hoisted Mocks ──────────────────────────────────────────────────────────
const mockCookiesStore = vi.hoisted(() => ({
  set: vi.fn(),
  get: vi.fn(),
  delete: vi.fn(),
}));

const mockHeadersGet = vi.hoisted(() => vi.fn((name: string) => {
  if (name === 'x-real-ip') return '198.51.100.55';
  return null;
}));

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => mockCookiesStore),
  headers: vi.fn(async () => ({ get: mockHeadersGet })),
}));

const authMocks = vi.hoisted(() => ({
  signAdminSession: vi.fn().mockResolvedValue('admin_token_jwt_2026'),
  verifyAdminSession: vi.fn().mockResolvedValue({ success: true, session: { role: 'admin' } }),
}));

vi.mock('@/lib/auth', () => ({
  signAdminSession: authMocks.signAdminSession,
  verifyAdminSession: authMocks.verifyAdminSession,
}));

vi.mock('@/lib/license', () => ({
  checkLicense: vi.fn().mockResolvedValue({ state: 'valid' }),
}));

vi.mock('@/lib/rateLimit', () => ({
  rateLimit: vi.fn().mockReturnValue({ allowed: true }),
}));

const throttleMocks = vi.hoisted(() => ({
  consumeAuthAttempt: vi.fn(),
  clearAuthAttempts: vi.fn(),
}));

vi.mock('@/lib/authThrottle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/authThrottle')>();
  return {
    ...actual,
    consumeAuthAttempt: throttleMocks.consumeAuthAttempt,
    clearAuthAttempts: throttleMocks.clearAuthAttempts,
  };
});

// Supabase mock chaining
type MockFilter = {
  column: string;
  op: string;
  val: unknown;
};

let tableData: {
  owner_totp?: Record<string, unknown> | null;
  owner_recovery_codes: Array<{ id: string; code_hash: string; used_at: string | null }>;
  owner_credentials?: Record<string, unknown> | null;
};

const rpcMocks = vi.hoisted(() => ({
  consume_totp_step: vi.fn(),
  bump_admin_session_version: vi.fn(),
}));

function createQueryBuilder(tableName: string) {
  const filters: MockFilter[] = [];
  let updatePayload: Record<string, unknown> | null = null;
  let isDelete = false;

  const builder: Record<string, unknown> = {
    select: vi.fn((_fields: string) => {
      return builder;
    }),
    insert: vi.fn((rows: Array<Record<string, unknown>> | Record<string, unknown>) => {
      const arr = Array.isArray(rows) ? rows : [rows];
      if (tableName === 'owner_recovery_codes') {
        for (const r of arr) {
          tableData.owner_recovery_codes.push({
            id: `rec-${Math.random().toString(36).slice(2)}`,
            code_hash: r.code_hash as string,
            used_at: (r.used_at as string | null) ?? null,
          });
        }
      }
      return Promise.resolve({ data: rows, error: null });
    }),
    update: vi.fn((payload: Record<string, unknown>) => {
      updatePayload = payload;
      return builder;
    }),
    upsert: vi.fn((payload: Record<string, unknown>) => {
      if (tableName === 'owner_totp') {
        tableData.owner_totp = { ...(tableData.owner_totp || {}), ...payload };
      }
      return Promise.resolve({ data: payload, error: null });
    }),
    delete: vi.fn(() => {
      isDelete = true;
      return builder;
    }),
    eq: vi.fn((column: string, val: unknown) => {
      filters.push({ column, op: 'eq', val });
      return builder;
    }),
    is: vi.fn((column: string, val: unknown) => {
      filters.push({ column, op: 'is', val });
      return builder;
    }),
    neq: vi.fn((column: string, val: unknown) => {
      filters.push({ column, op: 'neq', val });
      return builder;
    }),
    single: vi.fn(async () => {
      return execute();
    }),
    maybeSingle: vi.fn(async () => {
      return execute();
    }),
    then: (resolve: (val: unknown) => void) => {
      return execute().then(resolve);
    },
  };

  async function execute() {
    if (tableName === 'owner_totp') {
      if (isDelete) {
        tableData.owner_totp = null;
        return { data: null, error: null };
      }
      if (updatePayload) {
        tableData.owner_totp = { ...(tableData.owner_totp || {}), ...updatePayload };
        return { data: tableData.owner_totp, error: null };
      }
      return { data: tableData.owner_totp ?? null, error: null };
    }

    if (tableName === 'owner_recovery_codes') {
      if (isDelete) {
        tableData.owner_recovery_codes = [];
        return { data: null, error: null };
      }
      if (updatePayload) {
        // Find matching row
        const hashFilter = filters.find((f) => f.column === 'code_hash');
        const usedAtFilter = filters.find((f) => f.column === 'used_at');
        const row = tableData.owner_recovery_codes.find((r) => {
          if (hashFilter && r.code_hash !== hashFilter.val) return false;
          if (usedAtFilter && usedAtFilter.val === null && r.used_at !== null) return false;
          return true;
        });
        if (row) {
          Object.assign(row, updatePayload);
          return { data: { id: row.id }, error: null };
        }
        return { data: null, error: null };
      }
      return { data: tableData.owner_recovery_codes, error: null };
    }

    if (tableName === 'owner_credentials') {
      return { data: tableData.owner_credentials ?? null, error: null };
    }

    return { data: null, error: null };
  }

  return builder;
}

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: vi.fn((tableName: string) => createQueryBuilder(tableName)),
    rpc: vi.fn((name: string, params: Record<string, unknown>) => {
      if (name === 'consume_totp_step') {
        return rpcMocks.consume_totp_step(params);
      }
      if (name === 'bump_admin_session_version') {
        return rpcMocks.bump_admin_session_version(params);
      }
      return Promise.resolve({ data: 1, error: null });
    }),
  },
}));

vi.mock('bcryptjs', () => ({
  default: {
    hash: vi.fn().mockResolvedValue('$2a$10$mockedbcryptpasswordhash12345'),
    compare: vi.fn().mockResolvedValue(true),
  },
}));

import bcrypt from 'bcryptjs';
import { login } from '@/app/actions/authActions';
import {
  getTotpStatus,
  startTotpEnrollment,
  confirmTotpEnrollment,
  disableTotp,
  regenerateRecoveryCodes,
  verifyAdminSecondFactor,
} from '@/app/actions/totpActions';
import {
  generateTotpSecret,
  sealTotpSecret,
  hashRecoveryCode,
} from '@/lib/totp';
import { signTotpChallenge } from '@/lib/totpChallenge';
import {
  ADMIN_TOTP_IP_POLICY,
  ADMIN_TOTP_ENROLL_IP_POLICY,
} from '@/lib/authThrottle';

describe('totpActions (VC-3.3)', () => {
  const TEST_PASSWORD = 'CorrectHorseBatteryStaple123!';
  const TOTP_SECRET = 'totp-encryption-secret-32chars!';
  const JWT_SECRET = 'super-secret-jwt-key-for-testing-1234';

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.TRUST_PROXY = '1';
    process.env.ADMIN_PASSWORD = TEST_PASSWORD;
    process.env.TOTP_ENCRYPTION_SECRET = TOTP_SECRET;
    process.env.JWT_SECRET = JWT_SECRET;
    process.env.NEXT_PUBLIC_RESTO_NAME = 'Go4Bite';

    tableData = {
      owner_totp: null,
      owner_recovery_codes: [],
      owner_credentials: null,
    };

    authMocks.signAdminSession.mockResolvedValue('admin_token_jwt_2026');
    authMocks.verifyAdminSession.mockResolvedValue({ success: true, session: { role: 'admin' } });

    throttleMocks.consumeAuthAttempt.mockResolvedValue({
      allowed: true,
      remaining: 4,
      retryAfterSeconds: 0,
    });
    throttleMocks.clearAuthAttempts.mockResolvedValue(undefined);

    rpcMocks.consume_totp_step.mockResolvedValue({ data: true, error: null });
    rpcMocks.bump_admin_session_version.mockResolvedValue({ data: 2, error: null });
    vi.mocked(bcrypt.compare).mockResolvedValue(true as never);
  });

  // ══════════════════════════════════════════════════════════════════════════
  // 1. Login flow branching: 2FA off vs 2FA on
  // ══════════════════════════════════════════════════════════════════════════
  describe('login 2FA branching', () => {
    it('when 2FA is OFF (no owner_totp or unconfirmed), returns single-step success and sets admin cookie', async () => {
      tableData.owner_totp = null;

      const res = await login(TEST_PASSWORD);

      expect(res.success).toBe(true);
      expect(res.data).toBeUndefined();
      expect(authMocks.signAdminSession).toHaveBeenCalledOnce();
      expect(mockCookiesStore.set).toHaveBeenCalledWith(
        '__Host-admin_session',
        'admin_token_jwt_2026',
        expect.objectContaining({ httpOnly: true, secure: true, sameSite: 'strict' })
      );
    });

    it('when 2FA is ON (confirmed_at is set), returns requiresTotp: true with challengeToken and sets NO cookie', async () => {
      tableData.owner_totp = {
        id: 1,
        secret_encrypted: 'sealed-secret',
        confirmed_at: new Date().toISOString(),
        last_used_step: 100,
      };

      const res = await login(TEST_PASSWORD);

      expect(res.success).toBe(true);
      expect(res.data?.requiresTotp).toBe(true);
      expect(typeof res.data?.challengeToken).toBe('string');
      // Must NOT sign session or set cookie yet
      expect(authMocks.signAdminSession).not.toHaveBeenCalled();
      expect(mockCookiesStore.set).not.toHaveBeenCalled();
    });
  });

  // ══════════════════════════════════════════════════════════════════════════
  // 2. verifyAdminSecondFactor
  // ══════════════════════════════════════════════════════════════════════════
  describe('verifyAdminSecondFactor', () => {
    it('succeeds with valid TOTP code: verifies challenge, calls consume_totp_step, clears throttle, sets cookie', async () => {
      const rawSecret = generateTotpSecret();
      const sealed = sealTotpSecret(rawSecret);
      tableData.owner_totp = {
        id: 1,
        secret_encrypted: sealed,
        confirmed_at: new Date().toISOString(),
        last_used_step: -1,
      };

      const challengeToken = await signTotpChallenge();
      const totp = new OTPAuth.TOTP({
        issuer: 'Go4Bite',
        label: 'owner',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(rawSecret),
      });
      const validCode = totp.generate();

      const res = await verifyAdminSecondFactor(challengeToken, validCode);

      expect(res.success).toBe(true);
      expect(rpcMocks.consume_totp_step).toHaveBeenCalledOnce();
      expect(throttleMocks.clearAuthAttempts).toHaveBeenCalledWith('admin:totp:ip:198.51.100.55');
      expect(authMocks.signAdminSession).toHaveBeenCalledOnce();
      expect(mockCookiesStore.set).toHaveBeenCalledWith(
        '__Host-admin_session',
        'admin_token_jwt_2026',
        expect.any(Object)
      );
    });

    it('rejects replayed TOTP step when consume_totp_step returns false', async () => {
      const rawSecret = generateTotpSecret();
      const sealed = sealTotpSecret(rawSecret);
      tableData.owner_totp = {
        id: 1,
        secret_encrypted: sealed,
        confirmed_at: new Date().toISOString(),
        last_used_step: 100,
      };

      // RPC returns false (replay rejected in DB)
      rpcMocks.consume_totp_step.mockResolvedValue({ data: false, error: null });

      const challengeToken = await signTotpChallenge();
      const totp = new OTPAuth.TOTP({
        issuer: 'Go4Bite',
        label: 'owner',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(rawSecret),
      });
      const code = totp.generate();

      const res = await verifyAdminSecondFactor(challengeToken, code);

      expect(res.success).toBe(false);
      expect(res.error).toBe('Invalid authentication code');
      expect(authMocks.signAdminSession).not.toHaveBeenCalled();
      expect(mockCookiesStore.set).not.toHaveBeenCalled();
    });

    it('succeeds with valid recovery code once, and fails on second attempt (single-use)', async () => {
      const recoveryCode = 'ABCD-EF01-2345-6789';
      const codeHash = hashRecoveryCode(recoveryCode);

      tableData.owner_totp = {
        id: 1,
        secret_encrypted: 'sealed-secret',
        confirmed_at: new Date().toISOString(),
        last_used_step: 100,
      };
      tableData.owner_recovery_codes = [
        { id: 'code-1', code_hash: codeHash, used_at: null },
      ];

      const challengeToken1 = await signTotpChallenge();
      const firstRes = await verifyAdminSecondFactor(challengeToken1, recoveryCode);

      expect(firstRes.success).toBe(true);
      expect(authMocks.signAdminSession).toHaveBeenCalledTimes(1);
      expect(tableData.owner_recovery_codes[0].used_at).not.toBeNull();

      // Second attempt with same recovery code fails
      const challengeToken2 = await signTotpChallenge();
      const secondRes = await verifyAdminSecondFactor(challengeToken2, recoveryCode);

      expect(secondRes.success).toBe(false);
      expect(secondRes.error).toBe('Invalid authentication code');
    });

    it('rejects invalid challenge token', async () => {
      const res = await verifyAdminSecondFactor('invalid.jwt.token', '123456');

      expect(res.success).toBe(false);
      expect(res.error).toBe('Invalid or expired challenge token');
      expect(authMocks.signAdminSession).not.toHaveBeenCalled();
    });

    it('enforces throttling on second factor attempts (IP and global)', async () => {
      const challengeToken = await signTotpChallenge();

      throttleMocks.consumeAuthAttempt.mockImplementation(async (key: string) => {
        if (key.startsWith('admin:totp:ip:')) {
          return { allowed: false, remaining: 0, retryAfterSeconds: 900 };
        }
        return { allowed: true, remaining: 50, retryAfterSeconds: 0 };
      });

      const res = await verifyAdminSecondFactor(challengeToken, '123456');

      expect(res.success).toBe(false);
      expect(res.error).toBe('Too many attempts. Please try again later.');
      expect(throttleMocks.consumeAuthAttempt).toHaveBeenCalledWith(
        'admin:totp:ip:198.51.100.55',
        ADMIN_TOTP_IP_POLICY
      );
    });
  });

  // ══════════════════════════════════════════════════════════════════════════
  // 3. getTotpStatus
  // ══════════════════════════════════════════════════════════════════════════
  describe('getTotpStatus', () => {
    it('requires admin session', async () => {
      authMocks.verifyAdminSession.mockResolvedValue({ success: false, error: 'Unauthorized' });

      const res = await getTotpStatus();
      expect(res.success).toBe(false);
      expect(res.error).toBe('Unauthorized');
    });

    it('returns enabled: false when owner_totp is empty or unconfirmed', async () => {
      tableData.owner_totp = null;

      const res = await getTotpStatus();
      expect(res.success).toBe(true);
      expect(res.data).toEqual({ enabled: false, confirmedAt: null });
    });

    it('returns enabled: true and confirmedAt when confirmed', async () => {
      const confirmedAt = new Date().toISOString();
      tableData.owner_totp = { id: 1, confirmed_at: confirmedAt };

      const res = await getTotpStatus();
      expect(res.success).toBe(true);
      expect(res.data).toEqual({ enabled: true, confirmedAt });
    });
  });

  // ══════════════════════════════════════════════════════════════════════════
  // 4. startTotpEnrollment
  // ══════════════════════════════════════════════════════════════════════════
  describe('startTotpEnrollment', () => {
    it('requires correct owner password', async () => {
      vi.mocked(bcrypt.compare).mockResolvedValue(false as never);

      const res = await startTotpEnrollment('WrongPassword!');
      expect(res.success).toBe(false);
      expect(res.error).toBe('Invalid password');
    });

    it('enforces enrollment IP throttle', async () => {
      throttleMocks.consumeAuthAttempt.mockResolvedValue({
        allowed: false,
        remaining: 0,
        retryAfterSeconds: 900,
      });

      const res = await startTotpEnrollment(TEST_PASSWORD);
      expect(res.success).toBe(false);
      expect(res.error).toBe('Too many attempts. Please try again later.');
      expect(throttleMocks.consumeAuthAttempt).toHaveBeenCalledWith(
        'admin:totp:enroll:ip:198.51.100.55',
        ADMIN_TOTP_ENROLL_IP_POLICY
      );
    });

    it('generates secret, stores sealed secret in owner_totp, returns secret and uri', async () => {
      const res = await startTotpEnrollment(TEST_PASSWORD);

      expect(res.success).toBe(true);
      expect(res.data?.secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(res.data?.uri).toContain('otpauth://totp/');
      expect(tableData.owner_totp).toBeDefined();
      expect(tableData.owner_totp?.confirmed_at).toBeNull();
      expect(tableData.owner_totp?.last_used_step).toBe(-1);
    });
  });

  // ══════════════════════════════════════════════════════════════════════════
  // 5. confirmTotpEnrollment
  // ══════════════════════════════════════════════════════════════════════════
  describe('confirmTotpEnrollment', () => {
    it('validates code, confirms enrollment, generates 8 recovery codes, bumps epoch, and sets new session cookie', async () => {
      const rawSecret = generateTotpSecret();
      const sealed = sealTotpSecret(rawSecret);
      tableData.owner_totp = {
        id: 1,
        secret_encrypted: sealed,
        confirmed_at: null,
        last_used_step: -1,
      };

      const totp = new OTPAuth.TOTP({
        issuer: 'Go4Bite',
        label: 'owner',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(rawSecret),
      });
      const code = totp.generate();

      const res = await confirmTotpEnrollment(TEST_PASSWORD, code);

      expect(res.success).toBe(true);
      expect(res.data?.recoveryCodes).toHaveLength(8);
      expect(tableData.owner_totp?.confirmed_at).not.toBeNull();
      expect(tableData.owner_recovery_codes).toHaveLength(8);
      expect(rpcMocks.bump_admin_session_version).toHaveBeenCalledOnce();
      expect(authMocks.signAdminSession).toHaveBeenCalledOnce();
      expect(mockCookiesStore.set).toHaveBeenCalledWith(
        '__Host-admin_session',
        'admin_token_jwt_2026',
        expect.any(Object)
      );
    });

    it('rejects invalid TOTP verification code during confirmation', async () => {
      const rawSecret = generateTotpSecret();
      const sealed = sealTotpSecret(rawSecret);
      tableData.owner_totp = {
        id: 1,
        secret_encrypted: sealed,
        confirmed_at: null,
        last_used_step: -1,
      };

      const res = await confirmTotpEnrollment(TEST_PASSWORD, '000000');

      expect(res.success).toBe(false);
      expect(res.error).toBe('Invalid verification code');
      expect(tableData.owner_totp?.confirmed_at).toBeNull();
    });
  });

  // ══════════════════════════════════════════════════════════════════════════
  // 6. disableTotp & regenerateRecoveryCodes
  // ══════════════════════════════════════════════════════════════════════════
  describe('disableTotp and regenerateRecoveryCodes', () => {
    it('disableTotp deletes owner_totp and recovery codes, bumps epoch, and refreshes session', async () => {
      const rawSecret = generateTotpSecret();
      const sealed = sealTotpSecret(rawSecret);
      tableData.owner_totp = {
        id: 1,
        secret_encrypted: sealed,
        confirmed_at: new Date().toISOString(),
        last_used_step: 50,
      };
      tableData.owner_recovery_codes = [
        { id: 'rec-1', code_hash: 'hash1', used_at: null },
      ];

      const totp = new OTPAuth.TOTP({
        issuer: 'Go4Bite',
        label: 'owner',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(rawSecret),
      });
      const code = totp.generate();

      const res = await disableTotp(TEST_PASSWORD, code);

      expect(res.success).toBe(true);
      expect(tableData.owner_totp).toBeNull();
      expect(tableData.owner_recovery_codes).toHaveLength(0);
      expect(rpcMocks.bump_admin_session_version).toHaveBeenCalledOnce();
      expect(authMocks.signAdminSession).toHaveBeenCalledOnce();
      expect(mockCookiesStore.set).toHaveBeenCalled();
    });

    it('regenerateRecoveryCodes validates TOTP, consumes step, and replaces recovery codes', async () => {
      const rawSecret = generateTotpSecret();
      const sealed = sealTotpSecret(rawSecret);
      tableData.owner_totp = {
        id: 1,
        secret_encrypted: sealed,
        confirmed_at: new Date().toISOString(),
        last_used_step: 50,
      };
      tableData.owner_recovery_codes = [
        { id: 'old-1', code_hash: 'old-hash', used_at: null },
      ];

      const totp = new OTPAuth.TOTP({
        issuer: 'Go4Bite',
        label: 'owner',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(rawSecret),
      });
      const code = totp.generate();

      const res = await regenerateRecoveryCodes(TEST_PASSWORD, code);

      expect(res.success).toBe(true);
      expect(res.data?.recoveryCodes).toHaveLength(8);
      expect(rpcMocks.consume_totp_step).toHaveBeenCalledOnce();
      expect(tableData.owner_recovery_codes).toHaveLength(8);
      expect(tableData.owner_recovery_codes.every((r) => r.code_hash !== 'old-hash')).toBe(true);
    });
  });
});
