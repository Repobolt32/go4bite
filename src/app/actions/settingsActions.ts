'use server';

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { verifyAdminSession } from '@/lib/auth';
import { revalidatePath } from 'next/cache';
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

  const feeKeys = [
    'delivery_flat_upto_2_km',
    'delivery_per_km_above_2',
  ] as const;
  const providedFeeKeys = feeKeys.filter((key) => updates[key] !== undefined);
  const feePayload: {
    delivery_flat_upto_2_km?: string;
    delivery_per_km_above_2?: string;
  } = {};
  if (providedFeeKeys.length > 0) {
    if (providedFeeKeys.length !== feeKeys.length) {
      return { success: false, error: 'Both delivery charge fields are required together.' };
    }
    const feeError = validateDeliveryFeeConfig({
      flatUpTo2Km: updates.delivery_flat_upto_2_km as number,
      perKmAbove2: updates.delivery_per_km_above_2 as number,
    });
    if (feeError) return { success: false, error: feeError };
    feePayload.delivery_flat_upto_2_km = String(updates.delivery_flat_upto_2_km);
    feePayload.delivery_per_km_above_2 = String(updates.delivery_per_km_above_2);
  }

  const {
    delivery_flat_upto_2_km: _delivery_flat_upto_2_km,
    delivery_per_km_above_2: _delivery_per_km_above_2,
    ...restUpdates
  } = updates;

  const { error } = await supabaseAdmin
    .from('app_settings')
    .update({ ...restUpdates, ...feePayload, updated_at: new Date().toISOString() })
    .eq('id', 'global');

  if (error) {
    logger.error('Failed to update app settings:', error);
    return { success: false, error: error.message };
  }

  revalidatePath('/admin/menu');
  revalidatePath('/admin/orders');
  revalidatePath('/checkout');
  revalidatePath('/');
  return { success: true };
}
