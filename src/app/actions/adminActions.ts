'use server';

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { verifyAdminSession } from '@/lib/auth';
import { revalidatePath } from 'next/cache';
import { isValidUUID, isValidMenuItemId } from '@/lib/validation';
import { logger } from '@/lib/logger';
import { calculateRiderEarning } from '@/lib/pricing';
import { initiateRefund } from '@/app/actions/ownerActions';
import { notifyRidersOfOrder } from '@/lib/riderPush';
import { toOrderRecord, OrderRecord, OrderRow } from '@/types/orders';

const ALLOWED_ORDER_STATUSES = ['created', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled'];
const ALLOWED_PAYMENT_STATUSES = ['pending', 'paid', 'requires_refund', 'refund_processing', 'refunded'];

const VALID_ORDER_TRANSITIONS: Record<string, string[]> = {
  created: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['out_for_delivery', 'cancelled'],
  // out_for_delivery cannot be cancelled: food is in flight. The rider must
  // complete the delivery; an explicit recall flow (future) will be the only
  // legitimate exit. This prevents refunding money for food that can still
  // arrive (food-AND-money outcome, BUG-014).
  out_for_delivery: ['delivered'],
  delivered: [],
  cancelled: [],
};

const VALID_PAYMENT_TRANSITIONS: Record<string, string[]> = {
  pending: ['paid', 'requires_refund'],
  paid: ['requires_refund', 'refund_processing'],
  requires_refund: ['refund_processing', 'paid'],
  refund_processing: ['refunded', 'paid'],
  refunded: [],
  failed: ['pending'],
};

// Phase 0 batch hygiene (batch_todo.md §9.5.2): when an admin cancel / soft-delete
// hits a batched order pre-dispatch, the survivor keeps trip pricing for a trip
// that no longer exists unless we restore it. Clears batch_id and batch_index
// and restores the full solo earning (dead miles included). Voids the batches
// audit row; a harmless no-op while Phase 0 never writes one.
async function cleanupBatchSurvivors(batchId: string, excludedOrderId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { data: survivors, error: selectError } = await supabaseAdmin
      .from('orders')
      .select('id, distance_km, order_status')
      .eq('batch_id', batchId)
      .neq('id', excludedOrderId);

    if (selectError) {
      return { success: false, error: `survivor select failed: ${selectError.message}` };
    }

    for (const row of survivors ?? []) {
      const survivor = row as { id: string; distance_km: number | null; order_status: string | null };
      if (survivor.order_status === 'delivered' || survivor.order_status === 'cancelled') continue;
      const updateData: { batch_id: null; batch_index: null; rider_earning?: number } = { batch_id: null, batch_index: null };
      if (typeof survivor.distance_km === 'number') {
        updateData.rider_earning = calculateRiderEarning(survivor.distance_km);
      }
      const { error: updateError } = await supabaseAdmin
        .from('orders')
        .update(updateData, { count: 'exact' })
        .eq('id', survivor.id);
      if (updateError) {
        return { success: false, error: `survivor ${survivor.id} cleanup failed: ${updateError.message}` };
      }
    }

    const { error: deleteError } = await supabaseAdmin
      .from('batches')
      .delete()
      .eq('id', batchId);
    if (deleteError) {
      return { success: false, error: `batch audit delete failed: ${deleteError.message}` };
    }
    return { success: true };
  } catch (error) {
    logger.error('Failed to cleanup batch survivors:', error);
    return { success: false, error: 'cleanupBatchSurvivors threw' };
  }
}

