import { randomInt, timingSafeEqual } from 'node:crypto';
import { envInt } from '@/lib/envNumber';

export const PICKUP_OTP_TTL_SECONDS = envInt('PICKUP_OTP_TTL_SECONDS', 180);
export const PICKUP_OTP_MAX_ATTEMPTS = envInt('PICKUP_OTP_MAX_ATTEMPTS', 3);
export const PICKUP_OTP_LOCKOUT_SECONDS = envInt('PICKUP_OTP_LOCKOUT_SECONDS', 300);
export const PICKUP_OTP_LENGTH = envInt('PICKUP_OTP_LENGTH', 6);

export function generateOtpCode(length: number = PICKUP_OTP_LENGTH): string {
  const digits = Math.min(10, Math.max(4, Math.floor(length)));
  let out = '';
  for (let i = 0; i < digits; i += 1) out += randomInt(0, 10).toString();
  return out;
}

export function otpExpiresAt(nowMs: number = Date.now()): string {
  return new Date(nowMs + PICKUP_OTP_TTL_SECONDS * 1000).toISOString();
}

export function isOtpExpired(expiresAt: string | null, nowMs: number = Date.now()): boolean {
  if (!expiresAt) return true;
  const t = new Date(expiresAt).getTime();
  if (Number.isNaN(t)) return true;
  return nowMs > t;
}

export function lockoutUntil(nowMs: number = Date.now()): string {
  return new Date(nowMs + PICKUP_OTP_LOCKOUT_SECONDS * 1000).toISOString();
}

export function isLockedOut(lockedUntil: string | null, nowMs: number = Date.now()): boolean {
  if (!lockedUntil) return false;
  const t = new Date(lockedUntil).getTime();
  if (Number.isNaN(t)) return false;
  return nowMs < t;
}

export function otpMatches(input: string, stored: string): boolean {
  if (!input || !stored) return false;
  const a = Buffer.from(input.trim());
  const b = Buffer.from(stored);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
