// Batch delivery eligibility + recommendation engine (Phase 1).
// Pure functions only — no DB, no network. Spec: batch_todo.md §8.
// MVP cap: BATCH_MAX_SIZE = 2. Schema + detour guard are 3-ready (§17).

import {
  calculateDeliveryFee,
  calculateRiderEarning,
  DEAD_MILES_PER_KM,
} from './pricing';

export const BATCH_MAX_SIZE = 2;
export const BATCH_MAX_ANGULAR_DIFF_DEG = 90;
export const BATCH_RIDER_PROXIMITY_KM = 1.0;
export const BATCH_NEAR_STORE_KM = 0.3;
export const BATCH_MAX_DETOUR_RATIO = 1.4;

export interface LatLng {
  lat: number;
  lng: number;
}

export interface BatchableOrder {
  id: string;
  order_status: string | null;
  rider_id: string | null;
  batch_id: string | null;
  lat: number | null;
  lng: number | null;
  distance_km: number | null;
  rider_accepted_at?: string | null;
  food_ready_at?: string | null;
}

export interface BatchableRider {
  id: string;
  current_location: LatLng | null;
}

export interface BatchEligibility {
  eligible: boolean;
  reason?: string;
}

export interface BatchRecommendation {
  orderBId: string;
  riderId: string;
  orderAId: string;
  ownerSaving: number;
}

export interface BatchRecommendationInput {
  orderB: BatchableOrder;
  anchors: BatchableOrder[];
  riders: BatchableRider[];
  resto: LatLng;
}

export interface IsBatchableInput {
  orderA: BatchableOrder;
  orderB: BatchableOrder;
  rider: BatchableRider;
  resto: LatLng;
}

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function toDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}

export function haversineKm(a: LatLng, b: LatLng): number {
  if (
    !a || !b ||
    typeof a.lat !== 'number' || typeof a.lng !== 'number' ||
    typeof b.lat !== 'number' || typeof b.lng !== 'number' ||
    !Number.isFinite(a.lat) || !Number.isFinite(a.lng) ||
    !Number.isFinite(b.lat) || !Number.isFinite(b.lng)
  ) {
    return 0;
  }
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const clampedH = Math.min(1, Math.max(0, h));
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(clampedH));
}

export function bearingDeg(origin: LatLng, dest: LatLng): number {
  const dLng = toRadians(dest.lng - origin.lng);
  const lat1 = toRadians(origin.lat);
  const lat2 = toRadians(dest.lat);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDegrees(Math.atan2(y, x)) + 360) % 360;
}

