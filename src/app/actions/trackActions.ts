"use server";

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { verifyCustomerSession } from '@/lib/auth';
import type { OrderRecord, OrderSummary, OrderRow } from '@/types/orders';
import { toOrderRecord, toOrderSummary } from '@/types/orders';
import { isValidUUID } from '@/lib/validation';
import { customerSessionAllowsOrder } from '@/lib/customerSession';
import { logger } from '@/lib/logger';
import { rateLimit } from '@/lib/rateLimit';
import { CANCEL_FREE_WINDOW_SECONDS, computeCancellationRefund, resolveCancelStage, type CancelRefundPreview } from '@/lib/cancellation';
import { loadCancellationFee } from '@/lib/orderSettings';
import { loadRazorpayClient } from '@/lib/refundExecution';
import { resolveStageRefundAmountPaise } from '@/lib/refundAmount';
import { round2 } from '@/lib/billMath';
import { headers } from 'next/headers';
import { getClientIp } from '@/lib/clientIp';
import { decryptDeliveryCode } from '@/lib/deliveryCode';

// BUG-064 follow-up: rate limits are scoped per (client, order) so independent
// viewers of one shared tracking link never starve each other. The legacy
// per-order reader keeps its own distinct bucket.
const UNIFIED_READ_LIMIT = 40;
const LEGACY_READ_LIMIT = 20;

async function clientKey(): Promise<string> {
  try {
    const h = await headers();
    return getClientIp(h);
  } catch {
    // No request scope (e.g. direct invocation in tests): fall back to a
    // shared per-order bucket rather than failing.
    return 'unknown';
  }
}

/** Parse a timestamp to ISO, or null when absent/malformed (never throws). */
function safeIso(ts: unknown): string | null {
  if (typeof ts !== 'string' || ts.length === 0) return null;
  const ms = new Date(ts).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Authoritative "now" from the DB clock �?" the same clock that stamps
 * riders.location_updated_at �?" so writer and reader can never disagree.
 * Falls back to the app clock if the db_now() function is unavailable.
 */
async function dbServerNow(): Promise<string> {
  try {
    const { data, error } = await supabaseAdmin.rpc('db_now');
    if (!error && data) return safeIso(data) ?? new Date().toISOString();
    if (error) logger.warn('db_now() unavailable, falling back to app clock:', error.message);
  } catch (err) {
    logger.warn('db_now() call failed, falling back to app clock:', err);
  }
  return new Date().toISOString();
}

const CANCELLABLE_STATUSES = [
  'created',
  'confirmed',
  'preparing',
  'ready',
  'out_for_delivery',
];

interface ProviderPaymentSnapshot {
  amountPaise: number;
  alreadyRefundedPaise: number;
  feePaise: number;
}

/**
 * Provider fee and captured totals for the pre-cancel display. A missing or
 * unreachable provider counts as a zero fee, so the preview falls back to the
 * gross amount instead of inventing a deduction.
 */
async function loadProviderPaymentSnapshot(order: OrderRecord): Promise<ProviderPaymentSnapshot | null> {
  if (!order.razorpay_payment_id) return null;
  try {
    const razorpay = await loadRazorpayClient(order.restaurant_id ?? null);
    if (!razorpay) return null;
    const payment = (await razorpay.payments.fetch(order.razorpay_payment_id)) as {
      amount?: number | string | null;
      amount_refunded?: number | string | null;
      fee?: number | string | null;
    };
    const amountPaise = Number(payment.amount);
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) return null;
    const alreadyRefundedPaise = Number(payment.amount_refunded ?? 0);
    const rawFee = Number(payment.fee ?? 0);
    return {
      amountPaise,
      alreadyRefundedPaise: Number.isFinite(alreadyRefundedPaise) ? Math.max(0, alreadyRefundedPaise) : 0,
      feePaise: Number.isFinite(rawFee) && rawFee > 0 ? Math.round(rawFee) : 0,
    };
  } catch (err) {
    logger.warn('[getCancelPreview] provider payment unavailable — showing gross refund:', err);
    return null;
  }
}

/**
 * Server-computed, display-ready refund breakdown for the cancel confirm panel.
 * Uses the same stage + bill math as cancelOrder, so the amount the customer is
 * shown before confirming is the amount the server will actually queue.
 *
 * The gateway fee is shown here for transparency only; execution deducts it and
 * the stored cancellation amount stays gross (never net it into the DB).
 */
