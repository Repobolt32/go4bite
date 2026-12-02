import { randomInt } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { jwtVerify } from 'jose';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const serviceKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const anonKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  '';

const isDBConfigured =
  supabaseUrl !== '' &&
  !supabaseUrl.includes('your-project') &&
  !supabaseUrl.includes('test.supabase.co') &&
  serviceKey !== '' &&
  serviceKey !== 'placeholder' &&
  serviceKey !== 'test-secret-key' &&
  anonKey !== '' &&
  !anonKey.includes('your-anon-key') &&
  anonKey !== 'test-publishable-key';

interface CookieEntry {
  value: string;
  options?: Record<string, unknown>;
}

const harness = vi.hoisted(() => ({
  currentIp: '198.51.100.1',
  cookieJar: new Map<string, CookieEntry>(),
  cookieSetLog: [] as Array<{ name: string; value: string; options?: Record<string, unknown> }>,
  sentOtps: [] as Array<{ phoneE164: string; code: string }>,
  sendWhatsAppOtp: vi.fn(),
}));

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers({ 'x-real-ip': harness.currentIp })),
  cookies: vi.fn(async () => ({
    get: (name: string) => {
      const entry = harness.cookieJar.get(name);
      return entry ? { name, value: entry.value } : undefined;
    },
    getAll: () =>
      Array.from(harness.cookieJar.entries()).map(([name, entry]) => ({
        name,
        value: entry.value,
      })),
    set: (name: string, value: string, options?: Record<string, unknown>) => {
      harness.cookieJar.set(name, { value, options });
      harness.cookieSetLog.push({ name, value, options });
    },
    delete: (name: string) => {
      harness.cookieJar.delete(name);
    },
  })),
}));

vi.mock('@/lib/whatsapp', async () => {
  const actual = await vi.importActual<typeof import('@/lib/whatsapp')>('@/lib/whatsapp');
  return {
    ...actual,
    sendWhatsAppOtp: harness.sendWhatsAppOtp,
  };
});

vi.mock('@/lib/supabaseAdmin', async () => {
  const actual = await vi.importActual<typeof import('@/lib/supabaseAdmin')>('@/lib/supabaseAdmin');
  const spiableAdmin = new Proxy(
    {
      from: ((...args: Parameters<typeof actual.supabaseAdmin.from>) =>
        actual.supabaseAdmin.from(...args)) as typeof actual.supabaseAdmin.from,
    } as typeof actual.supabaseAdmin,
    {
      get(target, prop, receiver) {
        if (prop === 'from') {
          return Reflect.get(target, prop, receiver);
        }
        return Reflect.get(actual.supabaseAdmin as object, prop);
      },
      set(target, prop, value, receiver) {
        if (prop === 'from') {
          return Reflect.set(target, prop, value, receiver);
        }
        return Reflect.set(actual.supabaseAdmin as object, prop, value);
      },
    }
  );
  return {
    ...actual,
    supabaseAdmin: spiableAdmin,
  };
});

import { requestRecoveryOtp, verifyRecoveryOtp } from '@/app/actions/recoveryActions';
import { getOrderById, getRecentOrdersForSession } from '@/app/actions/trackActions';
import { cancelOrder } from '@/app/actions/orderActions';
import { signCustomerSession, verifyCustomerSession } from '@/lib/auth';
import { customerSessionAllowsOrder } from '@/lib/customerSession';
import { getRoleSecret, JWT_ISSUER, ROLE_AUDIENCE } from '@/lib/jwtSecrets';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

const RUN_TAG = `REC_OTP_TEST_${Date.now()}_${randomInt(100, 999)}`;
const PHONE_RUN_PREFIX = `9199${randomInt(1000, 9999)}`;
const IP_PREFIX = '198.51.100.';
const TEST_OTP_SECRET = 'integration-test-recovery-otp-secret-32chars!';
const DENIAL_RE = /denied|not found|permission|unauthorized|forbidden|42501/i;

const ENV_KEYS = [
  'TRUST_PROXY',
  'RECOVERY_OTP_ENABLED',
  'RECOVERY_OTP_SECRET',
  'RECOVERY_PHONE_COUNTRY_CODE',
  'RECOVERY_OTP_TTL_SECONDS',
  'RECOVERY_OTP_MAX_ATTEMPTS',
  'RECOVERY_SESSION_TTL_SECONDS',
  'RECOVERY_LOOKBACK_ORDERS',
  'RECOVERY_LOOKBACK_DAYS',
] as const;

