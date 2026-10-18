'use client';

import { Undo2, Navigation } from 'lucide-react';
import { buildGoogleMapsDirUrl } from '@/lib/navigation';

interface ReturnToRestaurantCardProps {
  orderId: string;
  restoLat: number | null;
  restoLng: number | null;
}

/**
 * Part C: shown to the rider after the customer cancels post-pickup. Directs
 * them back to the restaurant to hand the food back.
 */
export default function ReturnToRestaurantCard({ orderId, restoLat, restoLng }: ReturnToRestaurantCardProps) {
  const hasCoords =
    restoLat != null && restoLng != null && Number.isFinite(restoLat) && Number.isFinite(restoLng);
  const href = hasCoords ? buildGoogleMapsDirUrl({ lat: restoLat, lng: restoLng }) : '#';

  return (
    <div className="bg-[#2C2C2C] border border-[#E23744]/40 rounded-2xl p-6 mb-4">
      <div className="flex items-center gap-4 mb-4">
        <div className="w-12 h-12 bg-[#E23744]/15 rounded-2xl flex items-center justify-center text-[#E23744]">
          <Undo2 size={24} />
        </div>
        <div>
          <h4 className="text-sm font-semibold tracking-wide text-white">Return to restaurant</h4>
          <p className="text-xs font-medium text-[#9C9C9C] tracking-wide mt-0.5">
            Order cancelled after pickup — hand the food back.
          </p>
        </div>
      </div>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        data-testid={`return-nav-${orderId}`}
        className="w-full py-4 bg-[#252525] border border-[#363636] hover:bg-[#2C2C2C] text-white rounded-xl font-semibold uppercase tracking-wider text-xs flex items-center justify-center gap-2 transition-colors"
      >
        <Navigation size={16} /> Navigate to restaurant
      </a>
    </div>
  );
}
