import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockJwtVerify = vi.hoisted(() => vi.fn());
const mockSign = vi.hoisted(() => vi.fn().mockResolvedValue('mock-jwt-token'));
const mockSetIssuedAt = vi.hoisted(() => vi.fn());
const mockSetExpirationTime = vi.hoisted(() => vi.fn());

vi.mock('jose', () => ({
    jwtVerify: (...args: unknown[]) => mockJwtVerify(...args),
    SignJWT: class SignJWT {
        constructor(public payload: Record<string, unknown>) { }
        setProtectedHeader() { return this; }
        setIssuedAt(iat?: number) {
            mockSetIssuedAt(iat);
            return this;
        }
        setExpirationTime(exp: number | string) {
            mockSetExpirationTime(exp);
            return this;
        }
        setIssuer() { return this; }
        setAudience() { return this; }
        sign = mockSign;
    },
}));

vi.mock('next/headers', () => ({
    cookies: vi.fn(),
}));

import { cookies } from 'next/headers';
import { signCustomerSession, verifyCustomerSession } from '@/lib/auth';

describe('Task 3 â€” Customer Session Order ID Binding', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('should sign customer session containing phone and orderIds', async () => {
        const phone = '9876543210';
        const orderIds = ['order-1', 'order-2'];
        const token = await signCustomerSession(phone, orderIds);

        expect(token).toBe('mock-jwt-token');
        expect(mockSign).toHaveBeenCalledOnce();
    });

    it('should verify customer session and extract orderIds array', async () => {
        mockJwtVerify.mockResolvedValue({
            payload: { phone: '9876543210', orderIds: ['order-1', 'order-2'], role: 'customer' },
        });

        vi.mocked(cookies).mockResolvedValue({
            get: vi.fn().mockReturnValue({ value: 'valid-token' }),
        } as unknown as Awaited<ReturnType<typeof cookies>>);

        const result = await verifyCustomerSession();
        expect(result.success).toBe(true);
        expect(result.session?.phone).toBe('9876543210');
        expect(result.session?.orderIds).toEqual(['order-1', 'order-2']);
    });

    it('should return empty orderIds array when payload.orderIds is not an array', async () => {
        mockJwtVerify.mockResolvedValue({
            payload: { phone: '9876543210', orderIds: null, role: 'customer' },
        });

        vi.mocked(cookies).mockResolvedValue({
            get: vi.fn().mockReturnValue({ value: 'valid-token' }),
        } as unknown as Awaited<ReturnType<typeof cookies>>);

        const result = await verifyCustomerSession();
        expect(result.success).toBe(true);
        expect(result.session?.orderIds).toEqual([]);
    });

    it('passes explicit iat and 7-day exp by default to SignJWT', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
        try {
            await signCustomerSession('9876543210', ['order-1']);
            const expectedNow = Math.floor(Date.now() / 1000);
            expect(mockSetIssuedAt).toHaveBeenCalledWith(expectedNow);
            expect(mockSetExpirationTime).toHaveBeenCalledWith(expectedNow + 604800);
        } finally {
            vi.useRealTimers();
        }
    });

    it('passes explicit iat and 1800s exp when ttlSeconds=1800', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
        try {
            await signCustomerSession('9876543210', ['order-1'], true, 1800);
            const expectedNow = Math.floor(Date.now() / 1000);
            expect(mockSetIssuedAt).toHaveBeenCalledWith(expectedNow);
            expect(mockSetExpirationTime).toHaveBeenCalledWith(expectedNow + 1800);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('Task 5 — Customer Session TTL and iat (real jose)', () => {
    const originalEnv = { ...process.env };
    let cookieValue: string | undefined;

    beforeEach(() => {
        vi.clearAllMocks();
        process.env = { ...originalEnv };
        process.env.JWT_SECRET = 'task5-test-secret-at-least-32-chars-long';
        delete process.env.JWT_CUSTOMER_SECRET;
        cookieValue = undefined;
        vi.resetModules();
        vi.doUnmock('jose');
        vi.doMock('next/headers', () => ({
            cookies: vi.fn().mockResolvedValue({
                get: (name: string) => (name === 'customer_session' && cookieValue ? { value: cookieValue } : undefined),
            }),
        }));
    });

    afterEach(() => {
        vi.useRealTimers();
        process.env = { ...originalEnv };
        vi.resetModules();
    });

    it('default signCustomerSession(phone, orderIds) sets exp - iat === 604800', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));

        const { decodeJwt } = await import('jose');
        const { signCustomerSession: realSign } = await import('@/lib/auth');

        const token = await realSign('9876543210', ['order-1']);
        const claims = decodeJwt(token);

        expect(typeof claims.iat).toBe('number');
        expect(typeof claims.exp).toBe('number');
        expect((claims.exp as number) - (claims.iat as number)).toBe(604800);
        expect(claims.phone_verified).toBe(false);
    });

    it('recovery signCustomerSession(phone, orderIds, true, 1800) sets exp - iat === 1800 and phone_verified: true', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));

        const { decodeJwt } = await import('jose');
        const { signCustomerSession: realSign, verifyCustomerSession: realVerify } = await import('@/lib/auth');

        const token = await realSign('9876543210', ['order-1'], true, 1800);
        const claims = decodeJwt(token);

        expect(typeof claims.iat).toBe('number');
        expect(typeof claims.exp).toBe('number');
        expect((claims.exp as number) - (claims.iat as number)).toBe(1800);
        expect(claims.phone_verified).toBe(true);

        cookieValue = token;
        const verified = await realVerify();
        expect(verified).toEqual({
            success: true,
            session: {
                phone: '9876543210',
                orderIds: ['order-1'],
                phoneVerified: true,
            },
        });
    });

    it('verifyCustomerSession still accepts tokens without iat', async () => {
        const { SignJWT: RealSignJWT } = await import('jose');
        const { JWT_ISSUER, ROLE_AUDIENCE, getRoleSecret } = await import('@/lib/jwtSecrets');
        const { verifyCustomerSession: realVerify } = await import('@/lib/auth');

        const tokenWithoutIat = await new RealSignJWT({
            phone: '9876543210',
            orderIds: ['order-1'],
            role: 'customer',
            phone_verified: true,
        })
            .setProtectedHeader({ alg: 'HS256' })
            .setIssuer(JWT_ISSUER)
            .setAudience(ROLE_AUDIENCE.customer)
            .setExpirationTime('7d')
            .sign(getRoleSecret('customer'));

        cookieValue = tokenWithoutIat;
        const verified = await realVerify();
        expect(verified).toEqual({
            success: true,
            session: {
                phone: '9876543210',
                orderIds: ['order-1'],
                phoneVerified: true,
            },
        });
    });
});

