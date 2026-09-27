'use server';

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { verifyAdminSession } from '@/lib/auth';
import { getGoogleMapsRouteData, getGoogleMapsTripRouteData } from './distanceActions';
import { calculateETA } from '@/lib/distance';
import {
  calculateEarningBreakdown,
  calculateNightlyBonus,
  calculateRiderEarning,
} from '@/lib/pricing';
import {
  angularDiffDeg,
  bearingDeg,
  findLostBatchPairs,
  getBatchRecommendation,
  haversineKm,
  isBatchable,
  isHeldPairBatchable,
  meetsDetourGuard,
  suggestStops,
  type BatchableOrder,
  type BatchableRider,
  type LatLng,
} from '@/lib/batch';
import { randomUUID } from 'crypto';
import { revalidatePath } from 'next/cache';
import { priceTrip } from '@/lib/batchPricing';
import { getRestoCoordinates, isValidUUID } from '@/lib/validation';
import { sanitizeOrderSearchQuery, buildOrderSearchOrClause } from '@/lib/orderSearch';
import { logger } from '@/lib/logger';
import { Database } from '@/types/database.types';

/**
 * Razorpay is loaded lazily because @/lib/razorpay throws at module scope when
 * keys are absent. A static import would take down every export in this file —
 * the entire owner dashboard — on a deployment with no payment keys configured.
 */
type RazorpayClient = typeof import('@/lib/razorpay')['razorpay'];

async function loadRazorpay(): Promise<RazorpayClient | null> {
  try {
    const mod = await import('@/lib/razorpay');
    return mod.razorpay;
  } catch (err) {
    logger.error('[ownerActions] Razorpay is not configured:', err);
    return null;
  }
}


export async function getRestaurantSettings() {
  const { data, error } = await supabaseAdmin
    .from('restaurant_settings')
    .select('*')
    .eq('id', 1)
    .single();

  if (error) {
    logger.error('Failed to fetch restaurant settings:', error);
    return { success: false, error: 'Database unreachable' };
  }

  return { success: true, data };
}

export async function toggleOnlineStatus(online: boolean) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  const { data, error } = await supabaseAdmin
    .from('restaurant_settings')
    .update({ online_status: online, updated_at: new Date().toISOString() })
    .eq('id', 1)
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath('/');
  revalidatePath('/checkout');
  revalidatePath('/admin/orders');
  revalidatePath('/admin/reports');
  return { success: true, data };
}

export async function acceptOrder(orderId: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidUUID(orderId)) {
    return { success: false, error: 'Invalid order ID' };
  }

  // Fetch order
  const { data: order, error: fetchError } = await supabaseAdmin
    .from('orders')
    .select('id, order_status, lat, lng, total_amount, distance_km, duration_seconds')
    .eq('id', orderId)
    .single();

  if (fetchError || !order) return { success: false, error: 'Order not found' };
  if (order.order_status !== 'confirmed') {
    return { success: false, error: 'Can only accept confirmed orders' };
  }

  // Fetch prep time setting
  const { data: settings } = await supabaseAdmin
    .from('restaurant_settings')
    .select('prep_time_minutes')
    .eq('id', 1)
    .single();

  const prepTimeMinutes = settings?.prep_time_minutes || 20;
  const now = new Date();
  const prepDeadline = new Date(now.getTime() + prepTimeMinutes * 60 * 1000);

  // Calculate distance/ETA for riders
  let distanceKm: number | null = order.distance_km;
  let durationSeconds: number | null = order.duration_seconds;

  if ((distanceKm === null || durationSeconds === null) && order.lat != null && order.lng != null) {
    const { lat: restoLat, lng: restoLng } = getRestoCoordinates();
    const routeData = await getGoogleMapsRouteData(restoLat, restoLng, order.lat, order.lng);
    if (routeData) {
      distanceKm = routeData.distanceKm;
      durationSeconds = routeData.durationSeconds;
    }
  }

  // BUG-031: never accept blind — without a distance the rider payout and
  // delivery radius checks are meaningless. Owner retries once routing works.
  if ((distanceKm === null || durationSeconds === null) && order.lat != null && order.lng != null) {
    return { success: false, error: 'Could not determine delivery distance — refresh and try again' };
  }

  const { data: updated, error: updateError } = await supabaseAdmin
    .from('orders')
    .update({
      order_status: 'preparing',
      accepted_at: now.toISOString(),
      prep_deadline: prepDeadline.toISOString(),
      distance_km: distanceKm,
      duration_seconds: durationSeconds,
      eta_minutes: durationSeconds ? calculateETA(durationSeconds, prepTimeMinutes) : null,
    })
    .eq('id', orderId)
    .eq('order_status', 'confirmed')
    .select()
    .single();

  if (updateError) return { success: false, error: updateError.message };
  if (!updated) return { success: false, error: 'Order state changed — refresh and try again' };

  revalidatePath('/admin/orders');
  revalidatePath('/admin/reports');
  revalidatePath(`/track/order/${orderId}`);
  return { success: true, data: updated };
}