let phoneCounter = 0;
let ipCounter = randomInt(10, 200);

const createdPhones: string[] = [];
const createdIps: string[] = [];
const createdOrderIds: string[] = [];

function nextPhone(): string {
  phoneCounter += 1;
  const phone = `${PHONE_RUN_PREFIX}${String(phoneCounter).padStart(2, '0')}`;
  createdPhones.push(phone);
  return phone;
}

function nextIp(): string {
  ipCounter = ((ipCounter - 10 + 1) % 240) + 10;
  const ip = `${IP_PREFIX}${ipCounter}`;
  if (!createdIps.includes(ip)) {
    createdIps.push(ip);
  }
  harness.currentIp = ip;
  return ip;
}

function resetCookies(): void {
  harness.cookieJar.clear();
  harness.cookieSetLog.length = 0;
}

function formatErrorText(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const e = err as { message?: string; details?: string; hint?: string; code?: string };
  return [e.message, e.details, e.hint, e.code].filter(Boolean).join(' | ');
}

async function seedOrder(params: {
  phone: string;
  label: string;
  createdAt?: string;
}): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from('orders')
    .insert({
      customer_name: `${RUN_TAG}_${params.label}`,
      customer_phone: params.phone,
      delivery_address: '100 Recovery Integration Lane, Test City',
      payment_method: 'cod',
      payment_status: 'pending',
      order_status: 'created',
      total_amount: 240,
      delivery_fee: 30,
      discount_amount: 0,
      rider_earning: 0,
      distance_km: 1.5,
      lat: 0,
      lng: 0,
      friendly_id: `${RUN_TAG.slice(-8)}-${params.label}`,
      items: [{ name: 'Recovery Test Meal', quantity: 1, price: 210 }],
      ...(params.createdAt ? { created_at: params.createdAt } : {}),
    })
    .select('id')
    .single();

  if (error || !data) {
    throw new Error(`Failed to seed order (${params.label}): ${error?.message ?? 'unknown'}`);
  }
  createdOrderIds.push(data.id);
  return data.id;
}