export async function updateOrderStatus(
  orderId: string,
  status: string,
  reason?: string,
): Promise<{ success: boolean; error?: string; warning?: string }> {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidUUID(orderId)) return { success: false, error: 'Invalid order ID' };
  if (!ALLOWED_ORDER_STATUSES.includes(status)) return { success: false, error: `Invalid status: ${status}` };

  const { data: order, error: fetchError } = await supabaseAdmin
    .from('orders')
    .select('order_status, payment_status, payment_method, batch_id')
    .eq('id', orderId)
    .single();

  if (fetchError || !order) {
    return { success: false, error: 'Order not found' };
  }

  const currentStatus = order.order_status as string;
  if (currentStatus === status) {
    return { success: true };
  }

  const allowed = VALID_ORDER_TRANSITIONS[currentStatus];
  if (!allowed || !allowed.includes(status)) {
    return { success: false, error: `Cannot transition from '${currentStatus}' to '${status}'` };
  }

  if (status === 'confirmed') {
    const paymentMethod = (order as { payment_method?: string | null }).payment_method;
    const isOnline = paymentMethod !== 'cod';
    if (isOnline && order.payment_status !== 'paid') {
      return { success: false, error: 'Cannot confirm online order until payment is paid' };
    }
  }

  const updateData: {
    order_status: string;
    cancelled_by?: string;
    cancel_reason?: string;
    rider_id?: string | null;
    delivered_at?: string | null;
  } = { order_status: status };

  if (status === 'cancelled') {
    updateData.cancelled_by = 'admin';
    updateData.cancel_reason = reason || 'Cancelled by admin';
    // HUNT-001: a cancelled order must never retain a delivery timestamp.
    updateData.delivered_at = null;
  }

  // BUG-014 race: guard the write with the status we validated against so a
  // concurrent rider/admin transition cannot slip through check-then-act.
  const { data: updated, error } = await supabaseAdmin
    .from('orders')
    .update(updateData)
    .eq('id', orderId)
    .eq('order_status', currentStatus)
    .select('id, payment_status')
    .single();

  if (error && error.code !== 'PGRST116') {
    logger.error('Failed to update order status:', error);
    return { success: false, error: error.message };
  }

  if (!updated) {
    return { success: false, error: 'Order status changed concurrently — please refresh.' };
  }

  if (status === 'cancelled' && (order as { batch_id?: string | null }).batch_id) {
    const cleanup = await cleanupBatchSurvivors((order as { batch_id: string }).batch_id, orderId);
    if (!cleanup.success) {
      logger.error('[cancelOrder] batch cleanup failed:', cleanup.error);
      return { success: false, error: `Order cancelled, but batch cleanup failed: ${cleanup.error}` };
    }
  }

  if (status === 'cancelled' && updated.payment_status === 'paid') {
    const refundRes = await initiateRefund(orderId);
    if (!refundRes.success) {
      logger.error('Refund initiation failed during admin cancellation:', refundRes.error);
      revalidatePath('/admin/orders');
      revalidatePath('/admin/reports');
      return {
        success: true,
        warning: `Order cancelled, but automatic refund failed: ${refundRes.error}. Please process refund manually.`,
      };
    }
  }

  if (status === 'preparing' || status === 'ready') {
    void notifyRidersOfOrder(orderId).catch((err) => logger.error('rider push failed:', err));
  }
  revalidatePath('/admin/orders');
  revalidatePath('/admin/reports');
  return { success: true };
}

export async function updatePaymentStatus(orderId: string, status: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidUUID(orderId)) return { success: false, error: 'Invalid order ID' };
  if (!ALLOWED_PAYMENT_STATUSES.includes(status)) return { success: false, error: `Invalid payment status: ${status}` };

  const { data: order, error: fetchError } = await supabaseAdmin
    .from('orders')
    .select('payment_status, payment_method')
    .eq('id', orderId)
    .single();

  if (fetchError || !order) {
    return { success: false, error: 'Order not found' };
  }

  const currentStatus = order.payment_status as string;
  if (currentStatus === status) {
    return { success: true };
  }

  const allowed = VALID_PAYMENT_TRANSITIONS[currentStatus];
  if (!allowed || !allowed.includes(status)) {
    return { success: false, error: `Cannot transition payment from '${currentStatus}' to '${status}'` };
  }

  if (currentStatus === 'pending' && status === 'paid') {
    const paymentMethod = (order as { payment_method?: string | null }).payment_method;
    const isOnline = paymentMethod !== 'cod';
    if (isOnline) {
      return { success: false, error: 'Use verified provider webhook/capture flow to mark online payment as paid' };
    }
  }

  const { data: updated, error } = await supabaseAdmin
    .from('orders')
    .update({ payment_status: status })
    .eq('id', orderId)
    .eq('payment_status', currentStatus)
    .select('id')
    .single();

  if (error && error.code !== 'PGRST116') {
    logger.error('Failed to update payment status:', error);
    return { success: false, error: error.message };
  }

  if (!updated) {
    return { success: false, error: 'Payment status changed concurrently — please refresh.' };
  }

  revalidatePath('/admin/orders');
  revalidatePath('/admin/reports');
  return { success: true };
}

