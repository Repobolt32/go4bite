import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockPaymentsFetch: vi.fn(),
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: { from: mocks.mockFrom },
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), log: vi.fn() },
}));

vi.mock('@/lib/razorpay', () => ({
  getRazorpayClient: vi.fn(async () => ({ payments: { fetch: mocks.mockPaymentsFetch } })),
}));

import { processRazorpayEvent } from '@/lib/webhookHandlers';

function missingOrderLookup() {
  const single = vi.fn().mockResolvedValue({ data: null, error: { message: 'Not found', code: 'PGRST116' } });
  const eq = vi.fn().mockReturnValue({ single });
  const select = vi.fn().mockReturnValue({ eq });
  mocks.mockFrom.mockReturnValue({ select });
}

function dbErrorLookup() {
  const single = vi.fn().mockResolvedValue({ data: null, error: { message: 'connection reset' } });
  const eq = vi.fn().mockReturnValue({ single });
  const select = vi.fn().mockReturnValue({ eq });
  mocks.mockFrom.mockReturnValue({ select });
}

describe('processRazorpayEvent ledger outcomes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('WEB-005: acks payment.failed for an unknown order and returns the reason for the ledger', async () => {
    missingOrderLookup();

    const result = await processRazorpayEvent({
      event: 'payment.failed',
      payload: { payment: { entity: { id: 'pay_unknown', order_id: 'rzp_missing' } } },
    });

    expect(result.status).toBe(200);
    expect(result.ledgerNote).toContain('rzp_missing');
  });

  it('WEB-005: keeps payment.failed retryable when the order lookup errors', async () => {
    dbErrorLookup();

    const result = await processRazorpayEvent({
      event: 'payment.failed',
      payload: { payment: { entity: { id: 'pay_unknown', order_id: 'rzp_missing' } } },
    });

    expect(result.status).toBe(500);
    expect(result.ledgerNote).toBeUndefined();
  });

  it('WEB-005: keeps payment.captured for an unknown order retryable', async () => {
    missingOrderLookup();

    const result = await processRazorpayEvent({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_unknown', order_id: 'rzp_missing' } } },
    });

    expect(result.status).toBe(500);
    expect(result.ledgerNote).toBeUndefined();
  });

  it('WEB-012: acks an orphan refund and returns the orphan reason for the ledger', async () => {
    missingOrderLookup();

    const result = await processRazorpayEvent({
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_orphan', payment_id: 'pay_orphan', status: 'processed' } } },
    });

    expect(result.status).toBe(200);
    expect(result.ledgerNote).toContain('pay_orphan');
  });

  it('WEB-012: keeps a refund retryable when the order lookup errors', async () => {
    dbErrorLookup();

    const result = await processRazorpayEvent({
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_orphan', payment_id: 'pay_orphan', status: 'processed' } } },
    });

    expect(result.status).toBe(500);
    expect(result.ledgerNote).toBeUndefined();
  });
});

describe('payment.captured stamps the release anchor (issue #40)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mockFrom.mockReset();
    mocks.mockPaymentsFetch.mockReset();
    mocks.mockPaymentsFetch.mockResolvedValue({
      id: 'pay_1',
      status: 'captured',
      amount: 45000,
      amount_refunded: 0,
    });
  });

  function orderLookup(order: Record<string, unknown>) {
    const single = vi.fn().mockResolvedValue({ data: order, error: null });
    const eq = vi.fn().mockReturnValue({ single });
    return { select: vi.fn().mockReturnValue({ eq }) };
  }

  it('stamps paid_at on the pending -> paid transition', async () => {
    const updateNeq = vi.fn().mockResolvedValue({ error: null, count: 1 });
    const updateIn = vi.fn().mockReturnValue({ neq: updateNeq });
    const updateEq = vi.fn().mockReturnValue({ in: updateIn });
    const update = vi.fn().mockReturnValue({ eq: updateEq });

    mocks.mockFrom
      .mockReturnValueOnce(
        orderLookup({
          id: 'order-1',
          payment_status: 'pending',
          order_status: 'confirmed',
          cancelled_by: null,
          total_amount: 450,
          restaurant_id: null,
          razorpay_payment_id: null,
        }),
      )
      .mockReturnValueOnce({ update });

    const result = await processRazorpayEvent({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_1', order_id: 'rzp_1' } } },
    });

    expect(result.status).toBe(200);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_status: 'paid',
        order_status: 'confirmed',
        paid_at: expect.any(String),
      }),
      { count: 'exact' },
    );
  });

  it('stamps paid_at on the revived auto-cancelled order', async () => {
    const reviveSingle = vi.fn().mockResolvedValue({ data: { id: 'order-1' }, error: null });
    const reviveSelect = vi.fn().mockReturnValue({ single: reviveSingle });
    const reviveIn = vi.fn().mockReturnValue({ select: reviveSelect });
    const reviveEq2 = vi.fn().mockReturnValue({ in: reviveIn });
    const reviveEq = vi.fn().mockReturnValue({ eq: reviveEq2 });
    const reviveUpdate = vi.fn().mockReturnValue({ eq: reviveEq });

    mocks.mockFrom
      .mockReturnValueOnce(
        orderLookup({
          id: 'order-1',
          payment_status: 'failed',
          order_status: 'cancelled',
          cancelled_by: 'auto',
          total_amount: 450,
          restaurant_id: null,
          razorpay_payment_id: null,
        }),
      )
      .mockReturnValueOnce({ update: reviveUpdate });

    const result = await processRazorpayEvent({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_1', order_id: 'rzp_1' } } },
    });

    expect(result.status).toBe(200);
    expect(reviveUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_status: 'paid',
        order_status: 'confirmed',
        paid_at: expect.any(String),
      }),
    );
  });
});
