'use server';

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { verifyCustomerSession } from '@/lib/auth';
import { revalidatePath } from 'next/cache';
import { logger } from '@/lib/logger';
import { isValidUUID } from '@/lib/validation';
import type { DishRatingInput } from '@/types/ratings';

export async function submitDishRatings(
  orderId: string,
  ratings: DishRatingInput[]
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!isValidUUID(orderId)) return { success: false, error: 'Invalid order.' };
    if (!Array.isArray(ratings) || ratings.length === 0) {
      return { success: false, error: 'No ratings submitted.' };
    }
    for (const r of ratings) {
      if (!r || !isValidUUID(r.menuItemId)) return { success: false, error: 'Invalid dish.' };
      if (!Number.isInteger(r.rating) || r.rating < 1 || r.rating > 5) {
        return { success: false, error: 'Rating must be between 1 and 5 stars.' };
      }
      if (r.comment != null && (typeof r.comment !== 'string' || r.comment.length > 500)) {
        return { success: false, error: 'Comment must be 500 characters or fewer.' };
      }
    }

    const auth = await verifyCustomerSession();
    if (!auth.success || !auth.session) {
      return { success: false, error: 'Not authorized to rate this order.' };
    }

    const { data: order, error: orderError } = await supabaseAdmin
      .from('orders')
      .select('id, order_status, customer_phone')
      .eq('id', orderId)
      .single();

    if (orderError || !order) return { success: false, error: 'Order not found.' };
    if (order.customer_phone !== auth.session.phone || !(auth.session.orderIds ?? []).includes(orderId)) {
      return { success: false, error: 'Not authorized to rate this order.' };
    }
    if (order.order_status !== 'delivered') {
      return { success: false, error: 'You can rate dishes only after delivery.' };
    }

    const rows = ratings.map((r) => ({
      order_id: orderId,
      menu_item_id: r.menuItemId,
      rating: r.rating,
      comment: r.comment && r.comment.trim() ? r.comment.trim() : null,
    }));

    const { error } = await supabaseAdmin
      .from('dish_ratings')
      .upsert(rows, { onConflict: 'order_id,menu_item_id' });

    if (error) {
      logger.error('[submitDishRatings] upsert failed:', error);
      return { success: false, error: 'Could not save your rating.' };
    }

    revalidatePath(`/track/order/${orderId}`);
    return { success: true };
  } catch (err) {
    logger.error('[submitDishRatings] CRITICAL:', err);
    return { success: false, error: 'Internal Server Error' };
  }
}