export async function markFoodReady(orderId: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidUUID(orderId)) {
    return { success: false, error: 'Invalid order ID' };
  }

  const { data: order, error: fetchError } = await supabaseAdmin
    .from('orders')
    .select('id, order_status')
    .eq('id', orderId)
    .single();

  if (fetchError || !order) return { success: false, error: 'Order not found' };
  if (order.order_status !== 'preparing') {
    return { success: false, error: 'Can only mark preparing orders as ready' };
  }

  const { data: updated, error: updateError } = await supabaseAdmin
    .from('orders')
    .update({
      order_status: 'ready',
      food_ready_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .eq('order_status', 'preparing')
    .select()
    .single();

  if (updateError) return { success: false, error: updateError.message };
  if (!updated) {
    return { success: false, error: 'Order is no longer in preparing status' };
  }

  revalidatePath('/admin/orders');
  revalidatePath('/admin/reports');
  revalidatePath(`/track/order/${orderId}`);
  return { success: true, data: updated };
}

export async function dispatchOrder(orderId: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidUUID(orderId)) {
    return { success: false, error: 'Invalid order ID' };
  }

  const { data: order, error: fetchError } = await supabaseAdmin
    .from('orders')
    .select('id, order_status, rider_id, batch_id, lat, lng, duration_seconds')
    .eq('id', orderId)
    .single();

  if (fetchError || !order) return { success: false, error: 'Order not found' };
  if (order.order_status !== 'ready') {
    return { success: false, error: 'Can only dispatch ready orders' };
  }

  if (!order.rider_id) {
    return { success: false, error: 'Cannot dispatch without a rider. Assign a rider first.' };
  }

  // Batch-aware branch (§9.1): both stops ride one trip, so they dispatch
  // together. Pre-checks run BEFORE any write so a failed sibling never leaves
  // a half-dispatched trip. E4: rider online/active is re-checked here.
  let siblingId: string | null = null;
  if (order.batch_id) {
    const { data: rider } = await supabaseAdmin
      .from('riders')
      .select('name, is_online, is_active')
      .eq('id', order.rider_id)
      .single();

    if (!rider || rider.is_online !== true || rider.is_active === false) {
      // Structured refusal (not just a string): the owner UI renders an
      // inline offline chip from `code` instead of a generic alert.
      return {
        success: false,
        error: 'Rider is offline or inactive — trip not dispatched',
        code: 'RIDER_OFFLINE',
        riderName: rider?.name || null,
      };
    }

    const { data: sibling } = await supabaseAdmin
      .from('orders')
      .select('id, order_status')
      .eq('batch_id', order.batch_id)
      .neq('id', orderId)
      .single();

    if (!sibling || sibling.order_status !== 'ready') {
      return { success: false, error: 'Batch sibling is not ready — trip not dispatched' };
    }
    siblingId = sibling.id;
  }

  const updateData: Database['public']['Tables']['orders']['Update'] = {
    manual_dispatch: true,
    order_status: 'out_for_delivery',
    rider_started_at: new Date().toISOString(),
  };

  const { data: updated, error: updateError } = await supabaseAdmin
    .from('orders')
    .update(updateData)
    .eq('id', orderId)
    .eq('order_status', 'ready')
    .select()
    .single();

  if (updateError) return { success: false, error: updateError.message };

  // Batch-aware branch (cont.): move the sibling stop with it — same
  // out_for_delivery + manual_dispatch, so the rider's two cards never desync.
  // BUG-015: the sibling write is verified (0-rows detectable via .single())
  // and a failure triggers a compensating revert of the main order — a batch
  // is never left half-dispatched.
  if (siblingId) {
    const { data: siblingUpdated, error: siblingError } = await supabaseAdmin
      .from('orders')
      .update({
        manual_dispatch: true,
        order_status: 'out_for_delivery',
        rider_started_at: new Date().toISOString(),
      })
      .eq('id', siblingId)
      .eq('order_status', 'ready')
      .select('id')
      .single();

    if (siblingError || !siblingUpdated) {
      logger.error(
        `[BUG-015] Batch sibling dispatch failed (order ${orderId}, sibling ${siblingId}):`,
        siblingError,
      );
      const { error: revertError } = await supabaseAdmin
        .from('orders')
        .update({
          order_status: 'ready',
          manual_dispatch: false,
          rider_started_at: null,
        })
        .eq('id', orderId)
        .eq('order_status', 'out_for_delivery');

      if (revertError) {
        logger.error(
          `[BUG-015] CRITICAL: rollback failed — order ${orderId} may be half-dispatched:`,
          revertError,
        );
      }
      return {
        success: false,
        error: 'Batch dispatch failed — rolled back; trip not dispatched',
      };
    }

    revalidatePath(`/track/order/${siblingId}`);
  }

  revalidatePath('/admin/orders');
  revalidatePath('/admin/reports');
  revalidatePath(`/track/order/${orderId}`);
  return { success: true, data: updated };
}

export interface BatchRecommendationResult {
  kind: 'combine';
  orderBId: string;
  riderId: string;
  riderName: string;
  orderAId: string;
  angularDiffDeg: number;
  tripKm: number;
  ownerSaving: number;
}

interface BatchOrderRow {
  id: string;
  order_status: string | null;
  rider_id: string | null;
  batch_id: string | null;
  lat: number | null;
  lng: number | null;
  distance_km: number | null;
  rider_accepted_at: string | null;
  food_ready_at: string | null;
}

const BATCH_ORDER_COLS =
  'id, order_status, rider_id, batch_id, lat, lng, distance_km, rider_accepted_at, food_ready_at';

function toBatchableOrder(row: BatchOrderRow): BatchableOrder {
  return {
    id: row.id,
    order_status: row.order_status,
    rider_id: row.rider_id,
    batch_id: row.batch_id,
    lat: row.lat,
    lng: row.lng,
    distance_km: row.distance_km,
    rider_accepted_at: row.rider_accepted_at,
    food_ready_at: row.food_ready_at,
  };
}

function parseLatLng(value: unknown): LatLng | null {
  if (typeof value !== 'object' || value === null) return null;
  const loc = value as { lat?: unknown; lng?: unknown };
  if (typeof loc.lat !== 'number' || typeof loc.lng !== 'number') return null;
  return { lat: loc.lat, lng: loc.lng };
}

function stopLatLngOrNull(order: BatchableOrder): LatLng | null {
  if (order.lat === null || order.lng === null) return null;
  return { lat: order.lat, lng: order.lng };
}

/**
 * Phase 2 (batch delivery): suggest owner-confirmed combines.
 * For every `ready` + unassigned order (B-candidate), finds the best rider-held
 * anchor (A ∈ {preparing, ready}) via the batch engine. Advisory only —
 * combineAndDispatch re-validates everything server-side. Spec: batch_todo.md §9.1.
 */
