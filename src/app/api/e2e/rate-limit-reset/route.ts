import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { resetRateLimits } from '@/lib/rateLimit';

function secretMatches(expected: string, provided: string): boolean {
  if (expected.length === 0 || provided.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

/**
 * E2E-only seam: clears the shared in-memory rate-limit buckets between specs.
 * Returns 404 unless the dedicated E2E gates and verification secret all match,
 * so the endpoint does not exist in production (mirrors src/proxy.ts).
 */
export async function POST(req: NextRequest) {
  const enabled =
    process.env.E2E_MODE === 'true' &&
    process.env.E2E_ALLOWED === 'true' &&
    process.env.NODE_ENV !== 'production';
  const expected = process.env.E2E_VERIFICATION_SECRET ?? '';
  const provided = req.headers.get('x-e2e-verification') ?? '';

  if (!enabled || !secretMatches(expected, provided)) {
    return new NextResponse(null, { status: 404 });
  }

  resetRateLimits();
  return NextResponse.json({ ok: true });
}
