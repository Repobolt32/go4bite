import { timingSafeEqual } from 'crypto';

export function setupEnvAllowed(): boolean {
  return (
    process.env.NODE_ENV !== 'production' &&
    !process.env.VERCEL &&
    Boolean(process.env.SETUP_TOKEN)
  );
}

export function verifySetupToken(provided: string): boolean {
  const expected = process.env.SETUP_TOKEN;
  if (!expected || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
