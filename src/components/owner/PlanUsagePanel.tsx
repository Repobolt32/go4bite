'use client';

import { useEffect, useState } from 'react';
import { getMonthlyUsage, type MonthlyUsageData, type MonthlyUsageResult } from '@/app/actions/usageActions';
import { trialDaysLabel } from '@/lib/plans';

interface PlanUsagePanelProps {
  initial?: MonthlyUsageResult;
  upiId?: string;
  platformWhatsApp?: string;
}

export default function PlanUsagePanel({ initial, upiId = '', platformWhatsApp = '' }: PlanUsagePanelProps) {
  const [usage, setUsage] = useState<MonthlyUsageData | null>(initial?.success ? initial.data ?? null : null);
  const [failed, setFailed] = useState(initial ? !initial.success : false);

  useEffect(() => {
    if (initial) return;
    let live = true;
    getMonthlyUsage()
      .then((res) => {
        if (!live) return;
        if (res.success && res.data) setUsage(res.data);
        else setFailed(true);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [initial]);

  if (failed) {
    return (
      <p className="text-sm font-bold text-slate-400">
        Usage unavailable right now. Refresh to retry.
      </p>
    );
  }
  if (!usage) {
    return <p className="text-sm font-bold text-slate-400">Loading plan…</p>;
  }

  const daysLeft = usage.daysUntilExpiry;
  const trialLabel = trialDaysLabel(daysLeft);
  const renewalSoon = daysLeft !== null && daysLeft <= 3;
  const inGrace = usage.licenseState === 'grace';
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
    <div className="space-y-6 max-w-3xl" data-testid="plan-usage-panel">
      <h1 className="font-heading text-3xl font-bold tracking-tight text-slate-900">My Plan</h1>

      {/* Plan card */}
      <section
        data-testid="plan-card"
        className="bg-white border border-slate-200 rounded-[2rem] p-6"
      >
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400">
          Current plan
        </p>
        <p className="text-2xl font-semibold text-slate-900 mt-1">{usage.planName}</p>
        <p className="text-sm font-semibold text-slate-500 mt-1">
          {usage.priceINR !== null ? `₹${usage.priceINR} / month` : 'Custom pricing'}
          {usage.unlimited && (
            <>
              {' · '}
              {usage.planId === 'pro' ? 'Unlimited orders (fair use 10,000/mo)' : 'Unlimited orders'}
            </>
          )}
        </p>
        {usage.priceLocked && (
          <p className="mt-3 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-2xl px-3 py-1 inline-block">
            {`Founding member — price locked at ₹${usage.priceINR}/month`}
          </p>
        )}
      </section>

      {/* Trial card */}
      <section
        data-testid="trial-card"
        className="bg-white border border-slate-200 rounded-[2rem] p-6"
      >
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400">
          Your trial
        </p>
        <p className="text-3xl font-semibold text-slate-900 mt-1">{trialLabel}</p>
      </section>

      {/* Renewal notice */}
      {renewalSoon && (
        <div
          data-testid="renewal-notice"
          className="text-sm font-bold text-amber-700 bg-amber-50 border border-amber-100 rounded-2xl px-4 py-3 space-y-2"
        >
          <p>
            {inGrace
              ? `Plan expired — inside the grace period. ${usage.priceINR !== null ? `Pay ₹${usage.priceINR} now to restore services.` : 'Contact platform to renew.'}`
              : `Renewal due in ${usage.daysUntilExpiry} ${usage.daysUntilExpiry === 1 ? 'day' : 'days'} — ${usage.priceINR !== null ? `pay ₹${usage.priceINR} to keep the menu online.` : 'contact platform to renew.'}`}
          </p>
          {(upiHref || waHref) && (
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {upiHref && (
                <a href={upiHref} data-testid="renewal-upi" className="underline text-amber-800">
                  Pay with UPI
                </a>
              )}
              {waHref && (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="renewal-wa"
                  className="underline text-amber-800"
                >
                  WhatsApp us after paying
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
