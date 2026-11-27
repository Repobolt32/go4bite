// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from '@/app/t/[token]/route';
import { signTrackingToken } from '@/lib/trackingToken';

describe('/t/[token] redirect route (VC-2.3)', () => {
  const ORDER_ID = '123e4567-e89b-12d3-a456-426614174000';

  beforeEach(() => {
    vi.stubEnv('JWT_SECRET', 'test-jwt-secret-must-be-at-least-32-chars-long');
    vi.stubEnv('NEXT_PUBLIC_RESTO_APP_URL', 'https://resto.example.com');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('307-redirects valid token to /track/order/{id}?t={token} with no-store', async () => {
    const token = await signTrackingToken(ORDER_ID);
    const req = new NextRequest(`https://resto.example.com/t/${token}`);

    const res = await GET(req, { params: Promise.resolve({ token }) });

    expect(res.status).toBe(307);
    expect(res.headers.get('Cache-Control')).toBe('no-store');

    const location = res.headers.get('location');
    expect(location).toBe(
      `https://resto.example.com/track/order/${encodeURIComponent(ORDER_ID)}?t=${encodeURIComponent(token)}`
    );
  });

  it('returns 410 Gone with no-store for invalid token', async () => {
    const req = new NextRequest('https://resto.example.com/t/garbage-token');
    const res = await GET(req, { params: Promise.resolve({ token: 'garbage-token' }) });

    expect(res.status).toBe(410);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('returns 410 Gone for missing token', async () => {
    const req = new NextRequest('https://resto.example.com/t/');
    const res = await GET(req, { params: Promise.resolve({ token: '' }) });

    expect(res.status).toBe(410);
  });
});
