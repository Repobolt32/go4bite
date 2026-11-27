import { NextRequest, NextResponse } from 'next/server';
import { verifyTrackingToken } from '@/lib/trackingToken';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> | { token: string } }
) {
  const { token } = await Promise.resolve(context.params);
  if (!token) {
    return new NextResponse('Gone', {
      status: 410,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const result = await verifyTrackingToken(token);
  if (!result.valid) {
    return new NextResponse('Gone', {
      status: 410,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const redirectUrl = new URL(
    `/track/order/${encodeURIComponent(result.orderId)}?t=${encodeURIComponent(token)}`,
    req.url
  );

  return NextResponse.redirect(redirectUrl, {
    status: 307,
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}
