import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';

function authorized(req: NextRequest): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const got = req.headers.get('x-cron-secret');
  return got === expected;
}

/**
 * HUNT-015a: production caller for the stuck-refund sweep. The server action
 * requires an admin session cookie, which cron has — so this secret-guarded
 * route invokes the session-free core instead.
 */
export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!process.env.RAZORPAY_KEY_ID) {
    // Env not set — fall back to owner-saved dashboard credentials.
    let dashboardConfigured = false;
    try {
      const creds = await import('@/lib/razorpayCredentials');
      dashboardConfigured =
        typeof creds.isRazorpayConfigured === 'function' && (await creds.isRazorpayConfigured());
    } catch {
      dashboardConfigured = false;
    }
    if (!dashboardConfigured) {
      return NextResponse.json({ ok: true, skipped: 'razorpay-not-configured' });
    }
  }
  try {
    const { runRefundRecovery } = await import('@/app/actions/ownerActions');
    const result = await runRefundRecovery();
    if (!result.success) {
      if (result.error === 'Payment provider is not configured') {
        return NextResponse.json({ ok: true, skipped: 'razorpay-not-configured' });
      }
      logger.error('[cron/recover-refunds] sweep failed:', result.error);
      return NextResponse.json({ error: result.error }, { status: 500 });
    }
    logger.log(
      `[cron/recover-refunds] recovered=${result.recovered} reverted=${result.reverted} autoRefunded=${result.autoRefunded}`,
    );
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    logger.error('[cron/recover-refunds] internal error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