export async function deleteOrder(orderId: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidUUID(orderId)) return { success: false, error: 'Invalid order ID' };

  // Only allow soft deletion of delivered or cancelled orders
  const { data: order } = await supabaseAdmin
    .from('orders')
    .select('order_status, batch_id')
    .eq('id', orderId)
    .single();

  if (!order || !['delivered', 'cancelled'].includes(order.order_status || '')) {
    return { success: false, error: 'Only delivered or cancelled orders can be deleted.' };
  }

  const { error } = await supabaseAdmin
    .from('orders')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', orderId)
    .is('deleted_at', null);

  if (error) {
    logger.error('Failed to delete order:', error);
    return { success: false, error: error.message };
  }

  if ((order as { batch_id?: string | null }).batch_id) {
    const cleanup = await cleanupBatchSurvivors((order as { batch_id: string }).batch_id, orderId);
    if (!cleanup.success) {
      logger.error('[deleteOrder] batch cleanup failed:', cleanup.error);
      return { success: false, error: `Order deleted, but batch cleanup failed: ${cleanup.error}` };
    }
  }

  revalidatePath('/admin/orders');
  revalidatePath('/admin/reports');
  return { success: true };
}

export async function toggleItemAvailability(id: string, isAvailable: boolean) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidMenuItemId(id)) return { success: false, error: 'Invalid menu item ID' };

  const { error } = await supabaseAdmin
    .from('menu_items')
    .update({ is_available: isAvailable })
    .eq('id', id);

  if (error) {
    logger.error('Failed to toggle availability:', error);
    return { success: false, error: error.message };
  }

  revalidatePath('/admin/menu');
  revalidatePath('/'); // Main menu
  return { success: true };
}

export async function updateItemPrice(id: string, price: number) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidMenuItemId(id)) return { success: false, error: 'Invalid menu item ID' };

  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    return { success: false, error: 'Price must be a valid number greater than zero.' };
  }

  const { error } = await supabaseAdmin
    .from('menu_items')
    .update({ price })
    .eq('id', id);

  if (error) {
    logger.error('Failed to update price:', error);
    return { success: false, error: error.message };
  }

  revalidatePath('/admin/menu');
  revalidatePath('/'); // Main menu
  return { success: true };
}

export async function addMenuItem(item: {
  name: string;
  price: number;
  category: string;
  category_id?: string;
  image_url?: string;
  is_available: boolean;
}) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (typeof item.price !== 'number' || !Number.isFinite(item.price) || item.price <= 0) {
    return { success: false, error: 'Price must be a valid number greater than zero.' };
  }

  const { category: _category, ...insertData } = item;

  const { data, error } = await supabaseAdmin
    .from('menu_items')
    .insert([insertData])
    .select()
    .single();

  if (error) {
    logger.error('Failed to add menu item:', error);
    return { success: false, error: error.message };
  }

  revalidatePath('/admin/menu');
  revalidatePath('/');
  return { success: true, data: data ? { ...data, category: item.category } : null };
}

export async function updateMenuItem(id: string, updates: {
  name?: string;
  price?: number;
  category?: string;
  category_id?: string;
  image_url?: string;
  is_available?: boolean;
}) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidMenuItemId(id)) return { success: false, error: 'Invalid menu item ID' };

  if (updates.price !== undefined && (typeof updates.price !== 'number' || !Number.isFinite(updates.price) || updates.price <= 0)) {
    return { success: false, error: 'Price must be a valid number greater than zero.' };
  }

  const { category: _category, ...updateData } = updates;

  const { data, error } = await supabaseAdmin
    .from('menu_items')
    .update(updateData)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    logger.error('Failed to update menu item:', error);
    return { success: false, error: error.message };
  }

  revalidatePath('/admin/menu');
  revalidatePath('/');
  return { success: true, data: data ? { ...data, category: updates.category } : null };
}

export async function getCategories() {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  const { data, error } = await supabaseAdmin
    .from('categories')
    .select('*')
    .order('display_order', { ascending: true });

  if (error) {
    logger.error('Failed to fetch categories:', error);
    return { success: false, error: error.message };
  }

  return { success: true, data };
}

