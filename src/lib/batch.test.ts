import { describe, it, expect } from 'vitest';
import {
  angularDiffDeg,
  bearingDeg,
  estimateOwnerSaving,
  getBatchRecommendation,
  haversineKm,
  isBatchable,
  meetsDetourGuard,
  suggestStops,
  BATCH_MAX_ANGULAR_DIFF_DEG,
  BATCH_MAX_DETOUR_RATIO,
  BATCH_MAX_SIZE,
  BATCH_NEAR_STORE_KM,
  BATCH_RIDER_PROXIMITY_KM,
  type BatchableOrder,
  type BatchableRider,
  type LatLng,
} from '@/lib/batch';

const RESTO: LatLng = { lat: 24.79, lng: 79.35 };
const NORTH_FAR: LatLng = { lat: 24.81, lng: 79.35 };
const NORTH_NEAR: LatLng = { lat: 24.8, lng: 79.35 };
const EAST_FAR: LatLng = { lat: 24.79, lng: 79.37 };
const SOUTH_FAR: LatLng = { lat: 24.77, lng: 79.35 };
const SOUTH_NEAR: LatLng = { lat: 24.788, lng: 79.35 };
const BEARING_100: LatLng = { lat: 24.78687, lng: 79.36951 };

function makeOrder(overrides: Partial<BatchableOrder> & { id: string }): BatchableOrder {
  return {
    order_status: 'ready',
    rider_id: null,
    batch_id: null,
    lat: null,
    lng: null,
    distance_km: null,
    ...overrides,
  };
}

function makeAnchor(
  id: string,
  riderId: string,
  stop: LatLng,
  status: string | null = 'preparing',
): BatchableOrder {
  return makeOrder({
    id,
    order_status: status,
    rider_id: riderId,
    lat: stop.lat,
    lng: stop.lng,
  });
}

function makeCandidate(id: string, stop: LatLng): BatchableOrder {
  return makeOrder({ id, order_status: 'ready', lat: stop.lat, lng: stop.lng });
}

function makeRider(id: string, location: LatLng | null): BatchableRider {
  return { id, current_location: location };
}

const riderAtStore = makeRider('rider-1', { ...RESTO });