export async function getBatchRecommendations(): Promise<{
  success: boolean;
  data?: BatchRecommendationResult[];
  error?: string;
}> {
  try {
    const auth = await verifyAdminSession();
    if (!auth.success) return { success: false, error: auth.error };

    let resto: LatLng;
    try {
      resto = getRestoCoordinates();
    } catch {
      return { success: false, error: 'Restaurant location is not configured' };
    }

    const { data: candidates, error: candError } = await supabaseAdmin
      .from('orders')
      .select(BATCH_ORDER_COLS)
      .eq('order_status', 'ready')
      .is('rider_id', null)
      .is('batch_id', null)
      .is('deleted_at', null);

    if (candError) return { success: false, error: candError.message };
    if (!candidates || candidates.length === 0) return { success: true, data: [] };

    const { data: anchorRows, error: anchorError } = await supabaseAdmin
      .from('orders')
      .select(BATCH_ORDER_COLS)
      .in('order_status', ['preparing', 'ready'])
      .not('rider_id', 'is', null)
      .is('batch_id', null)
      .is('deleted_at', null);

    if (anchorError) return { success: false, error: anchorError.message };
    if (!anchorRows || anchorRows.length === 0) return { success: true, data: [] };

    const riderIds = Array.from(
      new Set(
        anchorRows
          .map((a) => a.rider_id)
          .filter((id): id is string => id !== null)
      )
    );

    const { data: riderRows, error: riderError } = await supabaseAdmin
      .from('riders')
      .select('id, name, current_location, is_online, is_active')
      .in('id', riderIds);

    if (riderError) return { success: false, error: riderError.message };

    // Only online + active riders can anchor a batch (E4: offline rider ⇒ no offer).
    const riderLookup = new Map(
      (riderRows || [])
        .filter((r) => r.is_online === true && r.is_active !== false)
        .map((r) => [
          r.id,
          {
            name: r.name || '',
            engine: {
              id: r.id,
              current_location: parseLatLng(r.current_location),
            } satisfies BatchableRider,
          },
        ])
    );

    const anchors = anchorRows.map(toBatchableOrder);
    const engineRiders = Array.from(riderLookup.values()).map((r) => r.engine);

    const results: BatchRecommendationResult[] = [];
    for (const candidate of candidates) {
      const orderB = toBatchableOrder(candidate);
      if (orderB.lat === null || orderB.lng === null) continue;
      const rec = getBatchRecommendation({ orderB, anchors, riders: engineRiders, resto });
      if (!rec) continue;
      const anchor = anchors.find((a) => a.id === rec.orderAId);
      const stopA = anchor ? stopLatLngOrNull(anchor) : null;
      const stopB = stopLatLngOrNull(orderB);
      if (!anchor || !stopA || !stopB) continue;

      // BUG-017: price the chip from the SAME distance source as the executed
      // combine (real Google waypoint route + unclamped priceTrip). Raw
      // haversine legs made chips promise savings that vanished or inverted.
      const [firstId, secondId] = suggestStops(anchor, orderB, resto);
      const firstStop = firstId === orderB.id ? stopB : stopA;
      const secondStop = firstId === orderB.id ? stopA : stopB;

      const tripRoute = await getGoogleMapsTripRouteData(
        resto.lat,
        resto.lng,
        firstStop.lat,
        firstStop.lng,
        secondStop.lat,
        secondStop.lng
      );

      const distA = anchor.distance_km ?? haversineKm(resto, stopA);
      const distB = orderB.distance_km ?? haversineKm(resto, stopB);

      // No mixed pricing basis: without a real route AND a stored solo distance
      // for either stop, the chip simply does not price (suppressed).
      if (!tripRoute && (anchor.distance_km === null || orderB.distance_km === null)) {
        continue;
      }
      const tripKm = tripRoute
        ? tripRoute.distanceKm
        : haversineKm(resto, firstStop) + haversineKm(firstStop, secondStop);

      // BUG-001 gates: detour guard + positive unclamped saving. A failing pair
      // is invisible — no chip rendered, no combine attempt.
      const { ownerSaving } = priceTrip(distA, distB, tripKm);
      if (!meetsDetourGuard(tripKm, Math.max(distA, distB))) continue;
      if (ownerSaving <= 0) continue;

      const riderName = riderLookup.get(rec.riderId)?.name || '';
      results.push({
        kind: 'combine',
        orderBId: rec.orderBId,
        riderId: rec.riderId,
        riderName,
        orderAId: rec.orderAId,
        angularDiffDeg: Math.round(
          angularDiffDeg(bearingDeg(resto, stopA), bearingDeg(resto, stopB))
        ),
        tripKm: Math.round(tripKm * 100) / 100,
        ownerSaving,
      });
    }

    return { success: true, data: results };
  } catch (err) {
    logger.error('[getBatchRecommendations] failed:', err);
    return { success: false, error: 'Failed to load batch recommendations' };
  }
}

/**
 * Phase 2 (batch delivery): owner one-tap combine.
 * Server-side re-validates every guard (never trusts the UI chip), fetches the
 * real 2-stop waypoint route (API failure BLOCKS combine — never batch on a
 * guess), prices the trip per §11, and joins atomically via join_batch.
 * Spec: batch_todo.md §9.1.
 */