export async function toggleMenuItemFeatured(id: string, featured: boolean) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidMenuItemId(id)) return { success: false, error: 'Invalid menu item ID' };

  const { data: current, error: readError } = await supabaseAdmin
    .from('menu_items')
    .select('tags')
    .eq('id', id)
    .single();

  if (readError || !current) {
    logger.error('Failed to read menu item tags:', readError);
    return { success: false, error: readError?.message || 'Menu item not found' };
  }

  const existing = Array.isArray(current.tags) ? (current.tags as string[]) : [];
  const FEATURED_TAG = 'Most Ordered';
  const nextTags = featured
    ? Array.from(new Set([...existing, FEATURED_TAG]))
    : existing.filter((t) => t !== FEATURED_TAG);

  const { data, error } = await supabaseAdmin
    .from('menu_items')
    .update({ tags: nextTags })
    .eq('id', id)
    .select()
    .single();

  if (error) {
    logger.error('Failed to toggle featured item:', error);
    return { success: false, error: error.message };
  }

  revalidatePath('/admin/menu');
  revalidatePath('/');
  return { success: true, data };
}

type CategoryRow = { id: string; name: string; display_order: number | null; is_active: boolean | null; created_at?: string };

function validateCategoryName(name: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed) return { ok: false, error: 'Category name is required.' };
  if (trimmed.length > 60) return { ok: false, error: 'Category name must be 60 characters or fewer.' };
  return { ok: true, value: trimmed };
}

export async function createCategory(name: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  const check = validateCategoryName(name);
  if (!check.ok) return { success: false, error: check.error };

  const { data: existing, error: readError } = await supabaseAdmin
    .from('categories')
    .select('id, name, display_order');

  if (readError) {
    logger.error('Failed to read categories:', readError);
    return { success: false, error: readError.message };
  }

  const rows = (existing ?? []) as { name: string; display_order: number | null }[];
  if (rows.some((c) => c.name.toLowerCase() === check.value.toLowerCase())) {
    return { success: false, error: 'Category already exists.' };
  }

  const maxOrder = rows.reduce((max, c) => Math.max(max, c.display_order ?? 0), 0);

  const { data, error } = await supabaseAdmin
    .from('categories')
    .insert([{ name: check.value, display_order: maxOrder + 1, is_active: true }])
    .select()
    .single();

  if (error) {
    logger.error('Failed to create category:', error);
    return { success: false, error: error.message };
  }

  revalidatePath('/admin/menu');
  revalidatePath('/');
  return { success: true, data };
}

export async function updateCategory(id: string, name: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };
  if (!isValidUUID(id)) return { success: false, error: 'Invalid category ID' };

  const check = validateCategoryName(name);
  if (!check.ok) return { success: false, error: check.error };

  const { data: existing, error: readError } = await supabaseAdmin
    .from('categories')
    .select('id, name, display_order');

  if (readError) {
    logger.error('Failed to read categories:', readError);
    return { success: false, error: readError.message };
  }

  const rows = (existing ?? []) as { id: string; name: string }[];
  if (rows.some((c) => c.id !== id && c.name.toLowerCase() === check.value.toLowerCase())) {
    return { success: false, error: 'Category already exists.' };
  }

  const { data, error } = await supabaseAdmin
    .from('categories')
    .update({ name: check.value })
    .eq('id', id)
    .select()
    .single();

  if (error) {
    logger.error('Failed to rename category:', error);
    return { success: false, error: error.message };
  }

  revalidatePath('/admin/menu');
  revalidatePath('/');
  return { success: true, data };
}

export async function reorderCategory(id: string, direction: 'up' | 'down') {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };
  if (!id || typeof id !== 'string') return { success: false, error: 'Invalid category ID' };
  if (direction !== 'up' && direction !== 'down') return { success: false, error: 'Invalid direction' };

  const { data, error: readError } = await supabaseAdmin
    .from('categories')
    .select('id, name, display_order')
    .order('display_order', { ascending: true });

  if (readError) {
    logger.error('Failed to read categories:', readError);
    return { success: false, error: readError.message };
  }

  const rows = ((data ?? []) as { id: string; display_order: number | null }[]);
  const index = rows.findIndex((c) => c.id === id);
  if (index === -1) return { success: false, error: 'Category not found' };

  const swapIndex = direction === 'up' ? index - 1 : index + 1;
  if (swapIndex < 0 || swapIndex >= rows.length) return { success: true };

  const a = rows[index];
  const b = rows[swapIndex];
  const orderA = a.display_order ?? index + 1;
  const orderB = b.display_order ?? swapIndex + 1;

  const first = await supabaseAdmin.from('categories').update({ display_order: orderB }).eq('id', a.id);
  if (first.error) {
    logger.error('Failed to reorder category:', first.error);
    return { success: false, error: first.error.message };
  }
  const second = await supabaseAdmin.from('categories').update({ display_order: orderA }).eq('id', b.id);
  if (second.error) {
    logger.error('Failed to reorder category:', second.error);
    return { success: false, error: second.error.message };
  }

  revalidatePath('/admin/menu');
  revalidatePath('/');
  return { success: true };
}

