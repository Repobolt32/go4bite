import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { logger } from '@/lib/logger';
import { decodePolyline, remainingEtaMinutes } from '@/lib/polyline';
import { ASSUMED_TWO_WHEELER_KMPH, ROAD_FACTOR_KM, haversineKm } from '@/lib/batch';
import type { Json } from '@/types/database.types';

export interface RiderLocationWriteResult {
  success: boolean;
  error?: string;
}

interface ActiveTripRow {
  id: string;
  route_polyline: string | null;
  duration_seconds: number | null;
  distance_km: number | null;
  lat: number | null;
  lng: number | null;
}

/**
 * Single shared location writer (diagnosis Layer 2).
 *
 * Every location write — the rider dashboard server action, the native/HTTP
 * endpoint, and the trip-start stamp — goes through here so rider presence,
 * dot history, and the active order's trip fields are stamped atomically by
 * the `record_rider_location` RPC. Do not write those tables directly.
 */
export async function recordRiderLocation(
  riderId: string,
  lat: number,
  lng: number,
): Promise<RiderLocationWriteResult> {
  try {
    const { data: activeOrders, error: readError } = await supabaseAdmin
      .from('orders')
      .select('id, route_polyline, duration_seconds, distance_km, lat, lng')
      .eq('rider_id', riderId)
      .eq('order_status', 'out_for_delivery');

    if (readError) {
      logger.error('recordRiderLocation: failed to read active orders:', readError.message);
      return { success: false, error: readError.message };
    }

    const stamps: Json[] = ((activeOrders ?? []) as ActiveTripRow[]).flatMap((order): Json[] => {
      const avgSpeedKmh =
        order.distance_km && order.duration_seconds && order.duration_seconds > 0
          ? order.distance_km / (order.duration_seconds / 3600)
          : ASSUMED_TWO_WHEELER_KMPH;

      if (order.route_polyline) {
        const points = decodePolyline(order.route_polyline);
        if (points.length >= 2) {
          return [
            { order_id: order.id, eta_minutes: remainingEtaMinutes(points, { lat, lng }, avgSpeedKmh) },
          ];
        }
      }

      // Straight-line fallback (BUG-060 constants): the route fetch can fail at
      // trip start (or be missing for pre-fix orders) — an estimated ETA keeps
      // recomputing instead of freezing at the accept-time value.
      if (order.lat != null && order.lng != null) {
        const km = haversineKm({ lat, lng }, { lat: order.lat, lng: order.lng }) * ROAD_FACTOR_KM;
        return [{ order_id: order.id, eta_minutes: Math.max(1, Math.ceil((km / avgSpeedKmh) * 60)) }];
      }

      return [];
    });

    const { error: rpcError } = await supabaseAdmin.rpc('record_rider_location', {
      p_rider_id: riderId,
      p_lat: lat,
      p_lng: lng,
      p_order_stamps: stamps,
    });

    if (rpcError) {
      logger.error('recordRiderLocation: rpc failed:', rpcError.message);
      return { success: false, error: rpcError.message };
    }

    return { success: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    logger.error('recordRiderLocation: unexpected error:', message);
    return { success: false, error: message };
  }
}
