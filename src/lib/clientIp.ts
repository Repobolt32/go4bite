// BUG-008: rate-limit keys must derive from the TRUSTED platform IP only.
// Vercel's edge sets `x-real-ip` (trusted); `x-forwarded-for` is client-
// controlled (leftmost entry spoofable) and is IGNORED everywhere. Off-platform
// (self-host/local), no forwarded header is trustworthy — every request maps to
// one conservative shared bucket instead of a per-attacker bucket.

const UNTRUSTED_BUCKET = 'untrusted';

export function getClientIp(headers: { get(name: string): string | null }): string {
  const onVercel =
    process.env.VERCEL === '1' || typeof process.env.VERCEL_ENV === 'string';
  const trustProxy =
    process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';

  if (onVercel || trustProxy) {
    const realIp = headers.get('x-real-ip') || headers.get('cf-connecting-ip');
    if (realIp && realIp.trim()) return realIp.trim();
  }

  return UNTRUSTED_BUCKET;
}
