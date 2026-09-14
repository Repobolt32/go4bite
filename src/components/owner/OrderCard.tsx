'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Truck, MapPin, Zap } from 'lucide-react';
import type { OrderRecord } from '@/types/orders';
import type { BatchRecommendationResult, LostBatchAlert } from '@/app/actions/ownerActions';
import PrepTimer from './PrepTimer';
import RiderPanel from './RiderPanel';
import { formatFriendlyId } from '@/lib/formatFriendlyId';

interface OrderCardProps {
  order: OrderRecord;
  updating: boolean;
  onAccept: (id: string) => void;
  onFoodReady: (id: string) => void;
  onDispatch: (id: string) => void;
  recommendation?: BatchRecommendationResult | null;
  anchorFriendlyId?: string;
  onCombine?: (orderAId: string, orderBId: string) => void;
  combinedRiderName?: string | null;
  mergeAlert?: LostBatchAlert | null;
  onMerge?: (orderAId: string, orderBId: string) => void;
  dispatchError?: string | null;
}

const statusBadge = (status: string | null) => {
  const colors: Record<string, string> = {
    confirmed: 'bg-red-50 text-red-600 border-red-200',
    preparing: 'bg-yellow-50 text-yellow-600 border-yellow-100',
    ready: 'bg-amber-50 text-amber-600 border-amber-100',
    out_for_delivery: 'bg-orange-50 text-orange-600 border-orange-100',
    delivered: 'bg-green-50 text-green-600 border-green-100',
    cancelled: 'bg-gray-50 text-gray-500 border-gray-200',
  };
  return `px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest border ${colors[status || 'confirmed'] || colors.confirmed}`;
};

