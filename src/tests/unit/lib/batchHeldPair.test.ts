import { describe, it, expect } from 'vitest';
import {
  isHeldPairBatchable,
  findLostBatchPairs,
  estimateOwnerSaving,
  type BatchableOrder,
} from '@/lib/batch';

const RESTO = { lat: 24.79, lng: 85.01 };
const RIDER_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const OTHER_RIDER_ID = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';

// Same-direction stops (northeast of resto, a few hundred metres apart).
const STOP_A = { lat: 24.8, lng: 85.02 };
const STOP_B = { lat: 24.806, lng: 85.026 };
// Opposite-direction stop (southwest of resto).
const STOP_OPPOSITE = { lat: 24.78, lng: 85.0 };

function heldSolo(
  overrides: Partial<BatchableOrder> & { id: string },
): BatchableOrder {
  return {
    order_status: 'ready',
    rider_id: RIDER_ID,
    batch_id: null,
    lat: STOP_A.lat,
    lng: STOP_A.lng,
    distance_km: 1.5,
    rider_accepted_at: '2026-05-31T10:00:00.000Z',
    food_ready_at: null,
    ...overrides,
  };
}

describe('isHeldPairBatchable', () => {
  it('accepts an eligible same-rider preparing|ready pair', () => {
    const result = isHeldPairBatchable({
      orderA: heldSolo({ id: 'order-a', order_status: 'preparing', ...STOP_A }),
      orderB: heldSolo({ id: 'order-b', order_status: 'ready', ...STOP_B }),
      resto: RESTO,
    });
    expect(result.eligible).toBe(true);
  });

  it('rejects opposite-direction pairs (>90° angular diff)', () => {
    const result = isHeldPairBatchable({
      orderA: heldSolo({ id: 'order-a', ...STOP_A }),
      orderB: heldSolo({ id: 'order-b', ...STOP_OPPOSITE }),
      resto: RESTO,
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/direction mismatch/);
  });

  it('rejects pairs held by different riders', () => {
    const result = isHeldPairBatchable({
      orderA: heldSolo({ id: 'order-a', ...STOP_A }),
      orderB: heldSolo({
        id: 'order-b',
        rider_id: OTHER_RIDER_ID,
        ...STOP_B,
      }),
      resto: RESTO,
    });
    expect(result.eligible).toBe(false);
  });

  it('rejects when either order is out for delivery', () => {
    const ofdA = isHeldPairBatchable({
      orderA: heldSolo({ id: 'order-a', order_status: 'out_for_delivery', ...STOP_A }),
      orderB: heldSolo({ id: 'order-b', ...STOP_B }),
      resto: RESTO,
    });
    expect(ofdA.eligible).toBe(false);

    const ofdB = isHeldPairBatchable({
      orderA: heldSolo({ id: 'order-a', ...STOP_A }),
      orderB: heldSolo({ id: 'order-b', order_status: 'out_for_delivery', ...STOP_B }),
      resto: RESTO,
    });
    expect(ofdB.eligible).toBe(false);
  });

  it('blocks pairs with missing stop coordinates', () => {
    const result = isHeldPairBatchable({
      orderA: heldSolo({ id: 'order-a', ...STOP_A }),
      orderB: heldSolo({ id: 'order-b', lat: null, lng: null }),
      resto: RESTO,
    });
    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/missing stop coordinates/);
  });

  it('rejects already-batched orders', () => {
    const result = isHeldPairBatchable({
      orderA: heldSolo({ id: 'order-a', ...STOP_A }),
      orderB: heldSolo({ id: 'order-b', batch_id: 'some-batch', ...STOP_B }),
      resto: RESTO,
    });
    expect(result.eligible).toBe(false);
  });
});

describe('findLostBatchPairs', () => {
  it('finds the eligible pair among one rider\'s held solos', () => {
    const pairs = findLostBatchPairs(
      [
        heldSolo({ id: 'order-a', order_status: 'preparing', ...STOP_A }),
        heldSolo({ id: 'order-b', order_status: 'ready', ...STOP_B }),
      ],
      RESTO,
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({
      riderId: RIDER_ID,
      orderAId: 'order-a',
      orderBId: 'order-b',
    });
    expect(pairs[0].lostSaving).toBe(
      estimateOwnerSaving(
        heldSolo({ id: 'order-a', order_status: 'preparing', ...STOP_A }),
        heldSolo({ id: 'order-b', order_status: 'ready', ...STOP_B }),
        RESTO,
      ),
    );
  });

  it('returns no pairs across different riders', () => {
    const pairs = findLostBatchPairs(
      [
        heldSolo({ id: 'order-a', ...STOP_A }),
        heldSolo({ id: 'order-b', rider_id: OTHER_RIDER_ID, ...STOP_B }),
      ],
      RESTO,
    );
    expect(pairs).toEqual([]);
  });

  it('returns no pairs for opposite-direction held solos', () => {
    const pairs = findLostBatchPairs(
      [
        heldSolo({ id: 'order-a', ...STOP_A }),
        heldSolo({ id: 'order-b', ...STOP_OPPOSITE }),
      ],
      RESTO,
    );
    expect(pairs).toEqual([]);
  });
});
