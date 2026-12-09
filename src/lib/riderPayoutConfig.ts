import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { logger } from '@/lib/logger';
import {
  DEFAULT_DELIVERY_FEE_CONFIG,
  deliveryFeeConfigFromRow,
} from '@/lib/deliveryFee';
import type { RiderPayoutConfig } from '@/lib/riderPayout';

/**
 * Rider pay and the customer delivery charge are the same number (ticket
 * #68), so this reads the same unified columns and maps them through the same
 * helper. Kept as a named export because rider payout call sites read it
 * independently of checkout.
 */
export async function getRiderPayoutConfig(): Promise<RiderPayoutConfig> {
  try {
    const { data, error } = await supabaseAdmin
      .from('app_settings')
      .select('delivery_flat_upto_2_km, delivery_per_km_above_2')
      .eq('id', 'global')
      .maybeSingle();

    if (error) {
      logger.warn('[riderPayoutConfig] read failed; using defaults', error);
      return { ...DEFAULT_DELIVERY_FEE_CONFIG };
    }

    return deliveryFeeConfigFromRow(data as Record<string, unknown> | null);
  } catch (err) {
    logger.warn('[riderPayoutConfig] unexpected read failure; using defaults', err);
    return { ...DEFAULT_DELIVERY_FEE_CONFIG };
  }
}
