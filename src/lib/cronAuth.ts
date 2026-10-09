import { createHash, timingSafeEqual } from 'crypto';

export function isCronAuthorized(req: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const got = req.headers.get('x-cron-secret');
  if (!got) return false;
  return timingSafeSecretCompare(got, expected);
}

function timingSafeSecretCompare(a: string, b: string): boolean {
  const hashA = createHash('sha256').update(a).digest();
  const hashB = createHash('sha256').update(b).digest();
  return timingSafeEqual(hashA, hashB);
}