export async function combineAndDispatch(orderAId: string, orderBId: string) {
  try {
    const auth = await verifyAdminSession();
    if (!auth.success) return { success: false, error: auth.error };

    if (!isValidUUID(orderAId) || !isValidUUID(orderBId)) {
      return { success: false, error: 'Invalid order ID' };
    }
    if (orderAId === orderBId) {
      return { success: false, error: 'Cannot batch an order with itself' };
    }

    let resto: LatLng;
    try {
      resto = getRestoCoordinates();
    } catch {
      return { success: false, error: 'Restaurant location is not configured' };
    }

    const { data: orderA } = await supabaseAdmin
      .from('orders')
      .select(BATCH_ORDER_COLS)
      .eq('id', orderAId)
      .single();

    if (!orderA) return { success: false, error: 'Order A not found' };

    const { data: orderB } = await supabaseAdmin
      .from('orders')
      .select(BATCH_ORDER_COLS)
      .eq('id', orderBId)
      .single();

    if (!orderB) return { success: false, error: 'Order B not found' };
    if (!orderA.rider_id) return { success: false, error: 'A not held by rider' };

    const { data: rider } = await supabaseAdmin
      .from('riders')
      .select('id, name, phone, current_location, is_online, is_active')
      .eq('id', orderA.rider_id)
      .single();

    if (!rider || rider.is_online !== true || rider.is_active === false) {
      return { success: false, error: 'Rider is offline or inactive' };
    }

    const batchableA = toBatchableOrder(orderA);
    const batchableB = toBatchableOrder(orderB);
    const eligibility = isBatchable({
      orderA: batchableA,
      orderB: batchableB,
      rider: { id: rider.id, current_location: parseLatLng(rider.current_location) },
      resto,
    });
    if (!eligibility.eligible) {
      return { success: false, error: eligibility.reason || 'Orders cannot be batched' };
    }

    // Stop order: nearer-to-resto first (stored in stop_order; batch_index follows it).
    const [firstId, secondId] = suggestStops(batchableA, batchableB, resto);
    const first = firstId === orderA.id ? batchableA : batchableB;
    if (first.lat === null || first.lng === null) {
      return { success: false, error: 'Missing stop coordinates' };
    }
    const second = secondId === orderA.id ? batchableA : batchableB;
    if (second.lat === null || second.lng === null) {
      return { success: false, error: 'Missing stop coordinates' };
    }

    // Real 2-stop route validates the combine AND prices it. Failure blocks.
    const tripRoute = await getGoogleMapsTripRouteData(
      resto.lat,
      resto.lng,
      first.lat,
      first.lng,
      second.lat,
      second.lng
    );
    if (!tripRoute) {
      return { success: false, error: 'Route unavailable — combine blocked. Never batch on a guess.' };
    }

    const tripKm = tripRoute.distanceKm;
    const distA =
      orderA.distance_km ??
      (batchableA.lat !== null && batchableA.lng !== null
        ? haversineKm(resto, { lat: batchableA.lat, lng: batchableA.lng })
        : 0);
    const distB =
      orderB.distance_km ??
      (batchableB.lat !== null && batchableB.lng !== null
        ? haversineKm(resto, { lat: batchableB.lat, lng: batchableB.lng })
        : 0);
    const { feeA, feeB, tripDeadMiles: tripDead, ownerSaving } = priceTrip(
      distA,
      distB,
      tripKm,
    );

    // BUG-001 gates (defense before the RPC; join_batch now enforces the detour
    // guard in SQL as the true second gate): owner must never pay more than two
    // solos, and the trip may not exceed 1.4× the longest solo leg.
    // Savings first: it's the money rule; detour failure usually implies it too.
    if (ownerSaving <= 0) {
      return { success: false, error: 'Combine blocked: no owner saving — never cut rider pay for zero owner benefit.' };
    }
    if (!meetsDetourGuard(tripKm, Math.max(distA, distB))) {
      return {
        success: false,
        error: `Combine blocked: detour guard (trip ${Math.round(tripKm * 100) / 100} km > 1.4 × longest solo leg ${Math.round(Math.max(distA, distB) * 100) / 100} km)`,
      };
    }

    // Split: fee(stop) + trip dead miles ride on the final stop (settlement
    // convention: 2nd stop carries no separate pickup pay).
    const earningA = feeA + (secondId === orderA.id ? tripDead : 0);
    const earningB = feeB + (secondId === orderB.id ? tripDead : 0);

    const batchId = randomUUID();
    const { error: rpcError } = await supabaseAdmin.rpc('join_batch', {
      p_batch_id: batchId,
      p_order_a_id: orderA.id,
      p_order_b_id: orderB.id,
      p_rider_id: rider.id,
      p_rider_phone: rider.phone || '',
      p_stop_order: [firstId, secondId],
      p_earning_a: earningA,
      p_earning_b: earningB,
      p_trip_km: tripKm,
      p_trip_dead_miles: tripDead,
      p_created_by: 'admin',
    });

    if (rpcError) return { success: false, error: rpcError.message };

    revalidatePath('/admin/orders');
    revalidatePath('/admin/reports');
    return {
      success: true,
      data: {
        batchId,
        orderAId: orderA.id,
        orderBId: orderB.id,
        riderId: rider.id,
        riderName: rider.name || '',
        tripKm,
        ownerSaving,
      },
    };
  } catch (err) {
    logger.error('[combineAndDispatch] failed:', err);
    return { success: false, error: 'Failed to combine orders' };
  }
}

export interface LostBatchAlert {
  kind: 'merge';
  riderId: string;
  riderName: string;
  orderAId: string;
  orderBId: string;
  angularDiffDeg: number;
  tripKm: number;
  soloA: number;
  soloB: number;
  tripEarning: number;
  ownerSaving: number;
}

/**
 * Post-hoc merge (B4): surface same-rider solo pairs that SHOULD be one trip.
 * Read-only advisory — polled on the existing 5 s dashboard cycle. Only
 * actionable alerts (ownerSaving > 0; a ₹0 "saving" is not a lost batch).
 * Rider online status is ignored per G1 (both stops are already held);
 * inactive riders are excluded. Spec: BATCH-NIGHTLY-PROMPT.md Phase 2c.
 */
