"use server";

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { verifyCustomerSession } from '@/lib/auth';
import type { OrderRecord, OrderSummary, OrderRow } from '@/types/orders';
import { toOrderRecord, toOrderSummary } from '@/types/orders';
import { isValidUUID } from '@/lib/validation';
import { logger } from '@/lib/logger';

export async function getOrdersByPhone(phone: string): Promise<OrderSummary[]> {
  const auth = await verifyCustomerSession();
  if (!auth.success || !auth.session || auth.session.phone !== phone) {
    return [];
  }

  // BUG-048: an empty orderIds list must early-return rather than querying a
  // phantom zero-UUID sentinel row.
  if (auth.session.orderIds.length === 0) {
    return [];
  }

  const { data, error } = await supabaseAdmin
    .from('orders')
    .select(`
      id,
      friendly_id,
      order_status,
      total_amount,
      created_at,
      items
    `)
    .eq('customer_phone', phone)
    .in('id', auth.session.orderIds)
    .order('created_at', { ascending: false })
    .limit(3);

  if (error) {
    logger.error('Error fetching orders:', error);
    return [];
  }

  // Sort: Active first (preparing, ready, out_for_delivery, created)
  const activeStatuses = ['confirmed', 'preparing', 'ready', 'out_for_delivery', 'created'];
  
  return data.map(toOrderSummary).sort((a, b) => {
    const isAActive = activeStatuses.includes(a.order_status || '');
    const isBActive = activeStatuses.includes(b.order_status || '');
    
    if (isAActive && !isBActive) return -1;
    if (!isAActive && isBActive) return 1;
    return 0; // Maintain created_at order if both are same category
  });
}

export type OrderLookupResult =
  | { success: true; order: OrderRecord }
  | { success: false; reason: 'not_found' | 'server_error' };

/**
 * Bearer-capability lookup: the unguessable order UUID is the access credential
 * for the per-order tracking page, so no customer_session is required. The
 * session cookie stays an optional enhancement (see getOrdersByPhone).
 * Fails explicitly instead of a silent null so the page can tell "no such
 * order" apart from a backend error.
 */
export async function getOrderById(id: string): Promise<OrderLookupResult> {
  if (!isValidUUID(id)) {
    return { success: false, reason: 'not_found' };
  }

  const { data, error } = await supabaseAdmin
    .from('orders')
    .select('id, friendly_id, customer_name, customer_phone, delivery_address, items, total_amount, payment_method, payment_status, order_status, lat, lng, distance_km, duration_seconds, eta_minutes, created_at, accepted_at, prep_deadline, food_ready_at, rider_id, rider_phone, rider_accepted_at, rider_started_at, delivered_at, cancelled_by, cancel_reason, customer_help_message, refund_status, tracking_url, latest_lat, latest_lng, delivery_fee, discount_amount, rapido_booked_at')
    .eq('id', id)
    .single();

  if (error) {
    // PGRST116 = "0 rows" from .single(): a valid UUID that matches no order.
    if (error.code === 'PGRST116') {
      return { success: false, reason: 'not_found' };
    }
    logger.error('Error fetching order:', error);
    return { success: false, reason: 'server_error' };
  }

  return { success: true, order: toOrderRecord(data as OrderRow) };
}

export async function getServerNow(): Promise<string> {
  return new Date().toISOString();
}

export type RiderLocationResult = {
  riderId: string;
  location: { lat: number; lng: number } | null;
  /** ISO write-time of the rider's newest history row; null when no history. */
  locationTs: string | null;
};

export async function getRiderLocationForOrder(
  orderId: string
): Promise<RiderLocationResult | null> {
  if (!isValidUUID(orderId)) return null;

  const { data: order } = await supabaseAdmin
    .from('orders')
    .select('rider_id')
    .eq('id', orderId)
    .single();

  if (!order?.rider_id) return null;

  const { data: rider } = await supabaseAdmin
    .from('riders')
    .select('current_location')
    .eq('id', order.rider_id)
    .single();

  const { data: latestFix } = await supabaseAdmin
    .from('rider_locations')
    .select('created_at')
    .eq('rider_id', order.rider_id)
    .order('created_at', { ascending: false })
    .limit(1);

  return {
    riderId: order.rider_id,
    location: (rider?.current_location as { lat: number; lng: number }) || null,
    locationTs: latestFix?.[0]?.created_at ?? null,
  };
}