export async function toggleCategoryActive(id: string, isActive: boolean) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };
  if (!isValidUUID(id)) return { success: false, error: 'Invalid category ID' };

  const { error } = await supabaseAdmin
    .from('categories')
    .update({ is_active: isActive })
    .eq('id', id);

  if (error) {
    logger.error('Failed to toggle category:', error);
    return { success: false, error: error.message };
  }

  revalidatePath('/admin/menu');
  revalidatePath('/');
  return { success: true };
}

export async function deleteCategory(id: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };
  if (!isValidUUID(id)) return { success: false, error: 'Invalid category ID' };

  const { error } = await supabaseAdmin
    .from('categories')
    .delete()
    .eq('id', id);

  if (error) {
    logger.error('Failed to delete category:', error);
    return { success: false, error: error.message };
  }

  revalidatePath('/admin/menu');
  revalidatePath('/');
  return { success: true };
}

export async function deleteMenuItem(id: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidMenuItemId(id)) return { success: false, error: 'Invalid menu item ID' };

  const { error } = await supabaseAdmin
    .from('menu_items')
    .update({ is_available: false })
    .eq('id', id);

  if (error) {
    logger.error('Failed to soft delete menu item:', error);
    return { success: false, error: error.message };
  }

  revalidatePath('/admin/menu');
  revalidatePath('/');
  return { success: true };
}

export async function uploadDishImage(formData: FormData) {
  try {
    const auth = await verifyAdminSession();
    if (!auth.success) return { success: false, error: auth.error };

    const file = formData.get('file') as File | null;
    if (!file || typeof file === 'string' || !file.arrayBuffer) {
      return { success: false, error: 'No file provided' };
    }

    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
    if (!file.type || !validTypes.includes(file.type)) {
      return { success: false, error: 'Invalid file type. Please upload an image (JPG, PNG, WebP).' };
    }

    if (file.size > 10 * 1024 * 1024) {
      return { success: false, error: 'Image too large. Max size is 10MB.' };
    }

    const fileNameVal = file.name || 'dish.jpg';
    const fileExt = fileNameVal.split('.').pop() || 'jpg';
    const fileName = `${Math.random().toString(36).substring(2)}-${Date.now()}.${fileExt}`;
    const filePath = `dishes/${fileName}`;

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const { error: uploadError } = await supabaseAdmin.storage
      .from('dish-images')
      .upload(filePath, buffer, {
        contentType: file.type,
        cacheControl: '3600',
        upsert: false
      });

    if (uploadError) {
      logger.error('Storage upload error:', uploadError);
      return { success: false, error: uploadError.message };
    }

    const { data: { publicUrl } } = supabaseAdmin.storage
      .from('dish-images')
      .getPublicUrl(filePath);

    return { success: true, url: publicUrl };
  } catch (err) {
    const error = err as Error;
    logger.error('Unexpected upload error:', error);
    return { success: false, error: error.message || 'An unexpected error occurred during upload' };
  }
}

export async function getAdminOrderById(orderId: string): Promise<OrderRecord | null> {
  const auth = await verifyAdminSession();
  if (!auth.success) return null;
  if (!isValidUUID(orderId)) return null;

  const { data, error } = await supabaseAdmin
    .from('orders')
    .select('*')
    .eq('id', orderId)
    .single();

  if (error || !data) return null;
  return toOrderRecord(data as OrderRow);
}

export async function getTodayCancelledOrders(): Promise<OrderRow[]> {
  const auth = await verifyAdminSession();
  if (!auth.success) return [];

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const { data, error } = await supabaseAdmin
    .from('orders')
    .select('id, friendly_id, customer_name, customer_phone, order_status, cancelled_by, cancel_reason, customer_help_message, created_at')
    .eq('order_status', 'cancelled')
    .gte('created_at', startOfToday.toISOString())
    .order('created_at', { ascending: false });

  if (error || !data) return [];
  return data as OrderRow[];
}