async function buildCancelPreview(
  order: OrderRecord,
  nowIso: string
): Promise<CancelRefundPreview | null> {
  if (!CANCELLABLE_STATUSES.includes(order.order_status ?? '')) return null;
  if (order.payment_method !== 'online') return null;

  const nowMs = new Date(nowIso).getTime();
  const stage = resolveCancelStage(
    {
      orderStatus: order.order_status,
      riderId: order.rider_id ?? null,
      createdAt: order.created_at ?? null,
      paidAt: order.paid_at ?? null,
      paymentMethod: order.payment_method ?? null,
    },
    Number.isFinite(nowMs) ? nowMs : Date.now()
  );

  const cancellationFee = stage >= 1 ? await loadCancellationFee() : 0;

  const storedTaxAmount = Number(order.tax_amount ?? 0);
  const storedTaxRate = Number(order.tax_rate ?? 0);

  let taxMode: 'exclusive' | 'inclusive' = 'exclusive';
  let taxEnabled = false;
  let gstRate = 0;

  if (storedTaxAmount > 0) {
    taxMode = 'exclusive';
    taxEnabled = true;
    gstRate = storedTaxRate > 0 ? storedTaxRate : 5;
  } else if (order.tax_amount != null) {
    // Explicit zero tax stamped at checkout (tax was off): never show a GST line.
    taxMode = 'exclusive';
    taxEnabled = false;
    gstRate = 0;
  } else {
    taxMode = 'inclusive';
    if (order.restaurant_id) {
      const { data: profile } = await supabaseAdmin
        .from('restaurant_profile')
        .select('tax_enabled, gst_rate')
        .eq('restaurant_id', order.restaurant_id)
        .maybeSingle();
      taxEnabled = Boolean((profile as { tax_enabled?: boolean | null } | null)?.tax_enabled);
      gstRate = taxEnabled
        ? Number((profile as { gst_rate?: number | null } | null)?.gst_rate ?? 0) || 5
        : 0;
    }
  }

  const itemsSubtotal = round2(
    (order.items ?? []).reduce(
      (sum, item) => sum + Number(item?.price ?? 0) * Number(item?.quantity ?? 0),
      0
    )
  );
  const discountAmount = round2(Number(order.discount_amount ?? 0));
  const deliveryFee = round2(Number(order.delivery_fee ?? 0));
  const totalAmount = round2(Number(order.total_amount ?? 0));

  const refund = computeCancellationRefund({
    stage,
    itemsSubtotal,
    discountAmount,
    deliveryFee,
    totalAmount,
    taxEnabled,
    gstRate,
    taxMode,
    fee: cancellationFee,
  });

  // Gateway fee applies from stage 1 onward. It is read from the provider for
  // display only — the stored entitlement above stays gross and execution is
  // the single place the fee is deducted from the actual refund.
  let refundAmount = refund.refundAmount;
  let gatewayFee = 0;
  const paymentCaptured =
    order.payment_status === 'paid' || order.payment_status === 'requires_refund';
  if (stage >= 1 && paymentCaptured) {
    const snapshot = await loadProviderPaymentSnapshot(order);
    if (snapshot) {
      gatewayFee = snapshot.feePaise / 100;
      refundAmount =
        resolveStageRefundAmountPaise({
          storedRefundRupees: refund.refundAmount,
          paymentAmountPaise: snapshot.amountPaise,
          alreadyRefundedPaise: snapshot.alreadyRefundedPaise,
          providerFeePaise: snapshot.feePaise,
          cancellationStage: stage,
          paymentMethod: order.payment_method,
        }) / 100;
    }
  }

  return {
    stage,
    refundAmount,
    keptDeliveryFee: refund.keptDeliveryFee,
    foodGst: taxEnabled ? refund.foodGst : 0,
    cancellationFee: refund.cancellationFee,
    totalAmount,
    gatewayFee,
    itemsSubtotal,
    discountAmount,
    deliveryFee,
    taxEnabled,
    taxRate: taxEnabled ? gstRate : 0,
  };
}

export type CancelPreviewResult =
  | { success: true; data: CancelRefundPreview | null }
  | { success: false; error: string };

