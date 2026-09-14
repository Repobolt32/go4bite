'use client';

import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Power, TrendingUp, ShoppingBag, Route, Navigation, CheckCircle, AlertCircle, Sparkles,
} from 'lucide-react';
import OrderBroadcast from './OrderBroadcast';
import BonusProgress from './BonusProgress';
import DeliveryConfirmationModal from './DeliveryConfirmationModal';
import { calculateEarningBreakdown } from '@/lib/pricing';
import { formatFriendlyId } from '@/lib/formatFriendlyId';



interface RiderStats {
  todayEarnings: number;
  todayDeliveries: number;
  todayDistanceKm: number;
  todayNightlyBonus: number;
  todayDeliveryFees: number;
  todayPickupPay: number;
  nextBonusMilestone: number | null;
  deliveriesUntilBonus: number;
  bonusProgress: number;
  bonusLabel: string;
}

interface ActiveOrder {
  id: string;
  friendly_id: string | null;
  order_status: string | null;
  customer_name: string;
  delivery_address: string;
  distance_km: number | null;
  rider_earning: number | null;
  lat: number | null;
  lng: number | null;
  manual_dispatch: boolean | null;
  batch_id: string | null;
  batch_index: number | null;
}


interface TerminalViewProps {
  riderId: string;
  sessionToken: string;
  isOnline: boolean;
  geoError: string | null;
  stats: RiderStats | null;
  activeOrder?: ActiveOrder | null;
  activeOrders?: ActiveOrder[];
  actionLoading: boolean;
  onToggleOnline: () => void;
  onStartRiding: (orderId: string) => void;
  onDelivered: (orderId: string) => Promise<{ success: boolean; error?: string }>;
  onAcceptBroadcast: () => void;
}

