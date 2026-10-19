import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => {
  // Chain supports .select().eq().single() and .select().eq() (list)
  const single = vi.fn();
  const eq = vi.fn();
  const select = vi.fn();
  const from = vi.fn();
  return { from, select, eq, single };
});
const auth = vi.hoisted(() => ({ verifyCustomerSession: vi.fn(), verifyAdminSession: vi.fn() }));
const rl = vi.hoisted(() => ({ rateLimit: vi.fn(() => ({ allowed: true })) }));

vi.mock('@/lib/supabaseAdmin', () => ({ supabaseAdmin: { from: mocks.from } }));
vi.mock('@/lib/auth', () => ({
  verifyCustomerSession: auth.verifyCustomerSession,
  verifyAdminSession: auth.verifyAdminSession,
}));
vi.mock('@/lib/rateLimit', () => ({ rateLimit: rl.rateLimit }));
vi.mock('next/headers', () => ({ headers: vi.fn().mockResolvedValue({ get: () => null }) }));

import { getDishRatingSummary, getDishRatingBreakdown } from '@/app/actions/ratingActions';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getDishRatingSummary', () => {
  it('only returns dishes at/above the threshold, averaged', async () => {
    // app_settings read -> threshold 3 ; dish_ratings read -> 4 rows across 2 dishes
    mocks.from.mockImplementation((table: string) => {
      if (table === 'app_settings') {
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { rating_display_threshold: 3 }, error: null }) }) }) };
      }
      return {
        select: () => ({
          // getDishRatingSummary awaits `.select(...)` directly
          then: (resolve: (v: unknown) => void) => resolve({
            data: [
              { menu_item_id: 'a', rating: 4 },
              { menu_item_id: 'a', rating: 5 },
              { menu_item_id: 'a', rating: 3 },
              { menu_item_id: 'b', rating: 5 },
            ],
            error: null,
          }),
        }),
      };
    });

    const res = await getDishRatingSummary();
    expect(res.success).toBe(true);
    expect(res.data?.threshold).toBe(3);
    expect(res.data?.ratings['a']).toEqual({ average: 4, count: 3 });
    expect(res.data?.ratings['b']).toBeUndefined(); // below threshold
  });
});

describe('getDishRatingBreakdown', () => {
  it('requires an admin session', async () => {
    auth.verifyAdminSession.mockResolvedValue({ success: false, error: 'Unauthorized' });
    const res = await getDishRatingBreakdown();
    expect(res.success).toBe(false);
  });
});
