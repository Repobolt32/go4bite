import { notFound } from 'next/navigation';
import { setupEnvAllowed } from '@/lib/setupGate';
import OnboardingForm from '@/components/setup/OnboardingForm';

export const dynamic = 'force-dynamic';

export default function SetupPage() {
  if (!setupEnvAllowed()) notFound();
  return (
    <main className="min-h-screen bg-[#0A0A0A] text-white p-6">
      <OnboardingForm apiKey={process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY} />
    </main>
  );
}