export default function TerminalView({
  riderId, sessionToken, isOnline, geoError, stats, activeOrder, activeOrders, actionLoading,
  onToggleOnline, onStartRiding, onDelivered, onAcceptBroadcast,
}: TerminalViewProps) {
  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  const todayEarnings = stats?.todayEarnings ?? 0;
  const todayOrders = stats?.todayDeliveries ?? 0;
  const todayDistance = stats?.todayDistanceKm ?? 0;
  const todayBonus = stats?.todayNightlyBonus ?? 0;

  const resolvedActiveOrders = activeOrders
    ? activeOrders
    : activeOrder
      ? [activeOrder]
      : [];

  // Batch trip: both active stops share one batch_id → one grouped card with
  // per-stop sections in stop order (batch_index). Null batch_id → independent
  // cards, exactly as before.
  const isBatchTrip =
    resolvedActiveOrders.length === 2 &&
    resolvedActiveOrders[0].batch_id != null &&
    resolvedActiveOrders[0].batch_id === resolvedActiveOrders[1].batch_id;

  const tripStops = isBatchTrip
    ? [...resolvedActiveOrders].sort(
        (a, b) => (a.batch_index ?? 99) - (b.batch_index ?? 99)
      )
    : resolvedActiveOrders;

  const tripEarning = tripStops.reduce((sum, o) => sum + (o.rider_earning ?? 0), 0);

  const renderOrderDetails = (order: ActiveOrder) => {
    const orderBreakdown = order.distance_km != null
      ? calculateEarningBreakdown(order.distance_km)
      : null;
    return (
      <div className="space-y-3 mb-6">
        <div className="flex justify-between text-xs font-semibold">
          <span className="text-[#9C9C9C] font-medium tracking-wide">Customer</span>
          <span className="text-white">{order.customer_name || 'Premium Guest'}</span>
        </div>
        <div className="flex justify-between text-xs font-semibold">
          <span className="text-[#9C9C9C] font-medium tracking-wide">Address</span>
          <span className="text-white text-right max-w-[200px]">{order.delivery_address || 'Loading...'}</span>
        </div>
        <div className="flex justify-between text-xs font-semibold">
          <span className="text-[#9C9C9C] font-medium tracking-wide">Distance</span>
          <span className="text-white">{order.distance_km ?? '?'} km</span>
        </div>
        <div className="flex justify-between text-xs font-semibold">
          <span className="text-[#9C9C9C] font-medium tracking-wide">You earn</span>
          <span className="text-[#3AB757] font-bold">₹{order.rider_earning ?? 0}</span>
        </div>
        {/* Earning breakdown */}
        {orderBreakdown && (
          <div className="flex justify-between text-xs font-semibold">
            <span className="text-[#696969] font-medium tracking-wide">Breakdown</span>
            <span className="text-[#9C9C9C]">
              Delivery ₹{orderBreakdown.deliveryFee} + Pickup ₹{orderBreakdown.pickupPay}
            </span>
          </div>
        )}
      </div>
    );
  };

  const renderOrderActions = (order: ActiveOrder) => (
    <>
      {/* Status-based actions */}
      {(order.order_status === 'preparing' || order.order_status === 'ready') && (
        order.manual_dispatch ? (
          <button
            onClick={() => onStartRiding(order.id)}
            disabled={actionLoading}
            className="w-full py-4 bg-[#3AB757] hover:bg-[#2b9241] text-white rounded-xl font-semibold uppercase tracking-wider text-xs flex items-center justify-center gap-2 transition-all disabled:opacity-50"
          >
            {actionLoading ? (
              <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <><Navigation size={16} /> Start Riding</>
            )}
          </button>
        ) : (
          <div className="w-full py-4 bg-[#1C1C1C] text-[#696969] border border-[#363636] rounded-xl font-semibold uppercase tracking-wider text-xs flex items-center justify-center gap-2 cursor-not-allowed">
            ⏳ Waiting for Restaurant Handover...
          </div>
        )
      )}


      {order.order_status === 'out_for_delivery' && (
        <div className="flex gap-3">
          <a
            href={`https://www.google.com/maps/dir/?api=1&destination=${order.lat},${order.lng}&travelmode=driving`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 py-4 bg-[#252525] border border-[#363636] text-white rounded-xl font-semibold uppercase tracking-wider text-xs flex items-center justify-center gap-2"
          >
            <Navigation size={16} /> Navigate
          </a>
          <button
            onClick={() => setConfirmingOrderId(order.id)}
            disabled={actionLoading}
            className="flex-1 py-4 bg-[#3AB757] hover:bg-[#2b9241] text-white rounded-xl font-semibold uppercase tracking-wider text-xs flex items-center justify-center gap-2 transition-all disabled:opacity-50"
          >
            <CheckCircle size={16} /> Delivered
          </button>
        </div>
      )}
    </>
  );

  return (
    <>
      {/* Geolocation Error */}
      {geoError && (
        <div className="mb-6 p-4 bg-amber-500/10 border border-amber-500/20 rounded-2xl flex items-start gap-3">
          <AlertCircle size={20} className="text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-amber-400">{geoError}</p>
            <p className="text-xs text-amber-400/60 mt-1">Location tracking is disabled. You can still accept orders.</p>
          </div>
        </div>
      )}

      {/* Online Toggle */}
      <button
        onClick={onToggleOnline}
        className={`w-full py-4 rounded-2xl flex items-center justify-center gap-4 transition-all active:scale-95 shadow-xl mb-8 border ${
          isOnline
            ? 'bg-[#E23744] hover:bg-[#CB202D] text-white border-transparent'
            : 'bg-[#252525] border-[#363636] text-white hover:bg-[#2C2C2C]'
        }`}
      >
        <Power size={22} className={isOnline ? 'animate-pulse' : ''} />
        <span className="text-sm font-semibold uppercase tracking-wider">
          {isOnline ? 'Go Offline' : 'Go Online'}
        </span>
      </button>

      {/* Stats Grid — 4 cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <div className="bg-[#252525] border border-[#363636] rounded-2xl p-4">
          <div className="w-8 h-8 bg-[#3AB757]/10 rounded-lg flex items-center justify-center mb-3">
            <TrendingUp size={16} className="text-[#3AB757]" />
          </div>
          <p className="text-xs font-medium text-[#9C9C9C] normal-case tracking-wide">Earnings</p>
          <p className="text-xl font-bold mt-0.5">₹{todayEarnings}</p>
        </div>
        <div className="bg-[#252525] border border-[#363636] rounded-2xl p-4">
          <div className="w-8 h-8 bg-blue-500/10 rounded-lg flex items-center justify-center mb-3">
            <ShoppingBag size={16} className="text-blue-500" />
          </div>
          <p className="text-xs font-medium text-[#9C9C9C] normal-case tracking-wide">Orders</p>
          <p className="text-xl font-bold mt-0.5">{todayOrders}</p>
        </div>
        <div className="bg-[#252525] border border-[#363636] rounded-2xl p-4">
          <div className="w-8 h-8 bg-amber-500/10 rounded-lg flex items-center justify-center mb-3">
            <Route size={16} className="text-amber-500" />
          </div>
          <p className="text-xs font-medium text-[#9C9C9C] normal-case tracking-wide">Distance</p>
          <p className="text-xl font-bold mt-0.5">{todayDistance} km</p>
        </div>
        <div className="bg-[#252525] border border-[#363636] rounded-2xl p-4">
          <div className="w-8 h-8 bg-[#F3C117]/10 rounded-lg flex items-center justify-center mb-3">
            <Sparkles size={16} className="text-[#F3C117]" />
          </div>
          <p className="text-xs font-medium text-[#9C9C9C] normal-case tracking-wide">Bonus</p>
          <p className="text-xl font-bold mt-0.5">₹{todayBonus}</p>
        </div>
      </div>

      {/* Bonus Progress */}
      <BonusProgress
        todayDeliveries={todayOrders}
        currentBonus={stats?.todayNightlyBonus ?? 0}
        nextMilestone={stats?.nextBonusMilestone ?? 6}
        deliveriesUntilNext={stats?.deliveriesUntilBonus ?? 6}
        progress={stats?.bonusProgress ?? 0}
        label={stats?.bonusLabel ?? '₹100 bonus in 6 more deliveries'}
      />

      {/* Active Order Cards */}
      <AnimatePresence>
        {isBatchTrip ? (
          <motion.div
            key={`batch-${tripStops[0].batch_id}`}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="bg-[#2C2C2C] border border-[#363636] rounded-2xl p-6 mb-4"
          >
            <div className="flex items-center gap-4 mb-6">
              <div className="w-12 h-12 bg-[#E23744] rounded-2xl flex items-center justify-center text-white shadow-lg shadow-[#E23744]/20">
                <Route size={24} />
              </div>
              <div>
                <h4 className="text-sm font-semibold tracking-wide text-white">Batch Trip · 2 stops</h4>
                <p className="text-xs font-medium text-[#9C9C9C] tracking-wide mt-0.5">
                  Combined by restaurant · 1 trip total ₹{tripEarning}
                </p>
              </div>
            </div>

            {tripStops.map((order, i) => (
              <div key={order.id} className={i > 0 ? 'mt-6 pt-6 border-t border-[#363636]' : ''}>
                <p className="text-xs font-medium text-[#9C9C9C] tracking-wide mb-4">
                  Stop {i + 1} of 2 · Order {formatFriendlyId(order.friendly_id, order.id)}
                </p>
                {renderOrderDetails(order)}
                {renderOrderActions(order)}
              </div>
            ))}
          </motion.div>
        ) : (
          resolvedActiveOrders.map((order) => (
            <motion.div
              key={order.id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              className="bg-[#2C2C2C] border border-[#363636] rounded-2xl p-6 mb-4"
            >
              <div className="flex items-center gap-4 mb-6">
                <div className="w-12 h-12 bg-[#E23744] rounded-2xl flex items-center justify-center text-white shadow-lg shadow-[#E23744]/20">
                  <ShoppingBag size={24} />
                </div>
                <div>
                  <h4 className="text-sm font-semibold tracking-wide text-white">Active Delivery</h4>
                  <p className="text-xs font-medium text-[#9C9C9C] tracking-wide mt-0.5">
                    Order {formatFriendlyId(order.friendly_id, order.id)}
                  </p>
                </div>
              </div>

              {renderOrderDetails(order)}
              {renderOrderActions(order)}
            </motion.div>
          ))
        )}
      </AnimatePresence>

      {/* Order Broadcast */}
      <OrderBroadcast
        riderId={riderId}
        sessionToken={sessionToken}
        hasActiveOrder={activeOrders ? activeOrders.length >= 2 : !!activeOrder}
        isOnline={isOnline}
        onAccept={onAcceptBroadcast}
      />

      {/* Delivery Confirmation Modal */}
      {confirmingOrderId && (
        <DeliveryConfirmationModal
          order={resolvedActiveOrders.find(o => o.id === confirmingOrderId)!}
          isOpen={confirmingOrderId !== null}
          onClose={() => setConfirmingOrderId(null)}
          onConfirm={() => onDelivered(confirmingOrderId)}
        />
      )}
    </>
  );
}