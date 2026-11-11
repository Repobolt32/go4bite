import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { toOrderRecord, type OrderRecord } from '@/types/orders';
import CancelledOrdersClient from '@/components/admin/CancelledOrdersClient';
import { verifyAdminSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function getCancelledOrdersPageData(): Promise<{
  orders: OrderRecord[];
  returnMap: Record<string, { order_id: string; status: string; handed_back_at: string | null }>;
}> {
  const [cancelledOrdersRes, returnStatus] = await Promise.all([
    supabaseAdmin
      .from('orders')
      .select('*')
      .eq('order_status', 'cancelled')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(100),
    supabaseAdmin.from('order_returns').select('order_id, status, handed_back_at'),
  ]);

  if (cancelledOrdersRes.error) {
    console.error('Error fetching cancelled orders:', cancelledOrdersRes.error);
  }

  if (returnStatus.error) {
    console.error('Error fetching return statuses:', returnStatus.error);
  }

  const normalizedOrders = (cancelledOrdersRes.data || []).map(toOrderRecord);
  const returnMap = Object.fromEntries(
    ((returnStatus.data as Array<{ order_id: string; status: string; handed_back_at: string | null }> | null) ?? []).map((r) => [r.order_id, r])
  );

  return { orders: normalizedOrders, returnMap };
}

export default async function AdminCancelledOrdersPage() {
  const auth = await verifyAdminSession();
  if (!auth.success || auth.session?.role !== 'admin') {
    return (
      <div className="p-8 bg-red-50 text-red-500 rounded-2xl border border-red-100">
        <h2 className="font-bold mb-2">Access Denied</h2>
        <p>You must be logged in as an admin to view this page.</p>
      </div>
    );
  }

  const { orders, returnMap } = await getCancelledOrdersPageData();

  return (
    <div className="space-y-8">
      <CancelledOrdersClient initialOrders={orders} returnMap={returnMap} />
    </div>
  );
}
