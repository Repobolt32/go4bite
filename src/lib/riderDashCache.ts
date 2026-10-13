const KEY = 'rider_dash_cache';
const TTL_MS = 5 * 60_000;

export interface RiderDashCache {
  rider: { id: string; name: string; phone: string };
  stats: unknown;
  activeOrders: unknown[];
  savedAt: number;
}

export function readDashCache(): RiderDashCache | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as RiderDashCache;
    if (!c?.rider?.id || Date.now() - c.savedAt > TTL_MS) return null;
    return c;
  } catch {
    return null;
  }
}

export function writeDashCache(c: Omit<RiderDashCache, 'savedAt'>): void {
  try {
    if (typeof window === 'undefined') return;
    sessionStorage.setItem(KEY, JSON.stringify({ ...c, savedAt: Date.now() }));
  } catch {
    /* ignore */
  }
}

export function clearDashCache(): void {
  try {
    if (typeof window === 'undefined') return;
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
