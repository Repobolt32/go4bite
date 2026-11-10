import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/license', () => ({
  getLicenseState: vi.fn(),
  getLicensePlanInfo: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { getLicenseState, getLicensePlanInfo, type LicensePlanInfo } from '@/lib/license';
import { PLANS } from '@/lib/plans';
import { getPublicLicenseState } from '@/app/actions/licenseActions';

const planInfo = (over: Partial<LicensePlanInfo> = {}): LicensePlanInfo => ({
  state: 'locked',
  planId: 'starter',
  includedOrders: 250,
  overageRateINR: 2.5,
  priceLocked: false,
  priceINR: 1499,
  planExpiry: null,
  ...over,
});

describe('getPublicLicenseState', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getLicensePlanInfo).mockResolvedValue(null);
  });

  it('returns locked:true with the stored plan price', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('locked');
    vi.mocked(getLicensePlanInfo).mockResolvedValue(planInfo({ priceINR: 1499 }));
    await expect(getPublicLicenseState()).resolves.toEqual({ locked: true, renewalPriceINR: 1499 });
    expect(getLicensePlanInfo).toHaveBeenCalledTimes(1);
  });

  it('falls back to resolvePlan when the stored price is missing', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('locked');
    vi.mocked(getLicensePlanInfo).mockResolvedValue(planInfo({ priceINR: null, planId: 'growth' }));
    await expect(getPublicLicenseState()).resolves.toEqual({
      locked: true,
      renewalPriceINR: PLANS.growth.priceINR,
    });
  });

  it('returns locked:false for grace without looking up the plan', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('grace');
    await expect(getPublicLicenseState()).resolves.toEqual({ locked: false, renewalPriceINR: null });
    expect(getLicensePlanInfo).not.toHaveBeenCalled();
  });

  it('returns locked:false for active without looking up the plan', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('active');
    await expect(getPublicLicenseState()).resolves.toEqual({ locked: false, renewalPriceINR: null });
    expect(getLicensePlanInfo).not.toHaveBeenCalled();
  });

  it('returns locked:false for unconfigured', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('unconfigured');
    await expect(getPublicLicenseState()).resolves.toEqual({ locked: false, renewalPriceINR: null });
  });

  it('keeps locked:true with an unknown price when the price lookup throws', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('locked');
    vi.mocked(getLicensePlanInfo).mockRejectedValue(new Error('central row gone'));
    await expect(getPublicLicenseState()).resolves.toEqual({ locked: true, renewalPriceINR: null });
  });

  it('fails open (locked:false) when the license check throws', async () => {
    vi.mocked(getLicenseState).mockRejectedValue(new Error('central down'));
    await expect(getPublicLicenseState()).resolves.toEqual({ locked: false, renewalPriceINR: null });
  });

  it('exposes exactly locked and renewalPriceINR', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('grace');
    const result = await getPublicLicenseState();
    expect(Object.keys(result)).toEqual(['locked', 'renewalPriceINR']);
  });
});
