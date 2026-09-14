import { logger } from '@/lib/logger';

export type LicenseState = 'unconfigured' | 'active' | 'grace' | 'locked' | 'fail_open';

const GRACE_DAYS = 3;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

interface CacheEntry {
  state: LicenseState;
  expiresAt: number;
}

let cache: CacheEntry | null = null;

function isConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_RESTO_ID &&
      process.env.NEXT_PUBLIC_LICENSE_URL &&
      process.env.NEXT_PUBLIC_LICENSE_ANON_KEY
  );
}

function evaluateState(row: { plan_expiry: string; active: boolean } | null): LicenseState {
  if (!row) return 'locked';
  if (!row.active) return 'locked';
  const expiry = new Date(`${row.plan_expiry}T23:59:59`);
  if (Number.isNaN(expiry.getTime())) return 'fail_open';
  const now = Date.now();
  const graceEnd = expiry.getTime() + GRACE_DAYS * 24 * 60 * 60 * 1000;
  if (expiry.getTime() >= now) return 'active';
  if (graceEnd >= now) return 'grace';
  return 'locked';
}

async function fetchLicenseState(): Promise<LicenseState> {
  if (!isConfigured()) return 'unconfigured';

  const url =
    `${process.env.NEXT_PUBLIC_LICENSE_URL}/rest/v1/restaurants` +
    `?restaurant_id=eq.${encodeURIComponent(process.env.NEXT_PUBLIC_RESTO_ID as string)}` +
    `&select=plan_expiry,active`;

  try {
    const res = await fetch(url, {
      headers: {
        apikey: process.env.NEXT_PUBLIC_LICENSE_ANON_KEY as string,
        Authorization: `Bearer ${process.env.NEXT_PUBLIC_LICENSE_ANON_KEY as string}`,
      },
    });
    if (!res.ok) {
      logger.error(`[license] Central license service returned ${res.status} — failing open`);
      return 'fail_open';
    }
    const rows = (await res.json()) as Array<{ plan_expiry: string; active: boolean }>;
    return evaluateState(rows[0] ?? null);
  } catch (err) {
    logger.error('[license] Failed to reach central license service — failing open', err);
    return 'fail_open';
  }
}

/** Fresh check — used by admin login. Never cached. */
export async function checkLicense(): Promise<{ state: LicenseState; message?: string }> {
  const state = await fetchLicenseState();
  const messages: Partial<Record<LicenseState, string>> = {
    grace: 'Plan expired — inside grace period. Contact support to renew.',
    locked: 'Plan expired or deactivated. Contact support to renew.',
  };
  return { state, message: messages[state] };
}

/** Cached check — used by customer-facing pages. 6h TTL. */
export async function getLicenseState(): Promise<LicenseState> {
  if (cache && cache.expiresAt > Date.now()) return cache.state;
  const state = await fetchLicenseState();
  cache = { state, expiresAt: Date.now() + CACHE_TTL_MS };
  return state;
}

/** Test/reset hook. */
export function resetLicenseCache(): void {
  cache = null;
}