export async function getLostBatchAlerts(): Promise<{
  success: boolean;
  data?: LostBatchAlert[];
  error?: string;
}> {
  try {
    const auth = await verifyAdminSession();
    if (!auth.success) return { success: false, error: auth.error };

    let resto: LatLng;
    try {
      resto = getRestoCoordinates();
    } catch {
      return { success: false, error: 'Restaurant location is not configured' };
    }

    const { data: heldRows, error: heldError } = await supabaseAdmin
      .from('orders')
      .select(BATCH_ORDER_COLS)
      .in('order_status', ['preparing', 'ready'])
      .not('rider_id', 'is', null)
      .is('batch_id', null)
      .is('deleted_at', null);

    if (heldError) return { success: false, error: heldError.message };
    if (!heldRows || heldRows.length === 0) return { success: true, data: [] };

    const riderIds = Array.from(
      new Set(
        heldRows
          .map((o) => o.rider_id)
          .filter((id): id is string => id !== null)
      )
    );

    const { data: riderRows, error: riderError } = await supabaseAdmin
      .from('riders')
      .select('id, name, is_active')
      .in('id', riderIds);

    if (riderError) return { success: false, error: riderError.message };

    // Inactive riders excluded; online ignored per G1 (stops already held).
    const riderLookup = new Map(
      (riderRows || [])
        .filter((r) => r.is_active !== false)
        .map((r) => [r.id, r.name || ''])
    );

    const held = heldRows
      .map(toBatchableOrder)
      .filter((o) => o.rider_id !== null && riderLookup.has(o.rider_id));
    const pairs = findLostBatchPairs(held, resto);

    const alerts: LostBatchAlert[] = [];
    for (const pair of pairs) {
      const orderA = held.find((o) => o.id === pair.orderAId);
      const orderB = held.find((o) => o.id === pair.orderBId);
      if (!orderA || !orderB) continue;
      const stopA = stopLatLngOrNull(orderA);
      const stopB = stopLatLngOrNull(orderB);
      if (!stopA || !stopB) continue;
      const distA =
        orderA.distance_km ?? haversineKm(resto, stopA);
      const distB =
        orderB.distance_km ?? haversineKm(resto, stopB);
      const [firstId] = suggestStops(orderA, orderB, resto);
      const firstStop = firstId === orderB.id ? stopB : stopA;
      const secondStop = firstId === orderB.id ? stopA : stopB;
      // BUG-017: price from the same source as the executed merge — the real
      // Google route. Mixed pricing basis is forbidden: route unavailable AND
      // a missing stored leg ⇒ suppress the alert instead of guessing.
      const tripRoute = await getGoogleMapsTripRouteData(
        resto.lat,
        resto.lng,
        firstStop.lat,
        firstStop.lng,
        secondStop.lat,
        secondStop.lng,
      );
      if (!tripRoute && (orderA.distance_km === null || orderB.distance_km === null)) {
        continue;
      }
      const tripKm = tripRoute
        ? tripRoute.distanceKm
        : haversineKm(resto, firstStop) + haversineKm(firstStop, secondStop);
      const { tripEarning, ownerSaving } = priceTrip(distA, distB, tripKm);
      // BUG-001: savings gate + detour guard on the alerts path too.
      if (ownerSaving <= 0) continue;
      if (!meetsDetourGuard(tripKm, Math.max(distA, distB))) continue;
      alerts.push({
        kind: 'merge',
        riderId: pair.riderId,
        riderName: riderLookup.get(pair.riderId) || '',
        orderAId: pair.orderAId,
        orderBId: pair.orderBId,
        angularDiffDeg: Math.round(
          angularDiffDeg(bearingDeg(resto, stopA), bearingDeg(resto, stopB))
        ),
        tripKm: Math.round(tripKm * 100) / 100,
        soloA: calculateRiderEarning(distA),
        soloB: calculateRiderEarning(distB),
        tripEarning,
        ownerSaving,
      });
    }

    return { success: true, data: alerts };
  } catch (err) {
    logger.error('[getLostBatchAlerts] failed:', err);
    return { success: false, error: 'Failed to load lost-batch alerts' };
  }
}

/**
 * Post-hoc merge (B4): owner one-tap merge of a same-rider held pair.
 * Mirrors combineAndDispatch, except B is already rider-held: asserts the same
 * non-null rider_id on both orders, asserts rider is_active (online ignored
 * per G1), validates via isHeldPairBatchable, and joins atomically via
 * join_batch_held_pair (whose SQL geo guards are the true second gate).
 * ownerSaving <= 0 BLOCKS — never cut rider pay for zero owner benefit.
 * Spec: BATCH-NIGHTLY-PROMPT.md Phase 2c.
 */
