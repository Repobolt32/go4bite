import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { logger } from '@/lib/logger';
import { calculateRiderPayout } from '@/lib/riderPayout';
import { getRiderPayoutConfig } from '@/lib/riderPayoutConfig';
import { estimateRoadRoute } from '@/lib/batch';
import { getGoogleMapsRouteData } from '@/lib/distanceRoutes';
import { fetchLegRouteCached, legRouteKey } from '@/lib/tripRouteCache';

interface BatchMember {
  id: string;
  order_status: string;
  distance_km: number | null;
  lat: number | null;
  lng: number | null;
}

interface SoloMetrics {
  earning: number | null;
  durationSeconds: number | null;
  etaMinutes: number | null;
}

/**
 * Restore the surviving stop's solo pay and ETA after the batch dissolves.
 * Distance prefers the row's stored value; ETA needs a fresh resto→stop route
 * because the stored duration belongs to the batched trip. Falls back to the
 * advisory haversine estimate when the route is unavailable.
 */
async function soloMetrics(member: BatchMember): Promise<SoloMetrics> {
  let distanceKm = Number(member.distance_km);
  let durationSeconds: number | null = null;

  if (Number.isFinite(member.lat) && Number.isFinite(member.lng)) {
    // Deferred: restoLocation evaluates unstable_cache at module scope, which
    // action unit tests importing this module do not shim.
    const { getRestoCoordinatesFromDb } = await import('@/lib/restoLocation');
    const resto = await getRestoCoordinatesFromDb();
    const dest = { lat: member.lat as number, lng: member.lng as number };
    const route = await fetchLegRouteCached(legRouteKey(resto, dest), () =>
      getGoogleMapsRouteData(resto.lat, resto.lng, dest.lat, dest.lng),
    ).catch(() => null);

    if (route) {
      durationSeconds = route.durationSeconds;
      if (!Number.isFinite(distanceKm) || distanceKm <= 0) distanceKm = route.distanceKm;
    } else {
      const estimate = estimateRoadRoute(resto, dest);
      durationSeconds = estimate.durationSeconds;
      if (!Number.isFinite(distanceKm) || distanceKm <= 0) distanceKm = estimate.distanceKm;
    }
  }

  let earning: number | null = null;
  if (Number.isFinite(distanceKm) && distanceKm > 0) {
    try {
      earning = calculateRiderPayout(distanceKm, await getRiderPayoutConfig());
    } catch {
      earning = null;
    }
  }

  const roundedDuration = durationSeconds === null ? null : Math.round(durationSeconds);
  return {
    earning,
    durationSeconds: roundedDuration,
    etaMinutes: roundedDuration === null ? null : Math.max(1, Math.ceil(roundedDuration / 60)),
  };
}

/**
 * BF-01: release the surviving stop (and the cancelled one) from a batch and
 * delete the batch row through the atomic `dissolve_batch` RPC.
 *
 * Idempotent by design: a missing/already-cleared membership or a dispatched
 * trip is a success no-op — the caller's cancel must never fail because the
 * cleanup raced or is out of scope. Raw DB errors stay in server logs; callers
 * get a human message.
 */
export async function dissolveBatchForOrder(
  orderId: string,
  batchId: string,
): Promise<{ success: boolean; error?: string }> {
  const failure = 'Could not release the other stop from this batch.';
  try {
    const { data, error } = await supabaseAdmin
      .from('orders')
      .select('id, order_status, distance_km, lat, lng')
      .eq('batch_id', batchId);

    if (error) {
      logger.error(`[dissolveBatchForOrder] member lookup failed for batch ${batchId}:`, error);
      return { success: false, error: failure };
    }

    const members = (data ?? []) as BatchMember[];
    if (members.length === 0) return { success: true };

    // Post-dispatch batches are out of scope: the trip is live and the RPC
    // refuses. Treat it as a no-op instead of surfacing a warning.
    if (members.some((m) => m.order_status === 'out_for_delivery' || m.order_status === 'delivered')) {
      return { success: true };
    }

    const survivor = members.find((m) => m.id !== orderId && m.order_status !== 'cancelled');
    const solo = survivor ? await soloMetrics(survivor) : null;

    const { error: rpcError } = await supabaseAdmin.rpc('dissolve_batch', {
      p_order_id: orderId,
      p_survivor_earning: solo?.earning ?? null,
      p_solo_duration_seconds: solo?.durationSeconds ?? null,
      p_solo_eta_minutes: solo?.etaMinutes ?? null,
    });

    if (rpcError) {
      logger.error(`[dissolveBatchForOrder] dissolve_batch failed for order ${orderId}:`, rpcError);
      return { success: false, error: failure };
    }
    return { success: true };
  } catch (err) {
    logger.error(`[dissolveBatchForOrder] unexpected failure for order ${orderId}:`, err);
    return { success: false, error: failure };
  }
}