export function angularDiffDeg(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

function stopLatLng(order: BatchableOrder): LatLng | null {
  if (order.lat === null || order.lng === null) return null;
  return { lat: order.lat, lng: order.lng };
}

export function isBatchable(input: IsBatchableInput): BatchEligibility {
  const { orderA, orderB, rider, resto } = input;

  if (orderA.rider_id === null || orderA.rider_id !== rider.id) {
    return { eligible: false, reason: 'A not held by rider' };
  }
  if (orderA.order_status === 'out_for_delivery') {
    return { eligible: false, reason: 'A already out for delivery' };
  }
  if (orderA.order_status !== 'preparing' && orderA.order_status !== 'ready') {
    return { eligible: false, reason: 'A not in batchable status' };
  }
  if (orderA.batch_id !== null) {
    return { eligible: false, reason: 'A already batched' };
  }
  if (orderB.order_status !== 'ready') {
    return { eligible: false, reason: 'B not ready' };
  }
  if (orderB.rider_id !== null) {
    return { eligible: false, reason: 'B already assigned' };
  }
  if (orderB.batch_id !== null) {
    return { eligible: false, reason: 'B already batched' };
  }
  if (rider.current_location === null) {
    return { eligible: false, reason: 'rider location unknown' };
  }
  if (haversineKm(rider.current_location, resto) > BATCH_RIDER_PROXIMITY_KM) {
    return { eligible: false, reason: 'rider too far from restaurant' };
  }
  const stopA = stopLatLng(orderA);
  const stopB = stopLatLng(orderB);
  if (stopA === null || stopB === null) {
    return { eligible: false, reason: 'missing stop coordinates' };
  }
  const distA = haversineKm(resto, stopA);
  const distB = haversineKm(resto, stopB);
  if (distA <= BATCH_NEAR_STORE_KM || distB <= BATCH_NEAR_STORE_KM) {
    return { eligible: true };
  }
  const diff = angularDiffDeg(bearingDeg(resto, stopA), bearingDeg(resto, stopB));
  if (diff > BATCH_MAX_ANGULAR_DIFF_DEG) {
    return {
      eligible: false,
      reason: `direction mismatch (${Math.round(diff)}° > ${BATCH_MAX_ANGULAR_DIFF_DEG}°)`,
    };
  }
  return { eligible: true };
}

export function suggestStops(
  orderA: BatchableOrder,
  orderB: BatchableOrder,
  resto: LatLng,
): [string, string] {
  const stopA = stopLatLng(orderA);
  const stopB = stopLatLng(orderB);
  if (stopA === null || stopB === null) return [orderA.id, orderB.id];
  const distA = haversineKm(resto, stopA);
  const distB = haversineKm(resto, stopB);
  return distB < distA ? [orderB.id, orderA.id] : [orderA.id, orderB.id];
}

function soloLegKm(order: BatchableOrder, resto: LatLng): number {
  if (order.distance_km !== null) return order.distance_km;
  const stop = stopLatLng(order);
  return stop === null ? 0 : haversineKm(resto, stop);
}

function anchorTime(anchor: BatchableOrder): string {
  return anchor.rider_accepted_at ?? anchor.food_ready_at ?? '';
}

export function estimateOwnerSaving(
  orderA: BatchableOrder,
  orderB: BatchableOrder,
  resto: LatLng,
): number {
  const distA = soloLegKm(orderA, resto);
  const distB = soloLegKm(orderB, resto);
  const soloTotal = calculateRiderEarning(distA) + calculateRiderEarning(distB);
  const [firstId] = suggestStops(orderA, orderB, resto);
  const first = firstId === orderA.id ? orderA : orderB;
  const second = first === orderA ? orderB : orderA;
  const firstStop = stopLatLng(first);
  const secondStop = stopLatLng(second);
  const legToFirst = firstStop === null ? 0 : haversineKm(resto, firstStop);
  const legBetween =
    firstStop === null || secondStop === null ? 0 : haversineKm(firstStop, secondStop);
  const tripKm = legToFirst + legBetween;
  const tripEarning =
    calculateDeliveryFee(distA) +
    calculateDeliveryFee(distB) +
    Math.ceil(tripKm) * DEAD_MILES_PER_KM;
  return Math.max(0, soloTotal - tripEarning);
}

export function getBatchRecommendation(
  input: BatchRecommendationInput,
): BatchRecommendation | null {
  const { orderB, anchors, riders, resto } = input;
  if (
    orderB.order_status !== 'ready' ||
    orderB.rider_id !== null ||
    orderB.batch_id !== null
  ) {
    return null;
  }
  const stopB = stopLatLng(orderB);
  if (stopB === null) return null;

  let best: { anchor: BatchableOrder; rider: BatchableRider; diff: number } | null =
    null;
  for (const anchor of anchors) {
    if (anchor.rider_id === null) continue;
    const rider = riders.find((r) => r.id === anchor.rider_id);
    if (!rider) continue;
    if (!isBatchable({ orderA: anchor, orderB, rider, resto }).eligible) continue;
    const stopA = stopLatLng(anchor);
    if (stopA === null) continue;
    const diff = angularDiffDeg(bearingDeg(resto, stopA), bearingDeg(resto, stopB));
    if (
      best === null ||
      diff < best.diff ||
      (diff === best.diff && anchorTime(anchor) < anchorTime(best.anchor))
    ) {
      best = { anchor, rider, diff };
    }
  }
  if (best === null) return null;
  return {
    orderBId: orderB.id,
    riderId: best.rider.id,
    orderAId: best.anchor.id,
    ownerSaving: estimateOwnerSaving(best.anchor, orderB, resto),
  };
}

export function meetsDetourGuard(tripKm: number, longestSoloLegKm: number): boolean {
  return tripKm <= BATCH_MAX_DETOUR_RATIO * longestSoloLegKm;
}

// ---------------------------------------------------------------------------
// Post-hoc merge of same-rider solo pairs (B4). Spec: BATCH-NIGHTLY-PROMPT.md
// Phase 2a.
//
// G1 BOUNDARY: the rider-proximity (1.0 km) + rider-location checks below are
// skipped ONLY for held pairs — both stops are already with the same rider,
// so where the rider currently stands is irrelevant. The normal `isBatchable`
// path (unassigned B) keeps the `BATCH_RIDER_PROXIMITY_KM` rider check above.
// ---------------------------------------------------------------------------

export interface IsHeldPairBatchableInput {
  orderA: BatchableOrder;
  orderB: BatchableOrder;
  resto: LatLng;
}

export interface LostBatchPair {
  riderId: string;
  orderAId: string;
  orderBId: string;
  lostSaving: number;
}

function isHeldStatus(status: string | null): boolean {
  return status === 'preparing' || status === 'ready';
}

export function isHeldPairBatchable(input: IsHeldPairBatchableInput): BatchEligibility {
  const { orderA, orderB, resto } = input;

  if (orderA.rider_id === null || orderA.rider_id !== orderB.rider_id) {
    return { eligible: false, reason: 'pair not held by the same rider' };
  }
  if (!isHeldStatus(orderA.order_status) || !isHeldStatus(orderB.order_status)) {
    return { eligible: false, reason: 'pair not in batchable status' };
  }
  if (orderA.batch_id !== null || orderB.batch_id !== null) {
    return { eligible: false, reason: 'pair already batched' };
  }
  const stopA = stopLatLng(orderA);
  const stopB = stopLatLng(orderB);
  if (stopA === null || stopB === null) {
    return { eligible: false, reason: 'missing stop coordinates' };
  }
  const distA = haversineKm(resto, stopA);
  const distB = haversineKm(resto, stopB);
  if (distA <= BATCH_NEAR_STORE_KM || distB <= BATCH_NEAR_STORE_KM) {
    return { eligible: true };
  }
  const diff = angularDiffDeg(bearingDeg(resto, stopA), bearingDeg(resto, stopB));
  if (diff > BATCH_MAX_ANGULAR_DIFF_DEG) {
    return {
      eligible: false,
      reason: `direction mismatch (${Math.round(diff)}° > ${BATCH_MAX_ANGULAR_DIFF_DEG}°)`,
    };
  }
  return { eligible: true };
}

export function findLostBatchPairs(
  heldSolos: BatchableOrder[],
  resto: LatLng,
): LostBatchPair[] {
  const byRider = new Map<string, BatchableOrder[]>();
  for (const order of heldSolos) {
    if (order.rider_id === null) continue;
    const group = byRider.get(order.rider_id);
    if (group) group.push(order);
    else byRider.set(order.rider_id, [order]);
  }
  const pairs: LostBatchPair[] = [];
  for (const [riderId, group] of byRider) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const orderA = group[i];
        const orderB = group[j];
        if (!isHeldPairBatchable({ orderA, orderB, resto }).eligible) continue;
        pairs.push({
          riderId,
          orderAId: orderA.id,
          orderBId: orderB.id,
          lostSaving: estimateOwnerSaving(orderA, orderB, resto),
        });
      }
    }
  }
  return pairs;
}
