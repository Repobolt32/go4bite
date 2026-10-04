import { verifyAdminSession } from '@/lib/auth';
import ChangePasswordForm from '@/components/admin/ChangePasswordForm';
import PaymentsSettingsForm from '@/components/admin/PaymentsSettingsForm';

export const dynamic = 'force-dynamic';

export default async function AdminSettingsPage() {
  const auth = await verifyAdminSession();
  if (!auth.success) {
    return (
      <div className="p-8 bg-red-50 text-red-500 rounded-2xl border border-red-100">
        <h2 className="font-bold mb-2">Access Denied</h2>
        <p>You must be logged in as an admin to view this page.</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-black tracking-tight text-slate-900">Settings</h1>
        <p className="text-slate-500 font-medium tracking-wide">Manage your owner account.</p>
      </div>
      <ChangePasswordForm />
      <PaymentsSettingsForm />
    </div>
  );
}
