import { getMonthlyUsage } from '@/app/actions/usageActions';
import PlanUsagePanel from '@/components/owner/PlanUsagePanel';

export const dynamic = 'force-dynamic';

export default async function PlanPage() {
  const usage = await getMonthlyUsage();
  return (
    <PlanUsagePanel
      initial={usage}
      upiId={process.env.NEXT_PUBLIC_RENEWAL_UPI || ''}
      platformWhatsApp={process.env.NEXT_PUBLIC_PLATFORM_WHATSAPP || ''}
    />
  );
}
