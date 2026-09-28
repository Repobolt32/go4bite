'use server';

import { createHash, timingSafeEqual } from 'crypto';
import { SignJWT } from 'jose';
import { cookies, headers } from 'next/headers';
import { rateLimit } from '@/lib/rateLimit';
import { getClientIp } from '@/lib/clientIp';
import { logger } from '@/lib/logger';
import { checkLicense } from '@/lib/license';

/**
 * Auth secrets are read per request, never at module scope.
 *
 * A module-scope read with an `||` fallback lets a deployment that is missing
 * ADMIN_PASSWORD accept a password hardcoded in this repository. A module-scope
 * `throw` is not an option either: CI runs `next build` without ADMIN_PASSWORD
 * (.github/workflows/build-apk.yml), which is why the fallbacks were added in
 * the first place. Reading here fails at request time and stays silent at build
 * time, satisfying both.
 */
function getAuthConfig(): { jwtSecret: Uint8Array; adminPassword: string } | null {
  const jwtSecret = process.env.JWT_SECRET;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!jwtSecret || !adminPassword) return null;
  return { jwtSecret: new TextEncoder().encode(jwtSecret), adminPassword };
}

function timingSafePasswordCompare(a: string, b: string): boolean {
  const hashA = createHash('sha256').update(a).digest();
  const hashB = createHash('sha256').update(b).digest();
  if (hashA.length !== hashB.length) return false;
  return timingSafeEqual(hashA, hashB);
}

export async function login(password: string) {
  try {
    const config = getAuthConfig();
    if (!config) {
      logger.error('[login] Refusing login: ADMIN_PASSWORD or JWT_SECRET is not configured');
      return { success: false, error: 'Server configuration error' };
    }

    if (typeof password !== 'string' || password.length === 0) {
      return { success: false, error: 'Invalid password' };
    }

    const clientHeaders = await headers();
    const ip = getClientIp(clientHeaders);
    const limitResult = rateLimit(`login_${ip}`, 5);
    if (!limitResult.allowed) {
      return { success: false, error: 'Too many login attempts. Please try again in 1 minute.' };
    }

    if (!timingSafePasswordCompare(password, config.adminPassword)) {
      return { success: false, error: 'Invalid password' };
    }

    const license = await checkLicense();
    // Grace means expired-but-recoverable: the owner must still be able to
    // log in to renew. Only a hard lock keeps the admin out (B2).
    if (license.state === 'locked') {
      logger.error('[login] Refusing login: restaurant license is locked');
      return { success: false, error: license.message ?? 'Plan expired or deactivated. Contact support to renew.' };
    }

    // Create JWT session
    const token = await new SignJWT({ role: 'admin' })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('24h')
      .sign(config.jwtSecret);

    // Set HTTP-only cookie
    (await cookies()).set('admin_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 60 * 60 * 24, // 24 hours
      path: '/',
    });

    return { success: true };
  } catch (err) {
    logger.error('[login] Unexpected error:', err);
    return { success: false, error: 'Server configuration error' };
  }
}

export async function logout() {
  (await cookies()).delete('admin_session');
  return { success: true };
}