export async function combineHeldPair(orderAId: string, orderBId: string) {
  try {
    const auth = await verifyAdminSession();
    if (!auth.success) return { success: false, error: auth.error };

    if (!isValidUUID(orderAId) || !isValidUUID(orderBId)) {
      return { success: false, error: 'Invalid order ID' };
    }
    if (orderAId === orderBId) {
      return { success: false, error: 'Cannot batch an order with itself' };
    }

    let resto: LatLng;
    try {
      resto = getRestoCoordinates();
    } catch {
      return { success: false, error: 'Restaurant location is not configured' };
    }

    const { data: orderA } = await supabaseAdmin
      .from('orders')
      .select(BATCH_ORDER_COLS)
      .eq('id', orderAId)
      .single();

    if (!orderA) return { success: false, error: 'Order A not found' };

    const { data: orderB } = await supabaseAdmin
      .from('orders')
      .select(BATCH_ORDER_COLS)
      .eq('id', orderBId)
      .single();

    if (!orderB) return { success: false, error: 'Order B not found' };
    if (!orderA.rider_id || orderA.rider_id !== orderB.rider_id) {
      return { success: false, error: 'Orders are held by different riders (use normal combine)' };
    }

    const { data: rider } = await supabaseAdmin
      .from('riders')
      .select('id, name, phone, current_location, is_online, is_active')
      .eq('id', orderA.rider_id)
      .single();

    if (!rider || rider.is_active === false) {
      return { success: false, error: 'Rider is inactive' };
    }

    const batchableA = toBatchableOrder(orderA);
    const batchableB = toBatchableOrder(orderB);
    const eligibility = isHeldPairBatchable({ orderA: batchableA, orderB: batchableB, resto });
    if (!eligibility.eligible) {
      return { success: false, error: eligibility.reason || 'Orders cannot be merged' };
    }

    // Stop order: nearer-to-resto first (stored in stop_order; batch_index follows it).
    const [firstId, secondId] = suggestStops(batchableA, batchableB, resto);
    const first = firstId === orderA.id ? batchableA : batchableB;
    if (first.lat === null || first.lng === null) {
      return { success: false, error: 'Missing stop coordinates' };
    }
    const second = secondId === orderA.id ? batchableA : batchableB;
    if (second.lat === null || second.lng === null) {
      return { success: false, error: 'Missing stop coordinates' };
    }

    // Real 2-stop route validates the merge AND prices it. Failure blocks.
    const tripRoute = await getGoogleMapsTripRouteData(
      resto.lat,
      resto.lng,
      first.lat,
      first.lng,
      second.lat,
      second.lng
    );
    if (!tripRoute) {
      return { success: false, error: 'Route unavailable — merge blocked. Never batch on a guess.' };
    }

    const tripKm = tripRoute.distanceKm;
    const distA =
      orderA.distance_km ??
      (batchableA.lat !== null && batchableA.lng !== null
        ? haversineKm(resto, { lat: batchableA.lat, lng: batchableA.lng })
        : 0);
    const distB =
      orderB.distance_km ??
      (batchableB.lat !== null && batchableB.lng !== null
        ? haversineKm(resto, { lat: batchableB.lat, lng: batchableB.lng })
        : 0);
    const { feeA, feeB, tripDeadMiles: tripDead, ownerSaving } = priceTrip(
      distA,
      distB,
      tripKm,
    );
    if (ownerSaving <= 0) {
      return { success: false, error: 'Merge blocked: no owner saving — never cut rider pay for zero owner benefit.' };
    }
    // BUG-001 detour gate (mirror of combineAndDispatch; join_batch_held_pair
    // enforces the same rule in SQL as the true second gate).
    if (!meetsDetourGuard(tripKm, Math.max(distA, distB))) {
      return {
        success: false,
        error: `Merge blocked: detour guard (trip ${Math.round(tripKm * 100) / 100} km > 1.4 × longest solo leg ${Math.round(Math.max(distA, distB) * 100) / 100} km)`,
      };
    }
    // Split: fee(stop) + trip dead miles ride on the final stop (settlement
    // convention: 2nd stop carries no separate pickup pay).
    const earningA = feeA + (secondId === orderA.id ? tripDead : 0);
    const earningB = feeB + (secondId === orderB.id ? tripDead : 0);

    const batchId = randomUUID();
    const { error: rpcError } = await supabaseAdmin.rpc('join_batch_held_pair', {
      p_batch_id: batchId,
      p_order_a_id: orderA.id,
      p_order_b_id: orderB.id,
      p_rider_id: rider.id,
      p_rider_phone: rider.phone || '',
      p_stop_order: [firstId, secondId],
      p_earning_a: earningA,
      p_earning_b: earningB,
      p_trip_km: tripKm,
      p_trip_dead_miles: tripDead,
      p_created_by: 'admin',
    });

    if (rpcError) return { success: false, error: rpcError.message };

    revalidatePath('/admin/orders');
    revalidatePath('/admin/reports');
    return {
      success: true,
      data: {
        batchId,
        orderAId: orderA.id,
        orderBId: orderB.id,
        riderId: rider.id,
        riderName: rider.name || '',
        tripKm,
        ownerSaving,
      },
    };
  } catch (err) {
    logger.error('[combineHeldPair] failed:', err);
    return { success: false, error: 'Failed to merge orders' };
  }
}

export async function initiateRefund(orderId: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidUUID(orderId)) {
    return { success: false, error: 'Invalid order ID' };
  }

  const { data: order, error: fetchError } = await supabaseAdmin
    .from('orders')
    .select('id, payment_status, razorpay_payment_id')
    .eq('id', orderId)
    .single();

  if (fetchError || !order) return { success: false, error: 'Order not found' };
  if (order.payment_status !== 'paid') {
    return { success: false, error: 'No payment to refund' };
  }
  if (!order.razorpay_payment_id) {
    return { success: false, error: 'No Razorpay payment ID found' };
  }

  const razorpay = await loadRazorpay();
  if (!razorpay) {
    // Provider unavailable — money is captured but no refund can run.
    // Flag it so the sweep (or the owner) picks it up instead of losing it.
    const { error: flagError } = await supabaseAdmin
      .from('orders')
      .update({ payment_status: 'requires_refund' })
      .eq('id', orderId)
      .eq('payment_status', 'paid');

    if (flagError) {
      logger.error('[initiateRefund] Failed to flag requires_refund (provider unconfigured):', flagError);
    }
    return { success: false, error: 'Payment provider is not configured' };
  }

  // Fetch actual captured amount from Razorpay API
  let capturedAmount = 0;
  try {
    const payment = await razorpay.payments.fetch(order.razorpay_payment_id);
    capturedAmount = Number(payment.amount);
    if (!capturedAmount || capturedAmount <= 0) {
      return { success: false, error: 'Invalid captured amount from Razorpay' };
    }
  } catch (err) {
    logger.error('[initiateRefund] Failed to fetch payment details:', err);
    return { success: false, error: 'Failed to fetch payment details from Razorpay' };
  }

  // Atomic lock: claim the refund by setting payment_status to 'refund_processing'
  const initialStatus = order.payment_status;
  const { data: claimed, error: claimError } = await supabaseAdmin
    .from('orders')
    .update({ payment_status: 'refund_processing' })
    .eq('id', orderId)
    .in('payment_status', ['paid', 'requires_refund'])  // Only succeeds if 'paid' or 'requires_refund'
    .select()
    .single();

  if (claimError || !claimed) {
    return { success: false, error: 'Refund already in progress or completed' };
  }

  try {
    // Context7-verified: instance.payments.refund(paymentId, { amount, speed, receipt })
    const refund = await razorpay.payments.refund(order.razorpay_payment_id, {
      amount: capturedAmount,
      speed: 'normal',
      receipt: `refund_${order.id.slice(0, 20)}`,
    });

    const { error: dbUpdateError } = await supabaseAdmin
      .from('orders')
      .update({ payment_status: 'refunded' })
      .eq('id', orderId);

    if (dbUpdateError) {
      logger.error('[initiateRefund] DB update failed after refund:', dbUpdateError);
      return { success: false, error: 'Refund processed but failed to update order. Contact support.' };
    }

    revalidatePath('/admin/orders');
    revalidatePath('/admin/reports');
    return { success: true, data: refund };
  } catch (err) {
    // Rollback the claim on Razorpay failure
    await supabaseAdmin
      .from('orders')
      .update({ payment_status: initialStatus || 'requires_refund' })
      .eq('id', orderId);
    logger.error('[initiateRefund] Razorpay refund failed:', err);
    return { success: false, error: 'Refund failed' };
  }
}

