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

  function mockRow(row: { plan_expiry: string; active: boolean } | null) {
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
});
