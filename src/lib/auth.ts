import { cookies } from 'next/headers';
import { jwtVerify, SignJWT } from 'jose';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

function getJwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is required but not set');
  }
  // TextEncoder (not Buffer): jose's webapi build does `instanceof Uint8Array`,
  // and Buffer polyfills in non-node runtimes (jsdom tests, edge) yield a
  // Uint8Array from a different realm that fails that check.
  return new TextEncoder().encode(secret);
}

export interface AdminSession {
  role: 'admin';
}

export interface RiderSession {
  id: string;
  name: string;
  phone: string;
}

export async function verifyAdminSession(): Promise<{ success: boolean; error?: string; session?: AdminSession }> {
  const cookieStore = await cookies();
  const session = cookieStore.get('admin_session')?.value;

  if (!session) {
    return { success: false, error: 'Unauthorized' };
  }

  try {
    const { payload } = await jwtVerify(session, getJwtSecret());
    if (payload.role !== 'admin') {
      return { success: false, error: 'Unauthorized' };
    }
    return { success: true, session: { role: 'admin' } };
  } catch {
    return { success: false, error: 'Unauthorized' };
  }
}

export async function getAdminSession(): Promise<AdminSession | null> {
  const result = await verifyAdminSession();
  return result.success ? result.session! : null;
}

export async function verifyRiderSession(): Promise<{ success: boolean; error?: string; session?: RiderSession }> {
  const cookieStore = await cookies();
  const session = cookieStore.get('rider_session')?.value;

  if (!session) {
    return { success: false, error: 'Unauthorized' };
  }

  // HUNT-H05: delegate to verifyRiderToken to check token_version and is_active in DB
  return verifyRiderToken(session);
}

/** Verify a rider JWT token directly (no cookie read). Use this for token-based auth. */
export async function verifyRiderToken(token: string): Promise<{ success: boolean; error?: string; session?: RiderSession }> {
  if (!token) {
    return { success: false, error: 'Unauthorized' };
  }

  try {
    const { payload } = await jwtVerify(token, getJwtSecret());

    // BUG-011: session revocation — every verify checks the rider's token_version
    // epoch and is_active, so password reset / deactivation / logout invalidate
    // outstanding JWTs immediately (no 7-day residual validity).
    const { data: rider, error } = await supabaseAdmin
      .from('riders')
      .select('token_version, is_active')
      .eq('id', payload.id as string)
      .single();

    if (error || !rider) return { success: false, error: 'Unauthorized' };
    if (rider.is_active === false) return { success: false, error: 'Unauthorized' };
    if ((rider.token_version ?? 0) !== ((payload.token_version as number | undefined) ?? 0)) {
      return { success: false, error: 'Unauthorized' };
    }

    return {
      success: true,
      session: {
        id: payload.id as string,
        name: payload.name as string,
        phone: payload.phone as string,
      },
    };
  } catch {
    return { success: false, error: 'Unauthorized' };
  }
}

export async function signRiderSession(payload: RiderSession, tokenVersion = 0): Promise<string> {
  const token = await new SignJWT({ ...payload, token_version: tokenVersion })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(getJwtSecret());
  return token;
}

/**
 * Re-sign a valid rider token for another 7 days.
 * Returns null if the current token is invalid/expired (force re-login).
 */
export async function refreshRiderToken(token: string): Promise<string | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    return signRiderSession(
      {
        id: payload.id as string,
        name: payload.name as string,
        phone: payload.phone as string,
      },
      (payload.token_version as number | undefined) ?? 0
    );
  } catch {
    return null;
  }
}

export interface CustomerSession {
  phone: string;
  orderIds: string[];
}

export async function verifyCustomerSession(): Promise<{ success: boolean; error?: string; session?: CustomerSession }> {
  const cookieStore = await cookies();
  const session = cookieStore.get('customer_session')?.value;

  if (!session) {
    return { success: false, error: 'Unauthorized' };
  }

  try {
    const { payload } = await jwtVerify(session, getJwtSecret());
    const orderIds = Array.isArray(payload.orderIds) ? (payload.orderIds as string[]) : [];
    return { success: true, session: { phone: payload.phone as string, orderIds } };
  } catch {
    return { success: false, error: 'Unauthorized' };
  }
}

export async function signCustomerSession(phone: string, orderIds: string[]): Promise<string> {
  const token = await new SignJWT({ phone, orderIds })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('7d')
    .sign(getJwtSecret());
  return token;
}


