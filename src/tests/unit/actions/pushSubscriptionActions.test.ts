import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('next/headers', () => ({ cookies: vi.fn(async () => ({ get: () => ({ value: 'tok' }) })) }));
vi.mock('@/lib/supabaseAdmin', () => ({ supabaseAdmin: { from: vi.fn() } }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn() } }));

const getSession = vi.fn();
vi.mock('@/app/actions/riderActions.server', () => ({
  getRiderSession: (...a: unknown[]) => getSession(...(a as [])),
}));

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { savePushSubscription, deletePushSubscription } from '@/app/actions/pushSubscriptionActions';

const fromMock = vi.mocked(supabaseAdmin.from);

beforeEach(() => {
  fromMock.mockReset();
  getSession.mockReset();
  getSession.mockResolvedValue({ success: true, rider: { id: '715b7303-df37-4d14-a005-fbc5131ddd76', name: 'akki', phone: '9876543210' }, token: 'tok' });
});

describe('savePushSubscription', () => {
  it('rejects unauthenticated riders', async () => {
    getSession.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });
    const res = await savePushSubscription({ platform: 'web', token: 'https://push.example/1', p256dh: 'p', auth: 'a' });
    expect(res.success).toBe(false);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('rejects short tokens', async () => {
    const res = await savePushSubscription({ platform: 'native', token: 'short' });
    expect(res.success).toBe(false);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('rejects non-https endpoints for the web platform', async () => {
    const res = await savePushSubscription({ platform: 'web', token: 'http://insecure.example/1' });
    expect(res.success).toBe(false);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('upserts a valid subscription keyed on token', async () => {
    const upsert = vi.fn(async () => ({ error: null }));
    fromMock.mockReturnValue({ upsert } as never);

    const res = await savePushSubscription({
      platform: 'web',
      token: 'https://push.example/1',
      p256dh: 'p',
      auth: 'a',
    });

    expect(res.success).toBe(true);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ rider_id: '715b7303-df37-4d14-a005-fbc5131ddd76', platform: 'web', token: 'https://push.example/1' }),
      { onConflict: 'token' },
    );
  });
});

describe('deletePushSubscription', () => {
  it('requires a session', async () => {
    getSession.mockResolvedValueOnce({ success: false, error: 'Unauthorized' });
    const res = await deletePushSubscription('https://push.example/1');
    expect(res.success).toBe(false);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('deletes the caller subscription by token', async () => {
    const chain = { delete: vi.fn(() => chain), eq: vi.fn(async () => ({ error: null })) };
    fromMock.mockReturnValue(chain as never);
    const res = await deletePushSubscription('https://push.example/1');
    expect(res.success).toBe(true);
    expect(chain.eq).toHaveBeenCalledWith('token', 'https://push.example/1');
  });
});
