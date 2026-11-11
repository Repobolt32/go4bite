import { CANCELLATION_FEE } from '@/lib/cancellation';
import { logger } from '@/lib/logger';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

/**
 * Owner-configured flat cancellation fee. Fail-open: any error, missing row,
 * or malformed value resolves to CANCELLATION_FEE (default 0) so cancellation
 * flows never hard-fail on a settings read.
 */
export async function loadCancellationFee(): Promise<number> {
  try {
    const { data, error } = await supabaseAdmin
      .from('restaurant_settings')
      .select('cancellation_fee')
      .eq('id', 1)
      .maybeSingle();
    if (error) {
      logger.error('[loadCancellationFee] settings read failed:', error);
      return CANCELLATION_FEE;
    }
    const value = (data as { cancellation_fee?: number | string | null } | null)?.cancellation_fee;
    if (value === null || value === undefined || value === '') {
      return CANCELLATION_FEE;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : CANCELLATION_FEE;
  } catch (err) {
    logger.error('[loadCancellationFee] unexpected failure:', err);
    return CANCELLATION_FEE;
  }
}

