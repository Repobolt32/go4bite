'use client';

import { useEffect, useState } from 'react';
import { getRiderPickupOtp } from '@/app/actions/riderActions';

interface PickupCodeDisplayProps {
  orderId: string;
  sessionToken: string;
  riderId: string;
}

export default function PickupCodeDisplay({ orderId, sessionToken, riderId }: PickupCodeDisplayProps) {
  const [otp, setOtp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await getRiderPickupOtp(sessionToken, orderId, riderId);
        if (!active) return;
        if (res.success && res.data) {
          setOtp(res.data.otp ?? res.data.code ?? null);
          setError(null);
        } else {
          setError(res.error ?? 'Code unavailable');
        }
      } catch {
        if (active) setError('Retrying…');
      }
    };
    load();
    const interval = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [orderId, sessionToken, riderId]);

  if (otp === null) {
    return (
      <div className="w-full py-4 bg-[#1C1C1C] border border-[#363636] rounded-xl text-center">
        <p className="text-xs text-[#696969]">{error ?? 'Loading pickup code…'}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2" data-testid="pickup-code-display">
      <p className="text-3xl font-bold tracking-[0.3em] text-white text-center">{otp}</p>
      <p className="text-xs text-[#696969] text-center">
        Tell this code to the restaurant owner
      </p>
    </div>
  );
}
