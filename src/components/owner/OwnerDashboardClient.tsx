'use client';

import { useEffect, useState, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { acceptOrder, markFoodReady, dispatchOrder, toggleOnlineStatus, getOrdersForOwner, getBatchRecommendations, combineAndDispatch, getLostBatchAlerts, combineHeldPair } from '@/app/actions/ownerActions';
import type { BatchRecommendationResult, LostBatchAlert } from '@/app/actions/ownerActions';
import { AnimatePresence } from 'framer-motion';
import type { OrderRecord, OrderRow } from '@/types/orders';
import { toOrderRecord } from '@/types/orders';
import { ChefHat, Truck, Bell } from 'lucide-react';
import { useToast } from '@/components/ui/ToastProvider';
import OrderCard from './OrderCard';
import OnlineToggle from './OnlineToggle';
import RiderPayoutsPanel from './RiderPayoutsPanel';
import PlanUsageBanner from './PlanUsageBanner';

export default function OwnerDashboardClient({
  initialOrders,
  initialOnlineStatus,
}: {
  initialOrders: OrderRecord[];
  initialOnlineStatus: boolean;
}) {
  const { push } = useToast();
  const [orders, setOrders] = useState<OrderRecord[]>(initialOrders);
  const [updating, setUpdating] = useState<string | null>(null);
  const [online, setOnline] = useState(initialOnlineStatus);
  const [toggleLoading, setToggleLoading] = useState(false);
  const [recommendations, setRecommendations] = useState<Map<string, BatchRecommendationResult>>(new Map());
  // Post-hoc merge alerts live in a SEPARATE map (keyed orderAId → alert).
  // Never overloaded onto `recommendations`: combine and merge are different
  // actions with different banners, pay math, and server paths.
  const [lostBatchAlerts, setLostBatchAlerts] = useState<Map<string, LostBatchAlert>>(new Map());
  const [combinedNames, setCombinedNames] = useState<Map<string, string>>(new Map());
  const pendingTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // Card-level dispatch failures, rendered inline (no alert()).
  const [dispatchErrors, setDispatchErrors] = useState<Map<string, string>>(new Map());

  // Active ?q= search, read through a ref so the 5s poll effect below keeps
  // its [] deps (no interval teardown per keystroke) yet always polls with
  // the latest query. useSearchParams() is null outside a Suspense boundary
  // (unit tests) — treat as no filter.
  const searchParams = useSearchParams();
  const searchQuery = searchParams?.get('q') || '';
  const queryRef = useRef(searchQuery);
  useEffect(() => {
    queryRef.current = searchQuery;
  }, [searchQuery]);

  const refreshRecommendations = async () => {
    try {
      const res = await getBatchRecommendations();
      if (res.success && res.data) {
        setRecommendations(new Map(res.data.map((r) => [r.orderBId, r])));
      }
    } catch {
      // Advisory only — a failed recommendation fetch never blocks the dashboard.
    }
  };

  const refreshLostBatchAlerts = async () => {
    try {
      const res = await getLostBatchAlerts();
      if (res.success && res.data) {
        setLostBatchAlerts(new Map(res.data.map((a) => [a.orderAId, a])));
      }
    } catch {
      // Advisory only — a failed alert fetch never blocks the dashboard.
    }
  };

  useEffect(() => {
    setOrders(initialOrders);
  }, [initialOrders]);

  // Polling fallback to keep orders in sync if WebSockets are blocked.
  // Passes the active ?q= through so a filtered view survives the poll.
  useEffect(() => {
    refreshRecommendations();
    refreshLostBatchAlerts();
    let cancelled = false;
    const pollInterval = setInterval(async () => {
      const res = await getOrdersForOwner(undefined, queryRef.current || undefined);
      if (!cancelled && res.success && res.data) {
        const freshOrders = res.data.map(toOrderRecord);
        setOrders(freshOrders);
        // A dispatch error is stale once its order leaves ready.
        setDispatchErrors((prev) => {
          if (prev.size === 0) return prev;
          const readyIds = new Set(
            freshOrders.filter((o) => o.order_status === 'ready').map((o) => o.id),
          );
          let changed = false;
          const next = new Map(prev);
          for (const id of next.keys()) {
            if (!readyIds.has(id)) {
              next.delete(id);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
      if (!cancelled) await refreshRecommendations();
      if (!cancelled) await refreshLostBatchAlerts();
    }, 5000);

    return () => {
      cancelled = true;
      clearInterval(pollInterval);
    };
  }, []);

  // Polling is the sole sync mechanism (Realtime on views never fires; see BUG-021).

  // Listen for dismiss events from bell popup window
  // Accepted order from bell is handled by AdminLayout now.

  const handleAccept = async (orderId: string) => {
    setUpdating(orderId);
    const result = await acceptOrder(orderId);
    if (result.success) {
      // Optimistically remove accepted order from state
      setOrders(prev => prev.filter(o => o.id !== orderId));
    } else {
      push('Failed to accept: ' + result.error, 'error');
    }
    setUpdating(null);
  };

  const handleFoodReady = async (orderId: string) => {
    setUpdating(orderId);
    const result = await markFoodReady(orderId);
    if (!result.success) push('Failed: ' + result.error, 'error');
    setUpdating(null);
  };

  const handleDispatch = async (orderId: string) => {
    setUpdating(orderId);
    // Clear any prior card-level error; a fresh attempt replaces it.
    setDispatchErrors((prev) => {
      if (!prev.has(orderId)) return prev;
      const next = new Map(prev);
      next.delete(orderId);
      return next;
    });
    const result = await dispatchOrder(orderId);
    if (!result.success) {
      // Inline card banner, not alert(): a blocked dispatch (e.g.
      // RIDER_OFFLINE) must stay visible on a busy kitchen screen.
      setDispatchErrors((prev) => new Map(prev).set(orderId, `Dispatch failed: ${result.error}`));
    }
    setUpdating(null);
  };

  const handleCombine = async (orderAId: string, orderBId: string) => {
    setUpdating(orderBId);
    const result = await combineAndDispatch(orderAId, orderBId);
    if (result.success && result.data) {
      if (result.data.riderName) {
        setCombinedNames((prev) => new Map(prev).set(orderBId, result.data.riderName));
      }
      const res = await getOrdersForOwner(undefined, queryRef.current || undefined);
      if (res.success && res.data) {
        setOrders(res.data.map(toOrderRecord));
      }
      await refreshRecommendations();
    } else {
      push('Failed to combine: ' + result.error, 'error');
    }
    setUpdating(null);
  };

  const handleMerge = async (orderAId: string, orderBId: string) => {
    setUpdating(orderAId);
    const result = await combineHeldPair(orderAId, orderBId);
    if (result.success && result.data) {
      if (result.data.riderName) {
        setCombinedNames((prev) => new Map(prev).set(orderBId, result.data.riderName));
      }
      const res = await getOrdersForOwner(undefined, queryRef.current || undefined);
      if (res.success && res.data) {
        setOrders(res.data.map(toOrderRecord));
      }
      await refreshRecommendations();
      await refreshLostBatchAlerts();
    } else {
      push('Failed to merge: ' + result.error, 'error');
    }
    setUpdating(null);
  };

  const handleToggleOnline = async (newState: boolean) => {
    setToggleLoading(true);
    setOnline(newState); // Optimistic
    const result = await toggleOnlineStatus(newState);
    if (!result.success) {
      setOnline(!newState); // Rollback
      push('Failed to update status', 'error');
    }
    setToggleLoading(false);
  };

  const confirmedOrders = orders.filter(o => o.order_status === 'confirmed');
  const activeOrders = orders.filter(o => o.order_status === 'preparing' || o.order_status === 'ready');
  const dispatchedOrders = orders.filter(o => o.order_status === 'out_for_delivery');

  return (
    <div className="space-y-8 pb-32 relative">
      {/* Online Toggle */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-black tracking-tight text-slate-900">Owner Dashboard</h1>
          <p className="text-slate-500 font-medium tracking-wide">Manage orders, prep, and dispatch</p>
        </div>
        <OnlineToggle online={online} loading={toggleLoading} onChange={handleToggleOnline} />
      </div>

      {/* Plan usage meter — advisory; renders nothing if usage is unavailable */}
      <PlanUsageBanner />

      {/* Confirmed Orders (Bell Ringing) */}
      {confirmedOrders.length > 0 && (
        <section>
          <h3 className="text-sm font-black text-red-500 uppercase tracking-[0.2em] mb-6 flex items-center gap-3">
            <Bell size={16} className="animate-pulse" /> Pending Acceptance ({confirmedOrders.length})
          </h3>
          <div className="flex flex-col gap-4">
            <AnimatePresence mode="popLayout">
              {confirmedOrders.map((order) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  updating={updating === order.id}
                  onAccept={handleAccept}
                  onFoodReady={handleFoodReady}
                  onDispatch={handleDispatch}
                  dispatchError={dispatchErrors.get(order.id) ?? null}
                />
              ))}
            </AnimatePresence>
          </div>
        </section>
      )}

      {/* Active Kitchen */}
      <section>
        <h3 className="text-sm font-black text-slate-400 uppercase tracking-[0.2em] mb-6 flex items-center gap-3">
          <ChefHat size={16} className="text-primary" /> Kitchen ({activeOrders.length})
        </h3>
        <div className="flex flex-col gap-4">
          <AnimatePresence mode="popLayout">
            {activeOrders.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                updating={updating === order.id}
                onAccept={handleAccept}
                onFoodReady={handleFoodReady}
                onDispatch={handleDispatch}
                recommendation={recommendations.get(order.id)}
                anchorFriendlyId={
                  (() => {
                    const rec = recommendations.get(order.id);
                    if (!rec) return undefined;
                    return orders.find((o) => o.id === rec.orderAId)?.friendly_id || undefined;
                  })()
                }
                onCombine={handleCombine}
                combinedRiderName={combinedNames.get(order.id)}
                mergeAlert={lostBatchAlerts.get(order.id)}
                onMerge={handleMerge}
                dispatchError={dispatchErrors.get(order.id) ?? null}
              />
            ))}
          </AnimatePresence>
        </div>
        {activeOrders.length === 0 && (
          <div className="text-center py-20 bg-slate-50/50 rounded-[2.5rem] border border-dashed border-slate-200">
            <p className="text-slate-400 font-bold uppercase tracking-widest text-xs">No active orders in kitchen</p>
          </div>
        )}
      </section>

      {/* Dispatched */}
      {dispatchedOrders.length > 0 && (
        <section>
          <h3 className="text-sm font-black text-slate-400 uppercase tracking-[0.2em] mb-6 flex items-center gap-3">
            <Truck size={16} /> Out for Delivery ({dispatchedOrders.length})
          </h3>
          <div className="flex flex-col gap-4 opacity-70 hover:opacity-100 transition-opacity">
            <AnimatePresence mode="popLayout">
              {dispatchedOrders.map((order) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  updating={updating === order.id}
                  onAccept={handleAccept}
                  onFoodReady={handleFoodReady}
                  onDispatch={handleDispatch}
                  dispatchError={dispatchErrors.get(order.id) ?? null}
                />
              ))}
            </AnimatePresence>
          </div>
        </section>
      )}

      {/* Rider Payouts */}
      <RiderPayoutsPanel />
    </div>
  );
}
