import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ from: vi.fn() }));

vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: { from: db.from },
}));

import { loadCancellationFee } from '@/lib/orderSettings';

describe('loadCancellationFee (fail-open)', () => {
  beforeEach(() => db.from.mockReset());

  it('returns the configured fee', async () => {
    db.from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { cancellation_fee: 30 }, error: null }),
    });
    await expect(loadCancellationFee()).resolves.toBe(30);
  });

  it('returns 0 (env default) when the row is missing', async () => {
    db.from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    });
    await expect(loadCancellationFee()).resolves.toBe(0);
  });

  it('returns 0 on a DB error (fail-open)', async () => {
    db.from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: { message: 'boom' } }),
    });
    await expect(loadCancellationFee()).resolves.toBe(0);
  });

  it('returns 0 when the chain throws', async () => {
    db.from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockRejectedValue(new Error('chain missing')),
    });
    await expect(loadCancellationFee()).resolves.toBe(0);
  });

  it('falls back to 0 when DB value is negative or non-numeric', async () => {
    db.from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { cancellation_fee: -10 }, error: null }),
    });
    await expect(loadCancellationFee()).resolves.toBe(0);

    db.from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { cancellation_fee: 'bad' }, error: null }),
    });
    await expect(loadCancellationFee()).resolves.toBe(0);
  });
});

