import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const fetchMock = vi.fn();

describe('license', () => {
  const ORIGINAL = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('fetch', fetchMock);
    process.env.NEXT_PUBLIC_RESTO_ID = 'demo-resto';
    process.env.NEXT_PUBLIC_LICENSE_URL = 'https://license.supabase.co';
    process.env.NEXT_PUBLIC_LICENSE_ANON_KEY = 'anon-key';
    fetchMock.mockReset();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL };
    vi.unstubAllGlobals();
  });

  function mockRow(row: Record<string, unknown> | null) {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(row ? [row] : []),
    });
  }

  it('returns unconfigured when env vars are missing', async () => {
    delete process.env.NEXT_PUBLIC_RESTO_ID;
    const { checkLicense } = await import('@/lib/license');
    expect((await checkLicense()).state).toBe('unconfigured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns active for unexpired plan', async () => {
    mockRow({ plan_expiry: '2999-01-01', active: true });
    const { checkLicense } = await import('@/lib/license');
    expect((await checkLicense()).state).toBe('active');
  });

  it('returns grace within 3 days of expiry', async () => {
    const d = new Date();
    d.setDate(d.getDate() - 2);
    mockRow({ plan_expiry: d.toISOString().slice(0, 10), active: true });
    const { checkLicense } = await import('@/lib/license');
    expect((await checkLicense()).state).toBe('grace');
  });

  it('returns locked beyond 3 days past expiry', async () => {
    const d = new Date();
    d.setDate(d.getDate() - 5);
    mockRow({ plan_expiry: d.toISOString().slice(0, 10), active: true });
    const { checkLicense } = await import('@/lib/license');
    expect((await checkLicense()).state).toBe('locked');
  });

  it('returns locked when active=false regardless of expiry', async () => {
    mockRow({ plan_expiry: '2999-01-01', active: false });
    const { checkLicense } = await import('@/lib/license');
    expect((await checkLicense()).state).toBe('locked');
  });

  it('returns locked when restaurant row not found', async () => {
    mockRow(null);
    const { checkLicense } = await import('@/lib/license');
    expect((await checkLicense()).state).toBe('locked');
  });

  it('fails open on network error', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    const { checkLicense } = await import('@/lib/license');
    expect((await checkLicense()).state).toBe('fail_open');
  });

  it('fails open on non-ok response', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: () => Promise.resolve({}) });
    const { checkLicense } = await import('@/lib/license');
    expect((await checkLicense()).state).toBe('fail_open');
  });

  it('getLicenseState caches result for 6h', async () => {
    mockRow({ plan_expiry: '2999-01-01', active: true });
    const { getLicenseState } = await import('@/lib/license');
    await getLicenseState();
    await getLicenseState();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches license row with select=* (forward-compatible)', async () => {
    mockRow({ plan_expiry: '2999-01-01', active: true });
    const { getLicensePlanInfo } = await import('@/lib/license');
    await getLicensePlanInfo();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('select=*'), expect.anything());
  });

  it('getLicensePlanInfo parses plan fields from full row', async () => {
    mockRow({
      plan_expiry: '2027-03-31',
      active: true,
      plan_id: 'starter',
      included_orders: 250,
      overage_rate: 2.5,
      price_locked: true,
    });
    const { getLicensePlanInfo } = await import('@/lib/license');
    const info = await getLicensePlanInfo();
    expect(info).toEqual({
      state: 'active',
      planId: 'starter',
      includedOrders: 250,
      overageRateINR: 2.5,
      priceLocked: true,
      planExpiry: '2027-03-31',
    });
  });

  it('getLicensePlanInfo treats legacy rows (no plan fields) as unlimited', async () => {
    mockRow({ plan_expiry: '2999-01-01', active: true });
    const { getLicensePlanInfo } = await import('@/lib/license');
    const info = await getLicensePlanInfo();
    expect(info?.planId).toBeNull();
    expect(info?.includedOrders).toBeNull();
    expect(info?.overageRateINR).toBe(2.5);
    expect(info?.priceLocked).toBe(false);
  });

  it('getLicensePlanInfo returns null when unconfigured', async () => {
    delete process.env.NEXT_PUBLIC_RESTO_ID;
    const { getLicensePlanInfo } = await import('@/lib/license');
    await expect(getLicensePlanInfo()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('getLicensePlanInfo fails open to legacy defaults when central is down', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: () => Promise.resolve({}) });
    const { getLicensePlanInfo } = await import('@/lib/license');
    const info = await getLicensePlanInfo();
    expect(info?.state).toBe('fail_open');
    expect(info?.planId).toBeNull();
    expect(info?.priceLocked).toBe(false);
  });
});