describe('batch eligibility engine', () => {
  describe('haversineKm', () => {
    it('should return 0 for identical points', () => {
      expect(haversineKm(RESTO, { ...RESTO })).toBe(0);
    });

    it('should measure 1 degree of latitude as ~111.19 km', () => {
      expect(haversineKm({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(
        111.19,
        1,
      );
    });
  });

  describe('bearingDeg', () => {
    it('should return cardinal bearings from the restaurant', () => {
      expect(bearingDeg(RESTO, NORTH_FAR)).toBeCloseTo(0, 0);
      expect(bearingDeg(RESTO, EAST_FAR)).toBeCloseTo(90, 0);
      expect(bearingDeg(RESTO, SOUTH_FAR)).toBeCloseTo(180, 0);
    });
  });

  describe('angularDiffDeg', () => {
    it('should return the smaller arc between two bearings', () => {
      expect(angularDiffDeg(10, 10)).toBe(0);
      expect(angularDiffDeg(0, 90)).toBe(90);
      expect(angularDiffDeg(0, 180)).toBe(180);
      expect(angularDiffDeg(350, 10)).toBe(20);
      expect(angularDiffDeg(10, 350)).toBe(20);
      expect(angularDiffDeg(0, 270)).toBe(90);
    });
  });

  describe('isBatchable angular threshold', () => {
    it('should accept same-direction stops', () => {
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR),
        orderB: makeCandidate('b', NORTH_NEAR),
        rider: riderAtStore,
        resto: RESTO,
      });
      expect(result.eligible).toBe(true);
    });

    it('should accept perpendicular stops at exactly 90 degrees', () => {
      const diff = angularDiffDeg(
        bearingDeg(RESTO, NORTH_FAR),
        bearingDeg(RESTO, EAST_FAR),
      );
      expect(diff).toBeLessThanOrEqual(BATCH_MAX_ANGULAR_DIFF_DEG);
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR),
        orderB: makeCandidate('b', EAST_FAR),
        rider: riderAtStore,
        resto: RESTO,
      });
      expect(result.eligible).toBe(true);
    });

    it('should reject opposite-direction stops', () => {
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR),
        orderB: makeCandidate('b', SOUTH_FAR),
        rider: riderAtStore,
        resto: RESTO,
      });
      expect(result.eligible).toBe(false);
      expect(result.reason).toContain('direction mismatch');
    });

    it('should reject stops just past the 90 degree limit', () => {
      const diff = angularDiffDeg(
        bearingDeg(RESTO, NORTH_FAR),
        bearingDeg(RESTO, BEARING_100),
      );
      expect(diff).toBeGreaterThan(BATCH_MAX_ANGULAR_DIFF_DEG);
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR),
        orderB: makeCandidate('b', BEARING_100),
        rider: riderAtStore,
        resto: RESTO,
      });
      expect(result.eligible).toBe(false);
    });
  });

  describe('isBatchable near-store bearing skip', () => {
    it('should skip the bearing check when a stop is within 0.3 km of the resto', () => {
      expect(haversineKm(RESTO, SOUTH_NEAR)).toBeLessThanOrEqual(
        BATCH_NEAR_STORE_KM,
      );
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR),
        orderB: makeCandidate('b', SOUTH_NEAR),
        rider: riderAtStore,
        resto: RESTO,
      });
      expect(result.eligible).toBe(true);
    });

    it('should still reject opposite far stops outside the near-store radius', () => {
      expect(haversineKm(RESTO, SOUTH_FAR)).toBeGreaterThan(BATCH_NEAR_STORE_KM);
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR),
        orderB: makeCandidate('b', SOUTH_FAR),
        rider: riderAtStore,
        resto: RESTO,
      });
      expect(result.eligible).toBe(false);
    });
  });

  describe('isBatchable rider proximity boundary', () => {
    it('should accept a rider 0.9 km from the restaurant', () => {
      const location: LatLng = { lat: 24.7981, lng: 79.35 };
      expect(haversineKm(location, RESTO)).toBeLessThanOrEqual(
        BATCH_RIDER_PROXIMITY_KM,
      );
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR),
        orderB: makeCandidate('b', NORTH_NEAR),
        rider: makeRider('rider-1', location),
        resto: RESTO,
      });
      expect(result.eligible).toBe(true);
    });

    it('should reject a rider 1.2 km from the restaurant', () => {
      const location: LatLng = { lat: 24.8008, lng: 79.35 };
      expect(haversineKm(location, RESTO)).toBeGreaterThan(
        BATCH_RIDER_PROXIMITY_KM,
      );
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR),
        orderB: makeCandidate('b', NORTH_NEAR),
        rider: makeRider('rider-1', location),
        resto: RESTO,
      });
      expect(result.eligible).toBe(false);
      expect(result.reason).toBe('rider too far from restaurant');
    });

    it('should reject when rider location is unknown', () => {
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR),
        orderB: makeCandidate('b', NORTH_NEAR),
        rider: makeRider('rider-1', null),
        resto: RESTO,
      });
      expect(result.eligible).toBe(false);
      expect(result.reason).toBe('rider location unknown');
    });
  });

  describe('isBatchable order-state rules', () => {
    it('should accept anchor A in preparing status', () => {
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR, 'preparing'),
        orderB: makeCandidate('b', NORTH_NEAR),
        rider: riderAtStore,
        resto: RESTO,
      });
      expect(result.eligible).toBe(true);
    });

    it('should accept anchor A in ready status', () => {
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR, 'ready'),
        orderB: makeCandidate('b', NORTH_NEAR),
        rider: riderAtStore,
        resto: RESTO,
      });
      expect(result.eligible).toBe(true);
    });

    it('should never accept anchor A once out for delivery', () => {
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR, 'out_for_delivery'),
        orderB: makeCandidate('b', NORTH_NEAR),
        rider: riderAtStore,
        resto: RESTO,
      });
      expect(result.eligible).toBe(false);
      expect(result.reason).toBe('A already out for delivery');
    });

    it('should reject anchor A held by a different rider', () => {
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-2', NORTH_FAR),
        orderB: makeCandidate('b', NORTH_NEAR),
        rider: riderAtStore,
        resto: RESTO,
      });
      expect(result.eligible).toBe(false);
      expect(result.reason).toBe('A not held by rider');
    });

    it('should reject B that is not ready', () => {
      const notReady = makeOrder({
        id: 'b',
        order_status: 'preparing',
        lat: NORTH_NEAR.lat,
        lng: NORTH_NEAR.lng,
      });
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR),
        orderB: notReady,
        rider: riderAtStore,
        resto: RESTO,
      });
      expect(result.eligible).toBe(false);
      expect(result.reason).toBe('B not ready');
    });

    it('should reject B that is already assigned', () => {
      const assigned = makeCandidate('b', NORTH_NEAR);
      assigned.rider_id = 'rider-9';
      const result = isBatchable({
        orderA: makeAnchor('a', 'rider-1', NORTH_FAR),
        orderB: assigned,
        rider: riderAtStore,
        resto: RESTO,
      });
      expect(result.eligible).toBe(false);
      expect(result.reason).toBe('B already assigned');
    });

    it('should reject already-batched orders', () => {
      const batchedA = makeAnchor('a', 'rider-1', NORTH_FAR);
      batchedA.batch_id = 'batch-1';
      expect(
        isBatchable({
          orderA: batchedA,
          orderB: makeCandidate('b', NORTH_NEAR),
          rider: riderAtStore,
          resto: RESTO,
        }).eligible,
      ).toBe(false);
      const batchedB = makeCandidate('b', NORTH_NEAR);
      batchedB.batch_id = 'batch-1';
      expect(
        isBatchable({
          orderA: makeAnchor('a', 'rider-1', NORTH_FAR),
          orderB: batchedB,
          rider: riderAtStore,
          resto: RESTO,
        }).eligible,
      ).toBe(false);
    });
  });

  describe('suggestStops', () => {
    it('should order the nearer-to-resto stop first', () => {
      const far = makeAnchor('a', 'rider-1', NORTH_FAR);
      const near = makeCandidate('b', NORTH_NEAR);
      expect(suggestStops(far, near, RESTO)).toEqual(['b', 'a']);
      expect(suggestStops(near, far, RESTO)).toEqual(['b', 'a']);
    });

    it('should keep A first on an exact distance tie', () => {
      const first = makeAnchor('a', 'rider-1', NORTH_FAR);
      const second = makeCandidate('b', { ...NORTH_FAR });
      expect(suggestStops(first, second, RESTO)).toEqual(['a', 'b']);
    });
  });

  describe('getBatchRecommendation', () => {
    it('should pick the anchor with the smallest angular diff', () => {
      const orderB = makeCandidate('b', NORTH_NEAR);
      const bestAnchor = makeAnchor('a-best', 'rider-1', NORTH_FAR);
      const worseAnchor = makeAnchor('a-worse', 'rider-2', EAST_FAR);
      const result = getBatchRecommendation({
        orderB,
        anchors: [worseAnchor, bestAnchor],
        riders: [riderAtStore, makeRider('rider-2', { ...RESTO })],
        resto: RESTO,
      });
      expect(result).not.toBeNull();
      expect(result?.orderBId).toBe('b');
      expect(result?.riderId).toBe('rider-1');
      expect(result?.orderAId).toBe('a-best');
      expect(result?.ownerSaving).toBeGreaterThanOrEqual(0);
    });

    it('should break angular ties by earliest accept time', () => {
      const orderB = makeCandidate('b', NORTH_NEAR);
      const late = makeAnchor('a-late', 'rider-1', NORTH_FAR);
      late.rider_accepted_at = '2026-09-10T12:10:00Z';
      const early = makeAnchor('a-early', 'rider-2', { ...NORTH_FAR });
      early.rider_accepted_at = '2026-09-10T12:00:00Z';
      const result = getBatchRecommendation({
        orderB,
        anchors: [late, early],
        riders: [riderAtStore, makeRider('rider-2', { ...RESTO })],
        resto: RESTO,
      });
      expect(result?.orderAId).toBe('a-early');
      expect(result?.riderId).toBe('rider-2');
    });

    it('should compute ownerSaving from solo legs minus the shared trip', () => {
      const orderA = makeAnchor('a', 'rider-1', NORTH_FAR);
      orderA.distance_km = 2.2;
      const orderB = makeCandidate('b', NORTH_NEAR);
      orderB.distance_km = 1.1;
      const result = getBatchRecommendation({
        orderB,
        anchors: [orderA],
        riders: [riderAtStore],
        resto: RESTO,
      });
      expect(result?.ownerSaving).toBe(4);
    });

    it('should return null when no anchor matches', () => {
      const orderB = makeCandidate('b', NORTH_NEAR);
      const result = getBatchRecommendation({
        orderB,
        anchors: [makeAnchor('a', 'rider-1', SOUTH_FAR)],
        riders: [riderAtStore],
        resto: RESTO,
      });
      expect(result).toBeNull();
    });

    it('should return null for a B that is not a ready unassigned order', () => {
      const assigned = makeCandidate('b', NORTH_NEAR);
      assigned.rider_id = 'rider-9';
      expect(
        getBatchRecommendation({
          orderB: assigned,
          anchors: [makeAnchor('a', 'rider-1', NORTH_FAR)],
          riders: [riderAtStore],
          resto: RESTO,
        }),
      ).toBeNull();
    });
  });

  describe('ownerSaving guard', () => {
    it('should never report a negative saving', () => {
      const orderA = makeAnchor('a', 'rider-1', NORTH_FAR);
      orderA.distance_km = 2.2;
      const orderB = makeCandidate('b', SOUTH_FAR);
      orderB.distance_km = 2.2;
      expect(estimateOwnerSaving(orderA, orderB, RESTO)).toBe(0);
    });
  });

  describe('batch size and detour constants', () => {
    it('should cap MVP batches at 2 stops', () => {
      expect(BATCH_MAX_SIZE).toBe(2);
    });

    it('should gate 3-stop unlocks behind the detour ratio', () => {
      expect(meetsDetourGuard(5, 4)).toBe(true);
      expect(meetsDetourGuard(5.6, 4)).toBe(true);
      expect(meetsDetourGuard(6, 4)).toBe(false);
      expect(BATCH_MAX_DETOUR_RATIO).toBe(1.4);
    });
  });
});
