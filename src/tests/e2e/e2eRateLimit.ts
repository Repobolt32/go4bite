import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env.e2e') });

/**
 * Clears the dev server's shared rate-limit buckets. The server must be running
 * with E2E_MODE=true and E2E_ALLOWED=true, and the same E2E verification secret.
 */
export async function resetE2ERateLimits(
  baseURL = process.env.NEXT_PUBLIC_RESTO_APP_URL || 'http://localhost:3000'
): Promise<void> {
  const secret = process.env.E2E_VERIFICATION_SECRET;
  if (!secret) {
    throw new Error('[e2e-rate-limit] E2E_VERIFICATION_SECRET is not configured');
  }

  const res = await fetch(`${baseURL}/api/e2e/rate-limit-reset`, {
    method: 'POST',
    headers: { 'x-e2e-verification': secret },
  });

  if (!res.ok) {
    throw new Error(
      `[e2e-rate-limit] reset failed with ${res.status} — is the dev server running with E2E_MODE/E2E_ALLOWED?`
    );
  }
}