/** Orders flagged requires_refund younger than this are left for the owner UI to act on. */
const REQUIRES_REFUND_GRACE_MINUTES = 30;

export async function recoverStuckRefunds(): Promise<{ success: boolean; error?: string; recovered?: number; reverted?: number; autoRefunded?: number }> {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };
  return runRefundRecovery();
}

/**
 * HUNT-015a: session-free core so a secret-guarded cron route
 * (`/api/cron/recover-refunds`) can sweep production without an admin cookie.
 */
export async function runRefundRecovery(): Promise<{ success: boolean; error?: string; recovered?: number; reverted?: number; autoRefunded?: number }> {
  const { data: stuckOrders, error: fetchError } = await supabaseAdmin
    .from('orders')
    .select('id, razorpay_payment_id, total_amount')
    .eq('payment_status', 'refund_processing');

  if (fetchError) return { success: false, error: fetchError.message };

  let recovered = 0;
  let reverted = 0;

  const razorpay = await loadRazorpay();
  if (!razorpay) {
    return { success: false, error: 'Payment provider is not configured' };
  }

  for (const order of stuckOrders ?? []) {
    if (!order.razorpay_payment_id) {
      await supabaseAdmin
        .from('orders')
        .update({ payment_status: 'paid' })
        .eq('id', order.id);
      reverted++;
      continue;
    }

    try {
      const payment = await razorpay.payments.fetch(order.razorpay_payment_id);
      if (payment.amount_refunded && payment.amount_refunded > 0) {
        await supabaseAdmin
          .from('orders')
          .update({ payment_status: 'refunded' })
          .eq('id', order.id);
        recovered++;
      } else {
        await supabaseAdmin
          .from('orders')
          .update({ payment_status: 'paid' })
          .eq('id', order.id);
        reverted++;
      }
    } catch (err) {
      // HUNT-014: provider unreachable is NOT proof of no-refund. Keep
      // refund_processing so the next sweep retries — never revert to paid,
      // which would silently drop a refund that may already exist.
      logger.error(`[recoverStuckRefunds] Provider fetch failed for order ${order.id} — keeping refund_processing:`, err);
    }
  }

  // Sweep stale requires_refund orders: money is captured but the order was
  // cancelled (or a revive was refused) and no one has refunded yet. After the
  // grace window, auto-initiate the Razorpay refund so the money doesn't sit.
  let autoRefunded = 0;
  const graceCutoff = new Date(Date.now() - REQUIRES_REFUND_GRACE_MINUTES * 60 * 1000).toISOString();

  const { data: staleFlagged, error: staleError } = await supabaseAdmin
    .from('orders')
    .select('id, razorpay_payment_id, total_amount')
    .eq('payment_status', 'requires_refund')
    .lt('updated_at', graceCutoff);

  if (!staleError && staleFlagged && staleFlagged.length > 0) {
    for (const order of staleFlagged) {
      if (!order.razorpay_payment_id) continue;

      // Atomic claim: first writer flips requires_refund -> refund_processing
      // and owns the refund; losers see 0 rows and skip (no double-refund).
      const { data: claimed, error: claimError } = await supabaseAdmin
        .from('orders')
        .update({ payment_status: 'refund_processing' })
        .eq('id', order.id)
        .eq('payment_status', 'requires_refund')
        .select()
        .single();

      if (claimError || !claimed || (Array.isArray(claimed) && claimed.length === 0)) continue;

      try {
        const payment = await razorpay.payments.fetch(order.razorpay_payment_id);
        const capturedAmount = Number(payment.amount) - Number(payment.amount_refunded ?? 0);

        if (capturedAmount <= 0) {
          await supabaseAdmin
            .from('orders')
            .update({ payment_status: 'refunded' })
            .eq('id', order.id);
          autoRefunded++;
          continue;
        }

        await razorpay.payments.refund(order.razorpay_payment_id, {
          amount: capturedAmount,
          speed: 'normal',
        });

        await supabaseAdmin
          .from('orders')
          .update({ payment_status: 'refunded' })
          .eq('id', order.id);
        autoRefunded++;
      } catch (err) {
        // Razorpay unreachable or refund rejected — keep requires_refund so the
        // next sweep (or the owner) retries; do not revert to paid.
        logger.error(`[recoverStuckRefunds] Auto-refund failed for order ${order.id}:`, err);
        await supabaseAdmin
          .from('orders')
          .update({ payment_status: 'requires_refund' })
          .eq('id', order.id);
      }
    }
  }

  return { success: true, recovered, reverted, autoRefunded };
}

export async function updatePrepTime(minutes: number) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (typeof minutes !== 'number' || isNaN(minutes) || minutes < 5 || minutes > 120) {
    return { success: false, error: 'Prep time must be between 5 and 120 minutes.' };
  }

  const { error } = await supabaseAdmin
    .from('restaurant_settings')
    .update({ prep_time_minutes: minutes, updated_at: new Date().toISOString() })
    .eq('id', 1);

  if (error) return { success: false, error: error.message };
  revalidatePath('/admin/orders');
  revalidatePath('/admin/reports');
  return { success: true };
}

export async function getOrdersForOwner(statusFilter?: string, query?: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  let queryBuilder = supabaseAdmin
    .from('orders')
    .select('*')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(50);

  if (statusFilter) {
    queryBuilder = queryBuilder.eq('order_status', statusFilter);
  }

  // Owner-dashboard search (?q=): same filter the page applies to
  // initialOrders, so the 5s poll no longer clobbers a filtered view.
  const cleanQuery = sanitizeOrderSearchQuery(query);
  if (cleanQuery) {
    queryBuilder = queryBuilder.or(buildOrderSearchOrClause(cleanQuery));
  }

  // Demo: 30-second grace period filter for confirmed orders (can be changed to 15s/30s later)
  if (statusFilter === 'confirmed') {
    const thirtySecondsAgo = new Date(Date.now() - 30000).toISOString();
    queryBuilder = queryBuilder.lte('created_at', thirtySecondsAgo);
  }

  const { data, error } = await queryBuilder;
  if (error) return { success: false, error: error.message };
  return { success: true, data: data || [] };
}

