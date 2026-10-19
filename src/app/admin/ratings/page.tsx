import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { verifyAdminSession } from '@/lib/auth';
import { getDishRatingBreakdown } from '@/app/actions/ratingActions';
import DishRatingsPanel from '@/components/admin/DishRatingsPanel';

export const dynamic = 'force-dynamic';

export default async function AdminRatingsPage() {
  const auth = await verifyAdminSession();
  if (!auth.success) {
    return (
      <div className="p-8 bg-red-50 text-red-500 rounded-2xl border border-red-100">
        <h2 className="font-bold mb-2">Access Denied</h2>
        <p>You must be logged in as an admin to view this page.</p>
      </div>
    );
  }

  const breakdown = await getDishRatingBreakdown();
  const { data: settings } = await supabaseAdmin
    .from('app_settings')
    .select('rating_display_threshold')
    .eq('id', 'global')
    .single();
  const threshold = Number(settings?.rating_display_threshold ?? 3);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-heading text-3xl font-bold tracking-tight text-slate-900">Dish Ratings</h1>
        <p className="text-slate-500 font-medium tracking-wide">See how each dish is rated by customers.</p>
      </div>
      <DishRatingsPanel rows={breakdown.success ? breakdown.data ?? [] : []} threshold={threshold} />
    </div>
  );
}
