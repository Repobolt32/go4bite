import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { logger } from '@/lib/logger';

function authorized(req: NextRequest): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  return req.headers.get('x-cron-secret') === expected;
}

/**
 * Closes riderless out_for_delivery orders that have been open for >2 hours.
 * These are Rapido orders (or manual dispatches) where the owner forgot to
 * mark delivered. The DB function auto_complete_stuck_orders() does the actual
 * update so the logic is testable in isolation.
 *
 * Rider-assigned stuck orders are NOT auto-completed here — they require
 * settlement through the rider's deliver_order path.
 */
export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { data, error } = await supabaseAdmin.rpc('auto_complete_stuck_orders');

    if (error) {
      logger.error('[cron/complete-stuck-orders] RPC failed:', error);
      return NextResponse.json({ error: 'RPC failed', detail: error.message }, { status: 500 });
    }

    const completed = data ?? 0;
    logger.log(`[cron/complete-stuck-orders] auto-completed ${completed} stuck orders`);
    return NextResponse.json({ ok: true, completed });
  } catch (err) {
    logger.error('[cron/complete-stuck-orders] internal error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
