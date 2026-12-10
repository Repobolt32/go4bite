'use server';

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { verifyAdminSession } from '@/lib/auth';
import { revalidatePath, revalidateTag } from 'next/cache';
import { headers } from 'next/headers';
import { logger } from '@/lib/logger';
import { getClientIp } from '@/lib/clientIp';
import { rateLimit } from '@/lib/rateLimit';
import { validateDeliveryFeeConfig } from '@/lib/deliveryFee';

export async function getAppSettings() {
  // BUG-002: public-by-design read (anonymous checkout needs delivery_enabled +
  // max_delivery_radius), but NOT an unbounded DB roundtrip source — per-IP
  // rate limit BEFORE the query.
  const clientHeaders = await headers();
  const ip = getClientIp(clientHeaders);
  const limit = rateLimit(`app_settings_${ip}`, 30);
  if (!limit.allowed) {
    return { success: false, error: 'Too many requests — slow down.' };
  }

  const { data, error } = await supabaseAdmin
    .from('app_settings')
    .select('*')
    .eq('id', 'global')
    .single();

  if (error) {
    logger.error('Failed to fetch app settings:', error);
    return { success: false, error: error.message };
  }

  return { success: true, data };
}

export async function updateAppSettings(updates: {
  max_delivery_radius?: number;
  delivery_enabled?: boolean;
  rating_display_threshold?: number;
  delivery_flat_upto_2_km?: number;
  delivery_per_km_above_2?: number;
}) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (updates.max_delivery_radius !== undefined) {
    if (typeof updates.max_delivery_radius !== 'number' || isNaN(updates.max_delivery_radius) || updates.max_delivery_radius < 1 || updates.max_delivery_radius > 50) {
      return { success: false, error: 'Delivery radius must be between 1 and 50 km.' };
    }
  }

  if (updates.rating_display_threshold !== undefined) {
    if (
      !Number.isInteger(updates.rating_display_threshold) ||
      updates.rating_display_threshold < 1 ||
      updates.rating_display_threshold > 50
    ) {
      return { success: false, error: 'Rating threshold must be a whole number between 1 and 50.' };
    }
  }

  const hasFlat = updates.delivery_flat_upto_2_km !== undefined;
  const hasRate = updates.delivery_per_km_above_2 !== undefined;
  if (hasFlat !== hasRate) {
    return { success: false, error: 'Both delivery rate fields are required together.' };
  }
  if (hasFlat && hasRate) {
    const feeError = validateDeliveryFeeConfig({
      flatUpTo2Km: updates.delivery_flat_upto_2_km as number,
      perKmAbove2: updates.delivery_per_km_above_2 as number,
    });
    if (feeError) return { success: false, error: feeError };
  }

  const { error } = await supabaseAdmin
    .from('app_settings')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', 'global');

  if (error) {
    logger.error('Failed to update app settings:', error);
    return { success: false, error: error.message };
  }

  revalidatePath('/admin/settings');
  revalidatePath('/admin/menu');
  revalidatePath('/admin/orders');
  revalidatePath('/checkout');
  revalidatePath('/');
  // getCachedDeliveryFeeConfig is an unstable_cache keyed by tags, not by path;
  // without this a saved rate can serve stale quotes for up to 60 s in production.
  revalidateTag('delivery-fee', { expire: 0 });
  revalidateTag('settings', { expire: 0 });
  return { success: true };
}
