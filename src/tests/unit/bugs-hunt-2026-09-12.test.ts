import { describe, it, expect } from 'vitest';
import { applyOffers, validateOfferConfig } from '@/lib/offers';
import {
  isBatchable,
  meetsDetourGuard,
  estimateOwnerSaving,
  haversineKm,
  type BatchableOrder,
  type LatLng,
} from '@/lib/batch';
import { calculateRiderEarning, calculateDeliveryFee } from '@/lib/pricing';

const RESTO: LatLng = { lat: 24.7975, lng: 85.0100 };
const KM_PER_DEG_LAT = 111.19;
const KM_PER_DEG_LNG_AT_RESTO = 111.19 * Math.cos((RESTO.lat * Math.PI) / 180);

function stopAtBearing(km: number, bearingDeg: number): LatLng {
  const rad = (bearingDeg * Math.PI) / 180;
  const dLat = (km * Math.cos(rad)) / KM_PER_DEG_LAT;
  const dLng = (km * Math.sin(rad)) / KM_PER_DEG_LNG_AT_RESTO;
  return { lat: RESTO.lat + dLat, lng: RESTO.lng + dLng };
}

function makeOrder(partial: Partial<BatchableOrder> & { id: string }): BatchableOrder {
  return {
    order_status: 'ready',
    rider_id: null,
    batch_id: null,
    lat: null,
    lng: null,
    distance_km: null,
    ...partial,
  };
}

describe('BUG-028 FIX: max_amount must be validated and never increase payable total', () => {
  it('validateOfferConfig rejects max_amount: -50 (negative)', () => {
    const result = validateOfferConfig('discount_percent', {
      percent: 10,
      max_amount: -50,
    });
    expect(result.valid).toBe(false);
  });

  it('applyOffers clamps discount at 0 — a ₹100 order never pays ₹180', () => {
    const result = applyOffers(100, 30, [
      { id: 'o1', type: 'discount_percent', config: { percent: 10, max_amount: -50 } },
    ]);
    expect(result.discountAmount).toBe(0);
    expect(result.finalTotal).toBe(130);
  });
});

describe('BUG-028 FIX: corrupt max_amount never yields NaN totals', () => {
  it('max_amount: "abc" (type-corrupt row) is ignored, discount stays 10% of subtotal', () => {
    const result = applyOffers(100, 30, [
      {
        id: 'o1',
        type: 'discount_percent',
        config: { percent: 10, max_amount: 'abc' as unknown as number },
      },
    ]);
    expect(Number.isNaN(result.discountAmount)).toBe(false);
    expect(Number.isNaN(result.finalTotal)).toBe(false);
    expect(result.discountAmount).toBe(10);
    expect(result.finalTotal).toBe(120);
  });
});

describe('BUG-028 FIX: percent discounts round to whole rupees', () => {
  it('10% of ₹333 yields ₹33 (rounded), final total ₹300', () => {
    const result = applyOffers(333, 30, [
      { id: 'o1', type: 'discount_percent', config: { percent: 10 } },
    ]);
    expect(result.discountAmount).toBe(33);
    expect(result.finalTotal).toBe(330);
  });
});

describe('BUG-PROOF BUG-001: batch combine gates (detour + savings) not enforced', () => {
  const km = 4.8;
  const stopA = stopAtBearing(km, 0);
  const stopB = stopAtBearing(km, 70);
  const distA = haversineKm(RESTO, stopA);
  const distB = haversineKm(RESTO, stopB);
  const tripKm = haversineKm(RESTO, stopA) + haversineKm(stopA, stopB);

  const orderA = makeOrder({
    id: 'a',
    order_status: 'preparing',
    rider_id: 'rider-1',
    lat: stopA.lat,
    lng: stopA.lng,
  });
  const orderB = makeOrder({
    id: 'b',
    order_status: 'ready',
    rider_id: null,
    lat: stopB.lat,
    lng: stopB.lng,
  });
  const rider = { id: 'rider-1', current_location: { lat: RESTO.lat + 0.1 / KM_PER_DEG_LAT, lng: RESTO.lng } };

  it('slab sanity: both solo legs sit in the flat-fee slab (fee 45, earning 55)', () => {
    expect(calculateDeliveryFee(distA)).toBe(45);
    expect(calculateDeliveryFee(distB)).toBe(45);
    expect(calculateRiderEarning(distA)).toBe(55);
    expect(calculateRiderEarning(distB)).toBe(55);
  });

  it('BUG-001d: isBatchable ELIGIBLE for a 70-degree pair whose detour guard fails', () => {
    expect(distA).toBeGreaterThan(2);
    expect(distA).toBeLessThanOrEqual(5);
    const eligibility = isBatchable({ orderA, orderB, rider, resto: RESTO });
    expect(eligibility.eligible).toBe(true);
    expect(meetsDetourGuard(tripKm, Math.max(distA, distB))).toBe(false);
  });

  it('BUG-001c semantics: if meetsDetourGuard were wired, this pair would be blocked', () => {
    expect(tripKm).toBeGreaterThan(1.4 * Math.max(distA, distB));
  });

  it('BUG-001b: raw combine saving is NEGATIVE but estimateOwnerSaving clamps it to 0', () => {
    const soloTotal = calculateRiderEarning(distA) + calculateRiderEarning(distB);
    const tripEarning =
      calculateDeliveryFee(distA) + calculateDeliveryFee(distB) + Math.ceil(tripKm) * 2;
    expect(tripEarning).toBeGreaterThan(soloTotal);
    expect(estimateOwnerSaving(orderA, orderB, RESTO)).toBe(0);
  });
});

describe('BUG-PROOF: meetsDetourGuard intended semantics (dead code today)', () => {
  it('rejects trips longer than 1.4x longest solo leg, accepts within', () => {
    expect(meetsDetourGuard(11, 5)).toBe(false);
    expect(meetsDetourGuard(7, 5)).toBe(true);
  });
});