describe.skipIf(!isDBConfigured)('WhatsApp Order Recovery OTP — Real DB Integration', () => {
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
  let anon: SupabaseClient;

  beforeAll(async () => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    process.env.TRUST_PROXY = '1';
    process.env.RECOVERY_OTP_ENABLED = 'true';
    process.env.RECOVERY_OTP_SECRET = TEST_OTP_SECRET;

    anon = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const canary = await anon.from('menu_items').select('id').limit(1);
    if (canary.error) {
      throw new Error(`Anon client canary failed: ${canary.error.message}`);
    }
  });

  beforeEach(() => {
    harness.sentOtps.length = 0;
    harness.sendWhatsAppOtp.mockImplementation(async (phoneE164: string, code: string) => {
      harness.sentOtps.push({ phoneE164, code });
      return { status: 'sent', messageId: `wamid.test.${harness.sentOtps.length}` };
    });
  });

  afterAll(async () => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] !== undefined) {
        process.env[key] = savedEnv[key];
      } else {
        delete process.env[key];
      }
    }

    if (createdOrderIds.length > 0) {
      const { error: delOutboxErr } = await supabaseAdmin
        .from('whatsapp_outbox')
        .delete()
        .in('order_id', createdOrderIds);
      expect(delOutboxErr).toBeNull();
      const { error: delOrdersErr } = await supabaseAdmin
        .from('orders')
        .delete()
        .in('id', createdOrderIds);
      expect(delOrdersErr).toBeNull();
    }
    const { error: delTaggedErr } = await supabaseAdmin
      .from('orders')
      .delete()
      .like('customer_name', `${RUN_TAG}%`);
    expect(delTaggedErr).toBeNull();

    if (createdPhones.length > 0) {
      const { error: delPhoneOtpsErr } = await supabaseAdmin
        .from('recovery_otps')
        .delete()
        .in('phone_local', createdPhones);
      expect(delPhoneOtpsErr).toBeNull();
    }
    if (createdIps.length > 0) {
      const { error: delIpOtpsErr } = await supabaseAdmin
        .from('recovery_otps')
        .delete()
        .in('request_ip', createdIps);
      expect(delIpOtpsErr).toBeNull();
    }

    const { data: leftoverOrders, error: orderCheckErr } = await supabaseAdmin
      .from('orders')
      .select('id')
      .like('customer_name', `${RUN_TAG}%`);
    expect(orderCheckErr).toBeNull();
    expect(leftoverOrders).toEqual([]);

    if (createdPhones.length > 0) {
      const { data: leftoverOtpsByPhone, error: otpPhoneErr } = await supabaseAdmin
        .from('recovery_otps')
        .select('id')
        .in('phone_local', createdPhones);
      expect(otpPhoneErr).toBeNull();
      expect(leftoverOtpsByPhone).toEqual([]);
    }

    if (createdIps.length > 0) {
      const { data: leftoverOtpsByIp, error: otpIpErr } = await supabaseAdmin
        .from('recovery_otps')
        .select('id')
        .in('request_ip', createdIps);
      expect(otpIpErr).toBeNull();
      expect(leftoverOtpsByIp).toEqual([]);
    }
  });

  it('VC-W12: denies anon table access and RPC calls on recovery_otps while service_role succeeds', async () => {
    const phone = nextPhone();
    const ip = nextIp();

    const anonSelect = await anon.from('recovery_otps').select('*').limit(1);
    expect(anonSelect.error !== null || (anonSelect.data?.length ?? 0) === 0).toBe(true);

    const fakeId = '00000000-0000-4000-8000-000000000112';
    const anonInsert = await anon.from('recovery_otps').insert({
      id: fakeId,
      phone_local: phone,
      phone_e164: `+91${phone}`,
      code_hash: 'a'.repeat(64),
      expires_at: new Date(Date.now() + 300_000).toISOString(),
      request_ip: ip,
    });
    expect(anonInsert.error).not.toBeNull();
    expect(DENIAL_RE.test(formatErrorText(anonInsert.error))).toBe(true);

    const rpcIssue = await anon.rpc('issue_recovery_otp', {
      p_id: fakeId,
      p_phone_local: phone,
      p_phone_e164: `+91${phone}`,
      p_code_hash: 'a'.repeat(64),
      p_request_ip: ip,
      p_ttl_seconds: 300,
      p_max_attempts: 3,
    });
    expect(rpcIssue.error).not.toBeNull();
    expect(DENIAL_RE.test(formatErrorText(rpcIssue.error))).toBe(true);

    const rpcGet = await anon.rpc('get_pending_recovery_otp', { p_phone_local: phone });
    expect(rpcGet.error).not.toBeNull();
    expect(DENIAL_RE.test(formatErrorText(rpcGet.error))).toBe(true);

    const rpcFail = await anon.rpc('record_recovery_otp_failure', { p_id: fakeId });
    expect(rpcFail.error).not.toBeNull();
    expect(DENIAL_RE.test(formatErrorText(rpcFail.error))).toBe(true);

    const rpcConsume = await anon.rpc('consume_recovery_otp', { p_id: fakeId });
    expect(rpcConsume.error).not.toBeNull();
    expect(DENIAL_RE.test(formatErrorText(rpcConsume.error))).toBe(true);

    // Service role succeeds
    const adminRes = await requestRecoveryOtp(phone);
    expect(adminRes).toEqual({ success: true });
    const { data: adminRows, error: adminReadErr } = await supabaseAdmin
      .from('recovery_otps')
      .select('id, phone_local, consumed_at')
      .eq('phone_local', phone);
    expect(adminReadErr).toBeNull();
    expect(adminRows).toHaveLength(1);
    expect(adminRows?.[0]?.consumed_at).toBeNull();
  }, 30_000);

  it('VC-W8: enforces per-phone (3/15m) and per-IP (10/1h) rate limits and invalidates prior pending OTPs', async () => {
    const phoneR1 = nextPhone();
    nextIp();

    for (let i = 0; i < 3; i += 1) {
      const res = await requestRecoveryOtp(phoneR1);
      expect(res).toEqual({ success: true });
    }
    expect(harness.sendWhatsAppOtp).toHaveBeenCalledTimes(3);

    const { data: r1Rows, error: r1Err } = await supabaseAdmin
      .from('recovery_otps')
      .select('id, consumed_at, created_at')
      .eq('phone_local', phoneR1)
      .order('created_at', { ascending: true });
    expect(r1Err).toBeNull();
    expect(r1Rows).toHaveLength(3);
    expect(r1Rows?.[0]?.consumed_at).not.toBeNull();
    expect(r1Rows?.[1]?.consumed_at).not.toBeNull();
    expect(r1Rows?.[2]?.consumed_at).toBeNull();

    const phoneBlocked = await requestRecoveryOtp(phoneR1);
    expect(phoneBlocked).toEqual({
      success: false,
      error: 'Too many attempts. Try again later.',
    });
    expect(harness.sendWhatsAppOtp).toHaveBeenCalledTimes(3);

    // Per-IP limit: 10 across distinct phones on a fresh IP, 11th blocked
    const sharedIp = nextIp();
    for (let i = 0; i < 10; i += 1) {
      const p = nextPhone();
      const res = await requestRecoveryOtp(p);
      expect(res).toEqual({ success: true });
    }
    expect(harness.sendWhatsAppOtp).toHaveBeenCalledTimes(13);

    const { data: ipRows, error: ipErr } = await supabaseAdmin
      .from('recovery_otps')
      .select('id')
      .eq('request_ip', sharedIp);
    expect(ipErr).toBeNull();
    expect(ipRows).toHaveLength(10);

    const eleventhPhone = nextPhone();
    const ipBlocked = await requestRecoveryOtp(eleventhPhone);
    expect(ipBlocked).toEqual({
      success: false,
      error: 'Too many attempts. Try again later.',
    });
    expect(harness.sendWhatsAppOtp).toHaveBeenCalledTimes(13);
  }, 30_000);

  it('VC-W3: increments attempts on wrong code, locks at 3 failures, and refuses correct code afterward', async () => {
    resetCookies();
    const phone = nextPhone();
    nextIp();
    await seedOrder({ phone, label: 'VCW3' });

    const reqRes = await requestRecoveryOtp(phone);
    expect(reqRes).toEqual({ success: true });
    expect(harness.sentOtps).toHaveLength(1);
    const realCode = harness.sentOtps[0].code;
    const wrongCode = realCode === '000000' ? '111111' : '000000';

    const fromSpy = vi.spyOn(supabaseAdmin, 'from');
    try {
      const fail1 = await verifyRecoveryOtp(phone, wrongCode);
      expect(fail1).toEqual({ success: false, error: 'Invalid or expired code.' });
      expect(harness.cookieSetLog).toHaveLength(0);
      expect(harness.cookieJar.has('customer_session')).toBe(false);

      const { data: rowAfter1 } = await supabaseAdmin
        .from('recovery_otps')
        .select('attempts, consumed_at')
        .eq('phone_local', phone)
        .single();
      expect(rowAfter1?.attempts).toBe(1);
      expect(rowAfter1?.consumed_at).toBeNull();

      const fail2 = await verifyRecoveryOtp(phone, wrongCode);
      expect(fail2).toEqual({ success: false, error: 'Invalid or expired code.' });

      const fail3 = await verifyRecoveryOtp(phone, wrongCode);
      expect(fail3).toEqual({ success: false, error: 'Invalid or expired code.' });
      expect(harness.cookieSetLog).toHaveLength(0);

      const { data: rowAfter3 } = await supabaseAdmin
        .from('recovery_otps')
        .select('attempts, consumed_at')
        .eq('phone_local', phone)
        .single();
      expect(rowAfter3?.attempts).toBe(3);
      expect(rowAfter3?.consumed_at).not.toBeNull();

      const afterLockout = await verifyRecoveryOtp(phone, realCode);
      expect(afterLockout).toEqual({ success: false, error: 'Invalid or expired code.' });
      expect(harness.cookieSetLog).toHaveLength(0);
      expect(harness.cookieJar.has('customer_session')).toBe(false);

      expect(fromSpy.mock.calls.map(([table]) => table)).not.toContain('orders');
    } finally {
      fromSpy.mockRestore();
    }
  }, 30_000);

  it('VC-W6: rejects OTP expired by DB clock without setting cookie or consuming row', async () => {
    resetCookies();
    const phone = nextPhone();
    nextIp();

    const reqRes = await requestRecoveryOtp(phone);
    expect(reqRes).toEqual({ success: true });
    const realCode = harness.sentOtps[0].code;

    const { data: dbNowRaw, error: dbNowErr } = await supabaseAdmin.rpc('db_now');
    expect(dbNowErr).toBeNull();
    const expiredIso = new Date(new Date(dbNowRaw as string).getTime() - 60_000).toISOString();

    const { error: updErr } = await supabaseAdmin
      .from('recovery_otps')
      .update({ expires_at: expiredIso })
      .eq('phone_local', phone);
    expect(updErr).toBeNull();

    const verifyRes = await verifyRecoveryOtp(phone, realCode);
    expect(verifyRes).toEqual({ success: false, error: 'Invalid or expired code.' });
    expect(harness.cookieSetLog).toHaveLength(0);
    expect(harness.cookieJar.has('customer_session')).toBe(false);

    const { data: rowAfter } = await supabaseAdmin
      .from('recovery_otps')
      .select('consumed_at')
      .eq('phone_local', phone)
      .single();
    expect(rowAfter?.consumed_at).toBeNull();
  }, 30_000);

  it('VC-W4, VC-W5, VC-S4, VC-W13: recovers phone orders, mints verified session, refuses replay, isolates orders, and scopes cancel', async () => {
    resetCookies();
    const phoneA = nextPhone();
    const phoneB = nextPhone();
    nextIp();

    const oldIso = new Date(Date.now() - 31 * 86_400_000).toISOString();
    const orderA1 = await seedOrder({ phone: phoneA, label: 'A1' });
    const orderA2 = await seedOrder({ phone: phoneA, label: 'A2' });
    const orderAOld = await seedOrder({ phone: phoneA, label: 'AOLD', createdAt: oldIso });
    const orderB = await seedOrder({ phone: phoneB, label: 'B1' });

    const reqRes = await requestRecoveryOtp(phoneA);
    expect(reqRes).toEqual({ success: true });
    expect(harness.sentOtps[0]?.phoneE164).toBe(`+91${phoneA}`);
    expect(harness.sentOtps[0]?.code).toMatch(/^\d{6}$/);
    const realCode = harness.sentOtps[0].code;

    // VC-W4: happy recovery
    const verifyRes = await verifyRecoveryOtp(phoneA, realCode);
    expect(verifyRes.success).toBe(true);
    const recoveredIds = (verifyRes.data ?? []).map((o) => o.id);
    expect(recoveredIds).toContain(orderA1);
    expect(recoveredIds).toContain(orderA2);
    expect(recoveredIds).not.toContain(orderAOld);
    expect(recoveredIds).not.toContain(orderB);
    expect(recoveredIds).toHaveLength(2);

    const { data: otpRow } = await supabaseAdmin
      .from('recovery_otps')
      .select('consumed_at')
      .eq('phone_local', phoneA)
      .single();
    expect(otpRow?.consumed_at).not.toBeNull();
    const firstConsumedAt = otpRow?.consumed_at;

    expect(harness.cookieSetLog).toHaveLength(1);
    const cookieEntry = harness.cookieJar.get('customer_session');
    expect(cookieEntry).toBeDefined();
    expect(cookieEntry?.options).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      maxAge: 1800,
      path: '/',
    });

    const { payload } = await jwtVerify(cookieEntry!.value, getRoleSecret('customer'), {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: ROLE_AUDIENCE.customer,
    });
    expect(payload.phone).toBe(phoneA);
    expect(payload.phone_verified).toBe(true);
    expect(Number(payload.exp) - Number(payload.iat)).toBe(1800);
    expect(payload.orderIds).toEqual(expect.arrayContaining([orderA1, orderA2]));
    expect(payload.orderIds).toHaveLength(2);

    const sessionCheck = await verifyCustomerSession();
    expect(sessionCheck.success).toBe(true);
    expect(sessionCheck.session?.phoneVerified).toBe(true);
    expect(sessionCheck.session?.phone).toBe(phoneA);
    expect(sessionCheck.session?.orderIds).toEqual(expect.arrayContaining([orderA1, orderA2]));
    expect(sessionCheck.session?.orderIds).not.toContain(orderB);

    // VC-W5: replay refusal
    const replayRes = await verifyRecoveryOtp(phoneA, realCode);
    expect(replayRes).toEqual({ success: false, error: 'Invalid or expired code.' });
    expect(harness.cookieSetLog).toHaveLength(1);
    expect(harness.cookieJar.get('customer_session')?.value).toBe(cookieEntry?.value);

    const { data: otpRowAfterReplay } = await supabaseAdmin
      .from('recovery_otps')
      .select('consumed_at')
      .eq('phone_local', phoneA)
      .single();
    expect(otpRowAfterReplay?.consumed_at).toBe(firstConsumedAt);

    // VC-S4: cross-order isolation
    const lookupA = await getOrderById(orderA1);
    expect(lookupA.success).toBe(true);
    if (lookupA.success) {
      expect(lookupA.order.id).toBe(orderA1);
    }

    const lookupB = await getOrderById(orderB);
    expect(lookupB).toEqual({ success: false, reason: 'not_found' });

    // VC-W13: scoped cancel & customerSessionAllowsOrder
    expect(customerSessionAllowsOrder(sessionCheck.session!, orderA1, phoneA)).toBe(true);
    expect(customerSessionAllowsOrder(sessionCheck.session!, orderB, phoneB)).toBe(false);

    const cancelA = await cancelOrder(orderA1, 'Test recovery cancel');
    expect(cancelA.success).toBe(true);
    const { data: cancelledOrderA } = await supabaseAdmin
      .from('orders')
      .select('order_status, cancelled_by, cancel_reason')
      .eq('id', orderA1)
      .single();
    expect(cancelledOrderA?.order_status).toBe('cancelled');
    expect(cancelledOrderA?.cancelled_by).toBe('customer');
    expect(cancelledOrderA?.cancel_reason).toBe('Test recovery cancel');

    const cancelB = await cancelOrder(orderB, 'Cross-phone attempt');
    expect(cancelB.success).toBe(false);
    const { data: untouchedOrderB } = await supabaseAdmin
      .from('orders')
      .select('order_status, cancelled_by, cancel_reason')
      .eq('id', orderB)
      .single();
    expect(untouchedOrderB?.order_status).toBe('created');
    expect(untouchedOrderB?.cancelled_by).toBeNull();
    expect(untouchedOrderB?.cancel_reason).toBeNull();
  }, 30_000);

  it('VC-W7: handles parallel double-consume race so exactly one verify succeeds and sets one cookie', async () => {
    resetCookies();
    const phoneC = nextPhone();
    nextIp();
    await seedOrder({ phone: phoneC, label: 'C1' });

    const reqRes = await requestRecoveryOtp(phoneC);
    expect(reqRes).toEqual({ success: true });
    const realCode = harness.sentOtps[0].code;

    const results = await Promise.all([
      verifyRecoveryOtp(phoneC, realCode),
      verifyRecoveryOtp(phoneC, realCode),
    ]);

    const successes = results.filter((r) => r.success);
    const failures = results.filter((r) => !r.success);

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toEqual({ success: false, error: 'Invalid or expired code.' });
    expect(harness.cookieSetLog).toHaveLength(1);

    const { data: rows, error } = await supabaseAdmin
      .from('recovery_otps')
      .select('consumed_at')
      .eq('phone_local', phoneC);
    expect(error).toBeNull();
    expect(rows).toHaveLength(1);
    expect(rows?.[0]?.consumed_at).not.toBeNull();
  }, 30_000);

  it('VC-S2: returns empty recent orders when session references deleted order IDs', async () => {
    resetCookies();
    const phoneD = nextPhone();
    const deletedOrderId = await seedOrder({ phone: phoneD, label: 'D1' });

    const token = await signCustomerSession(phoneD, [deletedOrderId], true, 1800);
    harness.cookieJar.set('customer_session', { value: token });

    const beforeDelete = await getRecentOrdersForSession();
    expect(beforeDelete.map((o) => o.id)).toEqual([deletedOrderId]);

    const { error: delErr } = await supabaseAdmin
      .from('orders')
      .delete()
      .eq('id', deletedOrderId);
    expect(delErr).toBeNull();

    const afterDelete = await getRecentOrdersForSession();
    expect(afterDelete).toEqual([]);
  }, 30_000);
});
