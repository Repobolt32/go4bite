import { SignJWT, jwtVerify } from 'jose';
import { getRoleSecret, JWT_ISSUER, ROLE_AUDIENCE } from './jwtSecrets';

export interface TrackingTokenPayload {
  role: 'tracking';
  order_id: string;
  scope: 'track';
  [key: string]: unknown;
}

export async function signTrackingToken(orderId: string): Promise<string> {
  if (!orderId || typeof orderId !== 'string') {
    throw new Error('orderId must be a non-empty string');
  }

  const secret = getRoleSecret('tracking');
  return new SignJWT({
    role: 'tracking',
    order_id: orderId,
    scope: 'track',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(JWT_ISSUER)
    .setAudience(ROLE_AUDIENCE.tracking)
    .setIssuedAt()
    .setExpirationTime('30d')
    .sign(secret);
}

export async function verifyTrackingToken(
  token: string
): Promise<{ valid: true; orderId: string } | { valid: false; error: string }> {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'Token is required' };
  }

  try {
    const secret = getRoleSecret('tracking');
    const { payload } = await jwtVerify(token, secret, {
      issuer: JWT_ISSUER,
      audience: ROLE_AUDIENCE.tracking,
    });

    if (
      payload.role !== 'tracking' ||
      payload.scope !== 'track' ||
      typeof payload.order_id !== 'string' ||
      !payload.order_id
    ) {
      return { valid: false, error: 'Invalid tracking token payload' };
    }

    return { valid: true, orderId: payload.order_id };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Invalid or expired tracking token',
    };
  }
}

export function getTrackingBaseUrl(): string | null {
  if (process.env.NEXT_PUBLIC_RESTO_APP_URL) {
    const url = process.env.NEXT_PUBLIC_RESTO_APP_URL.trim().replace(/\/+$/, '');
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return url;
    }
  }

  const allowedOrigins = process.env.NEXT_PUBLIC_ALLOWED_ORIGINS;
  if (allowedOrigins) {
    const origins = allowedOrigins.split(',').map((s) => s.trim());
    const httpsOrigin = origins.find((s) => s.startsWith('https://'));
    if (httpsOrigin) {
      return httpsOrigin.replace(/\/+$/, '');
    }
  }

  if (process.env.NODE_ENV !== 'production') {
    return 'http://localhost:3000';
  }

  return null;
}

export async function buildTrackingUrl(orderId: string): Promise<string | null> {
  const baseUrl = getTrackingBaseUrl();
  if (!baseUrl) return null;
  const token = await signTrackingToken(orderId);
  return `${baseUrl}/t/${token}`;
}
