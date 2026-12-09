import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { logger } from '@/lib/logger';
import {
  DEFAULT_RIDER_PAYOUT,
  payoutConfigFromRow,
  type RiderPayoutConfig,
} from '@/lib/riderPayout';

export async function getRiderPayoutConfig(): Promise<RiderPayoutConfig> {
  try {
    const { data, error } = await supabaseAdmin
      .from('app_settings')
      .select('delivery_flat_upto_2_km, delivery_per_km_above_2')
      .eq('id', 'global')
      .maybeSingle();

    if (error) {
      logger.warn('[riderPayoutConfig] read failed; using defaults', error);
      return DEFAULT_RIDER_PAYOUT;
    }

    return payoutConfigFromRow(data as Record<string, unknown> | null);
  } catch (err) {
    logger.warn('[riderPayoutConfig] unexpected read failure; using defaults', err);
    return DEFAULT_RIDER_PAYOUT;
  }
}