export default function OrderCard({
  order,
  updating,
  onAccept,
  onFoodReady,
  onDispatch,
  recommendation,
  anchorFriendlyId,
  onCombine,
  combinedRiderName,
  mergeAlert,
  onMerge,
  dispatchError,
}: OrderCardProps) {
  const [recDismissed, setRecDismissed] = useState(false);
  const [mergeDismissed, setMergeDismissed] = useState(false);
  // Rider presence, reported up by RiderPanel (null = unknown → fail open).
  const [riderOnline, setRiderOnline] = useState<boolean | null>(null);
  const riderOffline = riderOnline === false;
  const isBatchedTrip = !!order.batch_id;
  // The server refuses batched-trip dispatch for offline riders (E4), so the
  // button is disabled up-front. Solo dispatch has no online check server-side,
  // so it stays enabled — the chip still warns.
  const showRecommend =
    order.order_status === 'ready' &&
    !order.rider_id &&
    !order.batch_id &&
    recommendation &&
    onCombine &&
    !recDismissed;
  const showCombined =
    order.order_status === 'ready' &&
    order.batch_id &&
    order.rider_id;
  const showMerge =
    mergeAlert &&
    onMerge &&
    !mergeDismissed &&
    !order.batch_id;
  return (
    <motion.div
      layout
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, scale: 0.95 }}
      className={`glass-card p-6 ${updating ? 'opacity-70 pointer-events-none' : ''}`}
    >
      <div className="flex flex-col gap-4">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <span className="text-primary/60 font-mono font-bold text-xs bg-primary/5 px-2 py-1 rounded-lg">
              {formatFriendlyId(order.friendly_id, order.id)}
            </span>
            <span className={statusBadge(order.order_status)}>
              {order.order_status?.replace(/_/g, ' ')}
            </span>
            {order.prep_deadline && order.order_status === 'preparing' && (
              <PrepTimer prepDeadline={order.prep_deadline} />
            )}
          </div>
          <p className="text-sm font-black text-slate-800">{order.customer_name}</p>
          <p className="text-[10px] font-bold text-slate-400">{order.customer_phone}</p>
        </div>

        {/* Items */}
        <div className="flex flex-wrap gap-1">
          {order.items.map((item, i) => (
            <span key={i} className="text-[9px] bg-slate-50 px-2 py-0.5 rounded-md text-slate-600 font-bold">
              {item.quantity}x {item.name}
            </span>
          ))}
        </div>

        {/* Delivery */}
        <div className="flex items-center gap-2 text-[10px] text-slate-400">
          <MapPin size={12} />
          <span className="line-clamp-1">{order.delivery_address}</span>
          {order.total_amount && (
            <span className="font-black text-slate-800 ml-auto">INR {order.total_amount}</span>
          )}
        </div>

        {/* Rider Panel */}
        <RiderPanel
          orderId={order.id}
          orderStatus={order.order_status || 'confirmed'}
          riderId={order.rider_id}
          riderPhone={order.rider_phone}
          onPresence={setRiderOnline}
        />

        {/* Offline chip: visible prevention instead of a blocked-click alert */}
        {order.rider_id && riderOffline && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3">
            <p className="text-[11px] font-black text-amber-800">
              {isBatchedTrip
                ? 'Rider offline — trip won\u2019t dispatch'
                : 'Rider offline'}
            </p>
          </div>
        )}

        {/* Inline dispatch failure (replaces alert() — visible on a busy screen) */}
        {dispatchError && (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-3">
            <p className="text-[11px] font-black text-red-700">{dispatchError}</p>
          </div>
        )}

        {/* Batch recommend block (Phase 2): ready + unassigned + engine match */}
        {showRecommend && recommendation && onCombine && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-2">
            <p className="text-[11px] font-black text-amber-800 flex items-center gap-1.5">
              <Zap size={13} className="shrink-0" />
              <span>
                RECOMMEND: Batch onto {recommendation.riderName || 'Rider'}&apos;s trip
                (Order A {anchorFriendlyId ? formatFriendlyId(anchorFriendlyId, recommendation.orderAId) : formatFriendlyId(null, recommendation.orderAId)})
              </span>
            </p>
            <p className="text-[10px] font-bold text-amber-700">
              1 rider · 1 trip · 2 stops · saves ₹{recommendation.ownerSaving} vs 2 solo trips
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => onCombine(recommendation.orderAId, recommendation.orderBId)}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-colors"
              >
                <CheckCircle2 size={14} /> Combine with {recommendation.riderName || 'Rider'}
              </button>
              <button
                onClick={() => setRecDismissed(true)}
                className="flex-1 px-4 py-2.5 bg-white text-amber-700 rounded-xl border border-amber-200 hover:bg-amber-100 text-[10px] font-black uppercase tracking-widest transition-colors"
              >
                Assign solo
              </button>
            </div>
          </div>
        )}

        {/* Post-hoc merge banner (B4): both stops already held by one rider */}
        {showMerge && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-2">
            <p className="text-[11px] font-black text-emerald-800 flex items-center gap-1.5">
              <Zap size={13} className="shrink-0" />
              <span>
                {`Both stops already with ${mergeAlert.riderName || 'Rider'} — tap Merge to combine into 1 trip, saves ₹${mergeAlert.ownerSaving}.`}
              </span>
            </p>
            <p className="text-[10px] font-bold text-emerald-700">
              {`Solo ₹${mergeAlert.soloA}+₹${mergeAlert.soloB} → Trip ₹${mergeAlert.tripEarning}`}
            </p>
            <p className="text-[10px] font-bold text-emerald-700">
              {`same direction (${mergeAlert.angularDiffDeg}°) · window closes when rider taps Start Riding`}
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => onMerge(mergeAlert.orderAId, mergeAlert.orderBId)}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-colors"
              >
                <CheckCircle2 size={14} /> Merge into 1 trip
              </button>
              <button
                onClick={() => setMergeDismissed(true)}
                className="flex-1 px-4 py-2.5 bg-white text-emerald-700 rounded-xl border border-emerald-200 hover:bg-emerald-100 text-[10px] font-black uppercase tracking-widest transition-colors"
              >
                Not now
              </button>
            </div>
          </div>
        )}

        {/* Just-combined banner: Dispatch moves BOTH stops together */}
        {showCombined && (
          <div className="rounded-2xl border border-blue-200 bg-blue-50 p-3">
            <p className="text-[11px] font-black text-blue-800">
              Combined{combinedRiderName ? ` with ${combinedRiderName}` : ''} · Stop 2 of 2 — tap Dispatch
            </p>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex gap-2">
          {order.order_status === 'confirmed' && (
            <button
              onClick={() => onAccept(order.id)}
              className="flex-1 flex items-center justify-center gap-2 px-6 py-2.5 bg-green-500 hover:bg-green-600 text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-colors"
            >
              <CheckCircle2 size={14} /> Accept (5 min)
            </button>
          )}
          {order.order_status === 'preparing' && (
            <button
              onClick={() => onFoodReady(order.id)}
              className="flex-1 flex items-center justify-center gap-2 px-6 py-2.5 bg-emerald-50 text-emerald-600 rounded-xl border border-emerald-100 hover:bg-emerald-600 hover:text-white text-[10px] font-black uppercase tracking-widest transition-all"
            >
              <CheckCircle2 size={14} /> Food Ready
            </button>
          )}
          {order.order_status === 'ready' && order.rider_id && (
            <button
              onClick={() => onDispatch(order.id)}
              disabled={riderOffline && isBatchedTrip}
              title={riderOffline && isBatchedTrip ? 'Rider offline — trip won\u2019t dispatch' : undefined}
              className="flex-1 flex items-center justify-center gap-2 px-6 py-2.5 bg-blue-500 hover:bg-blue-600 text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-blue-500"
            >
              <Truck size={14} /> Dispatch Rider
            </button>
          )}
        </div>
      </div>
    </motion.div>
  );
}
