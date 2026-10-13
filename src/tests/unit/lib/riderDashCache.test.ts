import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readDashCache, writeDashCache, clearDashCache } from '@/lib/riderDashCache';

const cache = { rider: { id: 'r1', name: 'A', phone: '9' }, stats: { totalDeliveries: 1 }, activeOrders: [] };

describe('riderDashCache', () => {
  beforeEach(() => { sessionStorage.clear(); vi.useRealTimers(); });

  it('round-trips write/read', () => {
    writeDashCache(cache);
    expect(readDashCache()?.rider.id).toBe('r1');
  });

  it('expired (>5min) reads as null', () => {
    vi.useFakeTimers();
    writeDashCache(cache);
    vi.advanceTimersByTime(5 * 60_000 + 1);
    expect(readDashCache()).toBeNull();
  });

  it('corrupt JSON reads as null; clear removes', () => {
    sessionStorage.setItem('rider_dash_cache', '{oops');
    expect(readDashCache()).toBeNull();
    writeDashCache(cache);
    clearDashCache();
    expect(readDashCache()).toBeNull();
  });
});