/** V-3/V-5: preview fetched on demand (page load + panel open), never per poll. */
export async function getCancelPreview(orderId: string): Promise<CancelPreviewResult> {
  if (!isValidUUID(orderId)) return { success: false, error: 'Invalid order ID' };

  const auth = await verifyCustomerSession();
  if (!auth.success || !auth.session || !(auth.session.orderIds ?? []).includes(orderId)) {
    return { success: false, error: 'Order not found' };
  }

  const limitResult = rateLimit(`cancel_preview_${await clientKey()}_${orderId}`, LEGACY_READ_LIMIT);
  if (!limitResult.allowed) return { success: false, error: 'Too many requests' };

  try {
    const { data: orderRow, error } = await supabaseAdmin
      .from('orders')
      .select('id, items, total_amount, payment_method, payment_status, order_status, rider_id, created_at, paid_at, delivery_fee, discount_amount, restaurant_id, tax_amount, tax_rate, razorpay_payment_id')
      .eq('id', orderId)
      .single();
    if (error || !orderRow) return { success: false, error: 'Order not found' };

    const preview = await buildCancelPreview(toOrderRecord(orderRow as OrderRow), new Date().toISOString());
    return { success: true, data: preview };
  } catch (err) {
    logger.error('[getCancelPreview] failed:', err);
    return { success: false, error: 'Failed to load cancel preview' };
  }
}