export async function getConfirmedOrders() {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  // Demo: 30-second grace period filter for confirmed orders (can be changed to 15s/30s later)
  const thirtySecondsAgo = new Date(Date.now() - 30000).toISOString();
  const { data } = await supabaseAdmin
    .from('orders')
    .select('*')
    .is('deleted_at', null)
    .eq('order_status', 'confirmed')
    .lte('created_at', thirtySecondsAgo)
    .order('created_at', { ascending: true });

  return { success: true, data: data || [] };
}

export async function getWeeklyRiderPayouts() {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  // Calculate Monday 00:00 IST of current calendar week
  const now = new Date();
  const indiaTime = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const dayOfWeek = indiaTime.getUTCDay();
  const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const mondayIndia = new Date(indiaTime);
  mondayIndia.setUTCDate(mondayIndia.getUTCDate() - daysSinceMonday);
  const mondayYyyy = mondayIndia.getUTCFullYear();
  const mondayMm = String(mondayIndia.getUTCMonth() + 1).padStart(2, '0');
  const mondayDd = String(mondayIndia.getUTCDate()).padStart(2, '0');
  const mondayIso = new Date(`${mondayYyyy}-${mondayMm}-${mondayDd}T00:00:00+05:30`).toISOString();

  const { data: orders } = await supabaseAdmin
    .from('orders')
    .select('rider_id, rider_earning, distance_km, delivered_at, batch_id')
    .is('deleted_at', null)
    .eq('order_status', 'delivered')
    .not('rider_id', 'is', null)
    .gte('delivered_at', mondayIso)
    .order('delivered_at', { ascending: true });

  if (!orders || orders.length === 0) return { success: true, data: [] };

  // Group by rider, then by IST day (for bonus calculation)
  const riderMap = new Map<string, {
    deliveries: number;
    deliveryFees: number;
    pickupPay: number;
    earnings: number;
    dailyCounts: Map<string, number>;
  }>();

  // Track seen batches per rider to avoid double-counting dead miles
  const seenBatchesPerRider = new Map<string, Set<string>>();

  for (const order of orders) {
    if (!order.rider_id) continue;
    let rider = riderMap.get(order.rider_id);
    if (!rider) {
      rider = { deliveries: 0, deliveryFees: 0, pickupPay: 0, earnings: 0, dailyCounts: new Map() };
      riderMap.set(order.rider_id, rider);
    }

    rider.deliveries += 1;
    rider.earnings += order.rider_earning || 0;

    // Batch deduplication: if batch already seen, avoid double-counting dead miles
    const isBatchedDuplicate = order.batch_id && (() => {
      let seen = seenBatchesPerRider.get(order.rider_id);
      if (!seen) {
        seen = new Set();
        seenBatchesPerRider.set(order.rider_id, seen);
      }
      if (seen.has(order.batch_id)) return true;
      seen.add(order.batch_id);
      return false;
    })();

    if (isBatchedDuplicate) {
      // Second order in batch: pickupPay=0, deliveryFee=rider_earning (no dead miles counted)
      rider.deliveryFees += order.rider_earning || 0;
      rider.pickupPay += 0;
    } else if (order.distance_km != null) {
      const bd = calculateEarningBreakdown(order.distance_km);
      rider.deliveryFees += bd.deliveryFee;
      rider.pickupPay += bd.pickupPay;
    } else {
      rider.deliveryFees += order.rider_earning || 0;
    }

    // Track daily counts for bonus calculation (batched duplicate order counts as 1 step)
    if (!isBatchedDuplicate && order.delivered_at) {
      const orderIndia = new Date(new Date(order.delivered_at).getTime() + 5.5 * 60 * 60 * 1000);
      const dateKey = orderIndia.toISOString().split('T')[0];
      rider.dailyCounts.set(dateKey, (rider.dailyCounts.get(dateKey) || 0) + 1);
    }
  }

  // Fetch rider names
  const riderIds = Array.from(riderMap.keys());
  const { data: riders } = await supabaseAdmin
    .from('riders')
    .select('id, name, phone, is_online')
    .in('id', riderIds);

  const riderLookup = new Map((riders || []).map(r => [r.id, r]));

  const weekStartDate = `${mondayYyyy}-${mondayMm}-${mondayDd}`;
  const { data: settlements } = await supabaseAdmin
    .from('rider_settlements')
    .select('rider_id, total_amount')
    .eq('week_start', weekStartDate);

  const settledMap = new Map((settlements || []).map(s => [s.rider_id, s.total_amount]));

  const payouts = Array.from(riderMap.entries()).map(([riderId, stats]) => {
    // Sum nightly bonuses across all days
    let weekBonus = 0;
    for (const count of stats.dailyCounts.values()) {
      weekBonus += calculateNightlyBonus(count);
    }

    const riderInfo = riderLookup.get(riderId);
    const settledAmount = settledMap.get(riderId) || 0;
    const weekTotalDue = stats.earnings + weekBonus;
    const isSettled = settledMap.has(riderId) && (settledAmount >= weekTotalDue - 0.01);
    return {
      riderId,
      riderName: riderInfo?.name || 'Unknown',
      riderPhone: riderInfo?.phone || '',
      isOnline: riderInfo?.is_online ?? null,
      weekDeliveries: stats.deliveries,
      weekDeliveryFees: stats.deliveryFees,
      weekPickupPay: stats.pickupPay,
      weekBonus,
      weekTotalDue,
      isSettled,
      settledAmount,
    };
  }).sort((a, b) => b.weekTotalDue - a.weekTotalDue);

  return { success: true, data: payouts };
}

export async function getRiderInfoById(riderId: string): Promise<{ name: string; phone: string; is_online: boolean | null } | null> {
  const auth = await verifyAdminSession();
  if (!auth.success) return null;
  if (!isValidUUID(riderId)) return null;

  const { data, error } = await supabaseAdmin
    .from('riders')
    .select('name, phone, is_online')
    .eq('id', riderId)
    .single();

  if (error || !data) return null;
  return { name: data.name || '', phone: data.phone || '', is_online: data.is_online ?? null };
}
