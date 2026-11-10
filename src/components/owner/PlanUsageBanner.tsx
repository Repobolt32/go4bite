'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getMonthlyUsage, type MonthlyUsageData } from '@/app/actions/usageActions';

export default function PlanUsageBanner() {
  const [usage, setUsage] = useState<MonthlyUsageData | null>(null);

  useEffect(() => {
    let live = true;
    getMonthlyUsage()
      .then((res) => {
        if (live && res.success && res.data) setUsage(res.data);
      })
      .catch(() => {
        // Advisory meter — failure means render nothing, never disrupt the dashboard.
      });
    return () => {
      live = false;
    };
  }, []);

  if (!usage) return null;

  const renewalSoon = usage.daysUntilExpiry !== null && usage.daysUntilExpiry <= 3;
  const inGrace = usage.licenseState === 'grace';
  const upiId = process.env.NEXT_PUBLIC_RENEWAL_UPI || '';
  const platformWhatsApp = process.env.NEXT_PUBLIC_PLATFORM_WHATSAPP || '';
  const amount = typeof usage.priceINR === 'number' ? `&am=${usage.priceINR}` : '';
  const upiHref = upiId
    ? `upi://pay?pa=${encodeURIComponent(upiId)}${amount}&tn=${encodeURIComponent('Go4Bite subscription renewal')}`
    : '';
  const waText =
    typeof usage.priceINR === 'number'
      ? `I have paid ₹${usage.priceINR} — please renew my subscription.`
      : 'I have paid — please renew my subscription.';
  const waHref = platformWhatsApp
    ? `https://wa.me/${platformWhatsApp}?text=${encodeURIComponent(waText)}`
    : '';

  return (
    <div
      data-testid="plan-usage-banner"
      className="bg-white border border-slate-200 rounded-[2rem] px-6 py-4 flex flex-wrap items-center gap-x-6 gap-y-2"
    >
      <div className="flex items-baseline gap-3">
        <span className="text-2xl font-semibold text-slate-900">
          {usage.unlimited
            ? `${usage.ordersUsed}`
            : `${usage.ordersUsed} / ${usage.includedOrders}`}
        </span>
        <span className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400">
          {usage.unlimited
            ? `orders this month — ${usage.planName}`
            : 'orders this month'}
        </span>
      </div>

      <div className="text-sm font-bold">
        {usage.overageOrders > 0 && (
          <span className="text-amber-600">
            {`${usage.ordersUsed} orders — ${usage.overageOrders} over plan (₹${usage.overageChargeINR})`}
          </span>
        )}
        <span className="text-slate-400 ml-4">{`Day ${usage.istDay} of ${usage.istDaysInMonth}`}</span>
      </div>

      <Link
        href="/admin/plan"
        className="ml-auto text-xs font-semibold uppercase tracking-[0.08em] text-primary hover:underline"
      >
        View plan
      </Link>

      {renewalSoon && (
        <p className="w-full text-sm font-bold text-amber-700 bg-amber-50 border border-amber-100 rounded-2xl px-4 py-2">
          {inGrace
            ? `Plan expired — inside the grace period. ${usage.priceINR !== null ? `Pay ₹${usage.priceINR} to restore services.` : 'Contact platform to renew.'}`
            : `Renewal due in ${usage.daysUntilExpiry} ${usage.daysUntilExpiry === 1 ? 'day' : 'days'} — ${usage.priceINR !== null ? `pay ₹${usage.priceINR} to keep the menu online.` : 'contact platform to renew.'}`}
          {' '}
          <Link href="/admin/plan" className="underline">
            View statement
          </Link>
          {upiHref && (
            <>
              {' · '}
              <a href={upiHref} data-testid="banner-renewal-upi" className="underline">
                Pay with UPI
              </a>
            </>
          )}
          {waHref && (
            <>
              {' · '}
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="banner-renewal-wa"
                className="underline"
              >
                WhatsApp us after paying
              </a>
            </>
          )}
        </p>
      )}
    </div>
  );
}