export async function getOrdersByPhone(phone: string): Promise<OrderSummary[]> {
  const auth = await verifyCustomerSession();
  // VC-2.5: the signed orderIds are the capability. A session whose phone was
  // proven is still pinned to that phone; guest sessions (phone: '') may list
  // the orders they placed, and the DB query below also pins customer_phone.
  if (!auth.success || !auth.session) {
    return [];
  }
  if (auth.session.phoneVerified && auth.session.phone !== phone) {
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

export async function getRecentOrdersForSession(): Promise<OrderSummary[]> {
  const auth = await verifyCustomerSession();
  if (!auth.success || !auth.session) return [];
  if (auth.session.orderIds.length === 0) return [];

  try {
    const { data, error } = await supabaseAdmin
      .from('orders')
      .select('id, friendly_id, order_status, total_amount, created_at, items')
      .in('id', auth.session.orderIds)
      .order('created_at', { ascending: false })
      .limit(10);

    if (error) {
      logger.error('Error fetching orders:', error);
      return [];
    }

    const activeStatuses = ['confirmed', 'preparing', 'ready', 'out_for_delivery', 'created'];

    return (data ?? []).map(toOrderSummary).sort((a, b) => {
      const isAActive = activeStatuses.includes(a.order_status || '');
      const isBActive = activeStatuses.includes(b.order_status || '');
      if (isAActive && !isBActive) return -1;
      if (!isAActive && isBActive) return 1;
      return 0;
    });
  } catch (err) {
    logger.error('Error fetching orders:', err);
    return [];
  }
}

export type OrderLookupResult =
  | { success: true; order: OrderRecord }
  | { success: false; reason: 'not_found' | 'server_error' };

/**
 * P2: the order UUID is not a bearer credential. A request must carry a
 * customer_session whose signed orderIds include this order (and whose proven
 * phone matches, when present). Unauthorized callers get the same not_found
 * response as a missing order, with zero PII.
 */
export async function getOrderById(id: string): Promise<OrderLookupResult> {
  if (!isValidUUID(id)) {
    return { success: false, reason: 'not_found' };
  }

  const auth = await verifyCustomerSession();
  if (!auth.success || !auth.session || !(auth.session.orderIds ?? []).includes(id)) {
    return { success: false, reason: 'not_found' };
  }

  const limitResult = rateLimit(`order_read_${await clientKey()}_${id}`, LEGACY_READ_LIMIT);
  if (!limitResult.allowed) {
    return { success: false, reason: 'server_error' };
  }

  const { data, error } = await supabaseAdmin
    .from('orders')
    .select('id, friendly_id, customer_name, customer_phone, delivery_address, items, total_amount, payment_method, payment_status, order_status, lat, lng, distance_km, duration_seconds, eta_minutes, created_at, accepted_at, prep_deadline, food_ready_at, rider_id, rider_phone, rider_accepted_at, rider_started_at, delivered_at, cancelled_by, cancel_reason, customer_help_message, refund_status, tracking_url, latest_lat, latest_lng, delivery_fee, discount_amount, rapido_booked_at, route_polyline, tax_amount, tax_rate')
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

  if (!customerSessionAllowsOrder(auth.session, id, data.customer_phone)) {
    return { success: false, reason: 'not_found' };
  }

  return { success: true, order: toOrderRecord(data as OrderRow) };
}

export async function getServerNow(): Promise<string> {
  return new Date().toISOString();
}

export type RiderLocationResult =
  | {
      success: true;
      riderId: string;
      location: { lat: number; lng: number } | null;
      /** ISO write-time of the rider's newest fix; null when no timestamp. */
      locationTs: string | null;
    }
  | {
      success: false;
      error?: string;
    };

export async function getRiderLocationForOrder(
  orderId: string
): Promise<RiderLocationResult | null> {
  if (!isValidUUID(orderId)) return null;

  const auth = await verifyCustomerSession();
  if (!auth.success || !auth.session || !(auth.session.orderIds ?? []).includes(orderId)) {
    return null;
  }

  const limitResult = rateLimit(`rider_location_read_${orderId}`, LEGACY_READ_LIMIT);
  if (!limitResult.allowed) {
    return { success: false, error: 'Too many requests' };
  }

  const { data: order } = await supabaseAdmin
    .from('orders')
    .select('rider_id, customer_phone, order_status')
    .eq('id', orderId)
    .single();

  if (!order?.rider_id) return null;
  if (!customerSessionAllowsOrder(auth.session, orderId, order.customer_phone)) return null;
  const status = (order as { order_status?: string | null }).order_status;
  if (status === 'delivered' || status === 'cancelled') return null;

  const { data: rider } = await supabaseAdmin
    .from('riders')
    .select('current_location, location_updated_at')
    .eq('id', order.rider_id)
    .single();

  const rawTs = (rider as { location_updated_at?: string | null })?.location_updated_at;
  const locationTs = safeIso(rawTs);

  return {
    success: true,
    riderId: order.rider_id,
    location: (rider?.current_location as { lat: number; lng: number }) || null,
    locationTs,
  };
}

function formatRiderDisplayName(fullName?: string | null): string | null {
  if (!fullName || typeof fullName !== 'string') return null;
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[1][0].toUpperCase()}.`;
}

export type OrderTrackingDataResult =
  | {
      success: true;
      order: OrderRecord;
      serverNow: string;
      riderLocation: RiderLocationResult | null;
      /** Formatted rider display name ("Ravi K.") when assigned. */
      riderName?: string | null;
      /** Env-derived free-cancel window (seconds) so the UI countdown matches the server. */
      freeWindowSeconds: number;
      deliveryCode: string | null;
      viewer: 'session' | 'link';
    }
  | {
      success: false;
      reason: 'not_found' | 'server_error' | 'rate_limited';
    };

/**
 * Unified tracking reader (IB5).
 * Fetches order record, fresh DB-clock serverNow, and assigned rider location in
 * a single RPC chain, rate-limited to 40/min per (client, order) so independent
 * viewers of a shared link never starve each other.
 *
 * Supports authorized customer session OR valid signed tracking token bound to orderId.
 */
export async function getOrderTrackingData(
  orderId: string,
  trackingToken?: string
): Promise<OrderTrackingDataResult> {
  if (!isValidUUID(orderId)) {
    return { success: false, reason: 'not_found' };
  }

  let viewer: 'session' | 'link' = 'session';
  const auth = await verifyCustomerSession();
  const sessionAllowed =
    auth.success &&
    auth.session &&
    (auth.session.orderIds ?? []).includes(orderId);

  if (!sessionAllowed) {
    if (!trackingToken) {
      return { success: false, reason: 'not_found' };
    }
    const { verifyTrackingToken } = await import('@/lib/trackingToken');
    const tokenRes = await verifyTrackingToken(trackingToken);
    if (!tokenRes.valid || tokenRes.orderId !== orderId) {
      return { success: false, reason: 'not_found' };
    }
    viewer = 'link';
  }

  const limitResult = rateLimit(
    `order_tracking_read_${await clientKey()}_${orderId}`,
    UNIFIED_READ_LIMIT
  );
  if (!limitResult.allowed) {
    return { success: false, reason: 'rate_limited' };
  }

  const { data: orderRow, error: orderErr } = await supabaseAdmin
    .from('orders')
    .select('id, friendly_id, customer_name, customer_phone, delivery_address, items, total_amount, payment_method, payment_status, order_status, lat, lng, distance_km, duration_seconds, eta_minutes, created_at, paid_at, accepted_at, prep_deadline, food_ready_at, rider_id, rider_phone, rider_accepted_at, rider_started_at, delivered_at, cancelled_by, cancel_reason, customer_help_message, refund_status, cancellation_stage, cancellation_refund_amount, tracking_url, latest_lat, latest_lng, delivery_fee, discount_amount, rapido_booked_at, route_polyline, restaurant_id, tax_amount, tax_rate, delivery_code_required, delivery_code_encrypted, delivery_code_verified_at')
    .eq('id', orderId)
    .single();

  if (orderErr) {
    if (orderErr.code === 'PGRST116') {
      return { success: false, reason: 'not_found' };
    }
    logger.error('Error fetching order for tracking:', orderErr);
    return { success: false, reason: 'server_error' };
  }

  if (viewer === 'session') {
    if (!customerSessionAllowsOrder(auth.session!, orderId, orderRow.customer_phone)) {
      return { success: false, reason: 'not_found' };
    }
  }

  const canRevealDeliveryCode =
    Boolean(orderRow.delivery_code_required) &&
    orderRow.order_status === 'out_for_delivery' &&
    !orderRow.delivery_code_verified_at;
  const deliveryCode = canRevealDeliveryCode
    ? decryptDeliveryCode(orderRow.delivery_code_encrypted)
    : null;

  const rawRow = { ...(orderRow as unknown as Record<string, unknown>) };
  delete rawRow.delivery_code_hash;
  delete rawRow.delivery_code_encrypted;
  delete rawRow.delivery_code_attempts;
  delete rawRow.delivery_code_locked_until;
  delete rawRow.delivery_code_verified_at;

  const orderRecord = toOrderRecord(rawRow as unknown as OrderRow);
  const serverNow = await dbServerNow();

  let riderLocation: RiderLocationResult | null = null;
  let riderName: string | null = null;
  if (orderRecord.rider_id) {
    const { data: rider } = await supabaseAdmin
      .from('riders')
      .select('name, current_location, location_updated_at')
      .eq('id', orderRecord.rider_id)
      .single();

    const r = rider as {
      name?: string | null;
      current_location?: { lat: number; lng: number } | null;
      location_updated_at?: string | null;
    } | null;

    riderName = formatRiderDisplayName(r?.name);

    if (orderRecord.order_status !== 'delivered' && orderRecord.order_status !== 'cancelled') {
      const locationTs = safeIso(r?.location_updated_at);
      riderLocation = {
        success: true,
        riderId: orderRecord.rider_id,
        location: r?.current_location || null,
        locationTs,
      };
    }
  }

  return {
    success: true,
    order: orderRecord,
    serverNow,
    riderLocation,
    riderName,
    freeWindowSeconds: CANCEL_FREE_WINDOW_SECONDS,
    deliveryCode,
    viewer,
  };
}

/**
 * Returns a signed 30-day tracking URL for an order.
 * Session-only: only the paying customer with the order in session can mint the link.
 */
export async function getTrackingLink(
  orderId: string
): Promise<{ success: true; url: string } | { success: false; error: string }> {
  if (!isValidUUID(orderId)) {
    return { success: false, error: 'Invalid order ID' };
  }
  const auth = await verifyCustomerSession();
  if (!auth.success || !auth.session || !(auth.session.orderIds ?? []).includes(orderId)) {
    return { success: false, error: 'Unauthorized' };
  }
  const { buildTrackingUrl, signTrackingToken } = await import('@/lib/trackingToken');
  let url = await buildTrackingUrl(orderId);
  if (!url) {
    try {
      const h = await headers();
      const host = h.get('x-forwarded-host') || h.get('host');
      if (host) {
        const proto = h.get('x-forwarded-proto') || (host.includes('localhost') ? 'http' : 'https');
        const token = await signTrackingToken(orderId);
        url = `${proto}://${host}/t/${token}`;
      }
    } catch {
      // ignore
    }
  }
  if (!url) {
    return { success: false, error: 'Tracking URL is not configured' };
  }
  return { success: true, url };
}
