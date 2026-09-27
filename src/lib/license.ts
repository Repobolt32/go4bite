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

interface LicenseRow {
  plan_expiry: string;
  active: boolean;
  plan_id?: string | null;
  included_orders?: number | null;
  overage_rate?: number | null;
  price_locked?: boolean | null;
}

function evaluateState(row: LicenseRow | null): LicenseState {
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

async function fetchLicenseRow(): Promise<{ row: LicenseRow | null; state: LicenseState }> {
  if (!isConfigured()) return { row: null, state: 'unconfigured' };

  const url =
    `${process.env.NEXT_PUBLIC_LICENSE_URL}/rest/v1/restaurants` +
    `?restaurant_id=eq.${encodeURIComponent(process.env.NEXT_PUBLIC_RESTO_ID as string)}` +
    `&select=*`;

  try {
    const res = await fetch(url, {
      headers: {
        apikey: process.env.NEXT_PUBLIC_LICENSE_ANON_KEY as string,
        Authorization: `Bearer ${process.env.NEXT_PUBLIC_LICENSE_ANON_KEY as string}`,
      },
    });
    if (!res.ok) {
      logger.error(`[license] Central license service returned ${res.status} — failing open`);
      return { row: null, state: 'fail_open' };
    }
    const rows = (await res.json()) as LicenseRow[];
    const row = rows[0] ?? null;
    return { row, state: evaluateState(row) };
  } catch (err) {
    logger.error('[license] Failed to reach central license service — failing open', err);
    return { row: null, state: 'fail_open' };
  }
}

async function fetchLicenseState(): Promise<LicenseState> {
  return (await fetchLicenseRow()).state;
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

const DEFAULT_OVERAGE_RATE = 2.5;

export interface LicensePlanInfo {
  state: LicenseState;
  planId: string | null;
  includedOrders: number | null;
  overageRateINR: number;
  priceLocked: boolean;
  planExpiry: string | null;
}

/**
 * Fresh plan/quota view of the central license row (advisory only —
 * never used to gate order placement). null = license unconfigured.
 * Missing plan fields = legacy license → treated as unlimited.
 */
export async function getLicensePlanInfo(): Promise<LicensePlanInfo | null> {
  const { row, state } = await fetchLicenseRow();
  if (state === 'unconfigured') return null;
  return {
    state,
    planId: row?.plan_id ?? null,
    includedOrders: typeof row?.included_orders === 'number' ? row.included_orders : null,
    overageRateINR: typeof row?.overage_rate === 'number' ? row.overage_rate : DEFAULT_OVERAGE_RATE,
    priceLocked: row?.price_locked === true,
    planExpiry: row?.plan_expiry ?? null,
  };
}
