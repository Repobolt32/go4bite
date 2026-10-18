'use client';

import { useEffect, useState } from 'react';
import { getOrderPickupOtp } from '@/app/actions/ownerActions';

interface PickupOtpPanelProps {
  orderId: string;
}

/**
 * Part A: owner-side pickup code panel. Polls the dedicated OTP table (never
 * exposes it to any rider-facing endpoint) and shows it to the restaurant so
 * they can read the code to the rider at handover.
 */
export default function PickupOtpPanel({ orderId }: PickupOtpPanelProps) {
  const [otp, setOtp] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await getOrderPickupOtp(orderId);
        if (!active || !res.success) return;
        setOtp(res.data?.otp ?? null);
        setExpiresAt(res.data?.expiresAt ?? null);
        setAttempts(res.data?.attempts ?? 0);
      } catch {
        /* transient — retry next poll */
      }
    };
    load();
    const poll = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(poll);
    };
  }, [orderId]);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const secsLeft = expiresAt
    ? Math.max(0, Math.round((new Date(expiresAt).getTime() - now) / 1000))
    : 0;

  if (!otp) return null;

  return (
    <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded-2xl">
      <div className="flex items-center justify-between mb-1">
        <p className="text-xs font-semibold text-blue-700 uppercase tracking-wider">Pickup Code</p>
        {expiresAt && <p className="text-xs text-blue-600">{secsLeft}s</p>}
      </div>
      <p className="text-3xl font-bold tracking-[0.3em] text-blue-900">{otp}</p>
      <p className="text-xs text-blue-600 mt-2">Read this code to the rider at handover.</p>
      {attempts > 0 && <p className="text-xs text-blue-600 mt-1">Wrong attempts: {attempts}</p>}
    </div>
  );
}
