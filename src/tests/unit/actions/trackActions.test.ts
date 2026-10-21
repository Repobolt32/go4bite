import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  mockEq: vi.fn(),
  mockSelect: vi.fn(),
  mockLimit: vi.fn(),
  mockOrder: vi.fn(),
  mockSingle: vi.fn(),
  mockUpdate: vi.fn(),
  mockFrom: vi.fn(),
  mockCookies: vi.fn(),
}));

const authMocks = vi.hoisted(() => ({
  verifyCustomerSession: vi.fn(),
}));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: mocks.mockFrom,
  },
}));

vi.mock('@/lib/auth', () => ({
  verifyCustomerSession: authMocks.verifyCustomerSession,
}));

vi.mock('next/headers', () => ({
  cookies: () => mocks.mockCookies(),
}));

import { getOrdersByPhone, getOrderById } from '@/app/actions/trackActions';

const VALID_UUID = '11111111-1111-1111-1111-111111111111';

describe('trackActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMocks.verifyCustomerSession.mockResolvedValue({ success: true, session: { phone: '1234567890', orderIds: ['1', '2', 'order-1', VALID_UUID] } });
    const chain = {
      select: mocks.mockSelect,
      eq: mocks.mockEq,
      order: mocks.mockOrder,
      limit: mocks.mockLimit,
      single: mocks.mockSingle,
      update: mocks.mockUpdate,
    };
    mocks.mockFrom.mockReturnValue(chain);
    mocks.mockSelect.mockReturnValue(chain);
    mocks.mockUpdate.mockReturnValue(chain);
  });

  describe('getOrdersByPhone', () => {
    it('should return orders sorted with active first', async () => {
      const mockData = [
        { id: '1', friendly_id: 'F001', order_status: 'delivered', total_amount: 200, created_at: '2025-01-01', items: [] },
        { id: '2', friendly_id: 'F002', order_status: 'confirmed', total_amount: 300, created_at: '2025-01-02', items: [] },
      ];
      mocks.mockSelect.mockReturnValue({ eq: () => ({ in: () => ({ order: () => ({ limit: () => Promise.resolve({ data: mockData, error: null }) }) }) }) });

      const result = await getOrdersByPhone('1234567890');
      expect(result).toHaveLength(2);
      expect(result[0].id).toBe('2'); // Active first
    });

    it('should return empty array on error', async () => {
      mocks.mockSelect.mockReturnValue({ eq: () => ({ in: () => ({ order: () => ({ limit: () => Promise.resolve({ data: null, error: { message: 'DB error' } }) }) }) }) });

      const result = await getOrdersByPhone('1234567890');
      expect(result).toEqual([]);
    });

    it('BUG-041: a raw phone number alone is not a credential', async () => {
      authMocks.verifyCustomerSession.mockResolvedValue({ success: false, session: null });

      const result = await getOrdersByPhone('1234567890');
      expect(result).toEqual([]);
      expect(mocks.mockSelect).not.toHaveBeenCalled();
    });

    it('BUG-041: a signed session for a different phone cannot enumerate orders', async () => {
      authMocks.verifyCustomerSession.mockResolvedValue({ success: true, session: { phone: '9999999999', orderIds: ['order-1'], phoneVerified: true } });

      const result = await getOrdersByPhone('1234567890');
      expect(result).toEqual([]);
      expect(mocks.mockSelect).not.toHaveBeenCalled();
    });

    it('BUG-048: returns empty array early when session has no authorized order ids', async () => {
      authMocks.verifyCustomerSession.mockResolvedValue({ success: true, session: { phone: '1234567890', orderIds: [] } });

      const result = await getOrdersByPhone('1234567890');
      expect(result).toEqual([]);
      // No phantom zero-UUID sentinel query is issued at all.
      expect(mocks.mockSelect).not.toHaveBeenCalled();
    });
  });

  describe('getOrderById', () => {
    it('returns the order when the signed customer session includes this order id', async () => {
      const mockData = { id: VALID_UUID, friendly_id: 'F001', order_status: 'created', total_amount: 200, customer_phone: '1234567890', items: '[{"name":"Pizza","quantity":1}]' };
      mocks.mockSelect.mockReturnValue({ eq: () => ({ single: () => Promise.resolve({ data: mockData, error: null }) }) });

      const result = await getOrderById(VALID_UUID);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.order.id).toBe(VALID_UUID);
      }
    });

    it('P2: the order UUID alone is not a credential — no session returns not_found with zero DB access', async () => {
      authMocks.verifyCustomerSession.mockResolvedValue({ success: false, error: 'Unauthorized' });

      const result = await getOrderById(VALID_UUID);
      expect(result).toEqual({ success: false, reason: 'not_found' });
      expect(mocks.mockSelect).not.toHaveBeenCalled();
    });

    it('P2: a session scoped to another order cannot read this order', async () => {
      authMocks.verifyCustomerSession.mockResolvedValue({
        success: true,
        session: { phone: '1234567890', orderIds: ['different-order'], phoneVerified: false },
      });

      const result = await getOrderById(VALID_UUID);
      expect(result).toEqual({ success: false, reason: 'not_found' });
      expect(mocks.mockSelect).not.toHaveBeenCalled();
    });

    it('P2: a phone-verified session for another phone cannot read this order', async () => {
      authMocks.verifyCustomerSession.mockResolvedValue({
        success: true,
        session: { phone: '9999999999', orderIds: [VALID_UUID], phoneVerified: true },
      });
      const mockData = { id: VALID_UUID, order_status: 'created', customer_phone: '1234567890', items: '[]' };
      mocks.mockSelect.mockReturnValue({ eq: () => ({ single: () => Promise.resolve({ data: mockData, error: null }) }) });

      const result = await getOrderById(VALID_UUID);
      expect(result).toEqual({ success: false, reason: 'not_found' });
    });

    it('rejects a non-UUID id as not_found without querying the DB', async () => {
      const result = await getOrderById('order-1');
      expect(result).toEqual({ success: false, reason: 'not_found' });
      expect(mocks.mockSelect).not.toHaveBeenCalled();
    });

    it('maps a missing-row PGRST116 error to not_found', async () => {
      mocks.mockSelect.mockReturnValue({ eq: () => ({ single: () => Promise.resolve({ data: null, error: { code: 'PGRST116', message: 'no rows' } }) }) });

      const result = await getOrderById(VALID_UUID);
      expect(result).toEqual({ success: false, reason: 'not_found' });
    });

    it('surfaces an unexpected DB error as server_error (not a silent null)', async () => {
      mocks.mockSelect.mockReturnValue({ eq: () => ({ single: () => Promise.resolve({ data: null, error: { code: '08006', message: 'connection failure' } }) }) });

      const result = await getOrderById(VALID_UUID);
      expect(result).toEqual({ success: false, reason: 'server_error' });
    });

    it('should not expose internal columns (batch_id, deleted_at, razorpay_payment_id)', async () => {
      const mockData = { id: VALID_UUID, customer_phone: '1234567890', order_status: 'created', total_amount: 200, items: '[]' };
      mocks.mockSelect.mockReturnValue({ eq: () => ({ single: () => Promise.resolve({ data: mockData, error: null }) }) });

      await getOrderById(VALID_UUID);

      // Verify select was called with explicit columns, not '*'
      const selectCall = mocks.mockSelect.mock.calls[0]?.[0];
      expect(selectCall).not.toBe('*');
      expect(selectCall).toContain('id');
      expect(selectCall).not.toContain('batch_id');
      expect(selectCall).not.toContain('deleted_at');
      expect(selectCall).not.toContain('razorpay_payment_id');
    });
  });
});
