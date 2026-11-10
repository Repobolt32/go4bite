'use server';

import { getLicenseState, getLicensePlanInfo } from '@/lib/license';
import { resolvePlan } from '@/lib/plans';
import { logger } from '@/lib/logger';

export type PublicLicenseState = { locked: boolean; renewalPriceINR: number | null };

export async function getPublicLicenseState(): Promise<PublicLicenseState> {
  try {
    const state = await getLicenseState();
    if (state !== 'locked') return { locked: false, renewalPriceINR: null };

    try {
      const info = await getLicensePlanInfo();
      const renewalPriceINR =
        info?.priceINR ??
        (info?.planId ? resolvePlan(info.planId)?.priceINR ?? null : null);
      return { locked: true, renewalPriceINR };
    } catch (error) {
      logger.warn('[license] renewal price lookup failed', { error });
      return { locked: true, renewalPriceINR: null };
    }
  } catch (error) {
    logger.warn('[license] public state check failed, failing open', { error });
    return { locked: false, renewalPriceINR: null };
  }
}
