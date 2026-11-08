'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, TrendingUp, CheckCircle, AlertCircle, CalendarClock } from 'lucide-react';
import { getRiderEarningHistory } from '@/app/actions/riderActions';
import { getPayoutWeekday, getNextPayoutDate, formatPayoutDate } from '@/lib/payout';
import { formatFriendlyId } from '@/lib/formatFriendlyId';
import WeeklyChart from './WeeklyChart';

interface DayEntry {
  date: string;
  deliveries: number;
  total: number;
}

interface WeekTotal {
  deliveries: number;
  earnings: number;
  total: number;
}

interface PenaltyRow {
  orderId: string;
  friendlyId: string | null;
  amount: number;
  reason: string | null;
  confirmedAt: string | null;
}

interface WeekPreview {
  deliveredEarnings: number;
  cancelledLegEarnings: number;
  returnLegEarnings: number;
  penaltyTotal: number;
  netTotal: number;
}

interface EarningsViewProps {
  riderId: string;
  sessionToken?: string;
  todayEarnings: number;
  todayDeliveries: number;
  todayDistanceKm: number;
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: 0,
  }).format(amount);
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

function formatPenaltyDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function penaltyLabel(reason: string | null): string {
  const trimmed = (reason ?? '').trim();
  if (!trimmed || /^\d+(\.\d+)?$/.test(trimmed)) return 'Food return penalty';
  return trimmed;
}

export default function EarningsView({
  riderId, sessionToken, todayEarnings, todayDeliveries, todayDistanceKm,
}: EarningsViewProps) {
  const [weekly, setWeekly] = useState<DayEntry[]>([]);
  const [weekTotal, setWeekTotal] = useState<WeekTotal>({ deliveries: 0, earnings: 0, total: 0 });
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [settledAmount, setSettledAmount] = useState(0);
  const [settledAt, setSettledAt] = useState<string | null>(null);
  const [settlementNotes, setSettlementNotes] = useState<string | null>(null);
  const [penalties, setPenalties] = useState<PenaltyRow[]>([]);
  const [weekPreview, setWeekPreview] = useState<WeekPreview | null>(null);

  const nextPayout = formatPayoutDate(getNextPayoutDate(getPayoutWeekday()));
  const netWeekTotal = weekPreview?.netTotal ?? weekTotal.total;

  useEffect(() => {
    setLoading(true);
    setError(null);
    getRiderEarningHistory(riderId, sessionToken).then((result) => {
      if (!result.success) {
        setError(result.error || 'Could not load earnings');
        setLoading(false);
        return;
      }
      const data = result.data;
      setWeekly(data.weekly);
      setWeekTotal(data.weekTotal);
      setPenalties(data.penalties ?? []);
      setWeekPreview(data.weekPreview ?? null);
      setSettledAmount(data.settledAmount ?? 0);
      setSettledAt(data.settledAt ?? null);
      setSettlementNotes(data.settlementNotes ?? null);
      setLoading(false);
    });
  }, [riderId, sessionToken]);

  return (
    <div className="space-y-6">
      {/* Today Summary Card */}
      <div className="bg-[#252525] border border-[#363636] rounded-2xl p-5 border-l-4 border-l-[#3AB757]">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 bg-[#3AB757]/10 rounded-xl flex items-center justify-center">
            <TrendingUp size={20} className="text-[#3AB757]" />
          </div>
          <span className="text-xs font-medium text-[#9C9C9C] normal-case tracking-wide">Today&apos;s Earnings</span>
        </div>
        <p className="text-3xl font-bold text-white">{formatCurrency(todayEarnings)}</p>
        <p className="text-xs text-[#9C9C9C] font-medium mt-1">
          {todayDeliveries} deliveries · {todayDistanceKm} km
        </p>
      </div>

      {/* Error state */}
      {error && (
        <div
          data-testid="earnings-error"
          className="bg-[#252525] border border-[#E23744]/40 rounded-2xl p-5 flex items-center gap-3"
        >
          <AlertCircle size={20} className="text-[#E23744]" />
          <p className="text-xs font-medium text-[#9C9C9C]">{error}</p>
        </div>
      )}

      {/* Penalty Deductions (food-return penalties this week) */}
      {!loading && !error && penalties.length > 0 && (
        <div
          data-testid="penalty-deductions"
          className="bg-[#252525] border border-[#E23744]/40 rounded-2xl p-5 border-l-4 border-l-[#E23744]"
        >
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-[#E23744]/10 rounded-xl flex items-center justify-center">
              <AlertCircle size={20} className="text-[#E23744]" />
            </div>
            <span className="text-xs font-medium text-[#9C9C9C] normal-case tracking-wide">
              Deductions
            </span>
          </div>

          <div className="space-y-2">
            {penalties.map((p) => (
              <div key={p.orderId} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate">
                    Order {formatFriendlyId(p.friendlyId, p.orderId)}
                  </p>
                  <p className="text-[10px] text-[#9C9C9C] font-medium mt-0.5">
                    {penaltyLabel(p.reason)}
                    {p.confirmedAt ? ` · ${formatPenaltyDate(p.confirmedAt)}` : ''}
                  </p>
                </div>
                <span className="text-sm font-bold text-[#E23744] shrink-0">
                  −{formatCurrency(p.amount)}
                </span>
              </div>
            ))}
          </div>

          {weekPreview && (
            <div className="mt-3 pt-3 border-t border-[#363636]/40 space-y-1 text-xs font-medium">
              <div className="flex justify-between">
                <span className="text-[#9C9C9C]">Week earnings</span>
                <span className="text-white">
                  {formatCurrency(weekPreview.deliveredEarnings + weekPreview.cancelledLegEarnings)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#9C9C9C]">Return legs</span>
                <span className="text-white">{formatCurrency(weekPreview.returnLegEarnings)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#E23744]">Penalties</span>
                <span className="text-[#E23744]">−{formatCurrency(weekPreview.penaltyTotal)}</span>
              </div>
              <div className="flex justify-between font-bold pt-1">
                <span className="text-white">Net this week</span>
                <span className={weekPreview.netTotal < 0 ? 'text-[#E23744]' : 'text-[#3AB757]'}>
                  {formatCurrency(weekPreview.netTotal)}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Next payout (display-only, Spec Part C) */}
      <div className="bg-[#252525] border border-[#363636] rounded-2xl p-4 flex items-center justify-between">
        <span className="flex items-center gap-2 text-xs font-medium text-[#9C9C9C]">
          <CalendarClock size={16} className="text-[#3AB757]" />
          Next payout
        </span>
        <span data-testid="next-payout-date" className="text-sm font-bold text-white">
          {nextPayout}
        </span>
      </div>

      {/* Weekly Chart */}
      {!error && (loading ? (
        <div className="bg-[#252525] border border-[#363636] rounded-2xl p-5 animate-pulse">
          <div className="h-4 w-24 bg-[#2C2C2C] rounded mb-4" />
          <div className="h-40 bg-[#2C2C2C]/50 rounded-xl" />
        </div>
      ) : (
        <WeeklyChart data={weekly.map(d => ({ date: d.date, deliveries: d.deliveries, total: d.total }))} />
      ))}

      {/* Daily Breakdown Accordion */}
      {!loading && !error && (
        <div className="bg-[#252525] border border-[#363636] rounded-2xl overflow-hidden">
          <div className="px-5 py-3 border-b border-[#363636]">
            <h3 className="font-heading text-sm font-bold text-[#9C9C9C] normal-case tracking-wide">
              Daily Breakdown
            </h3>
          </div>

          {weekly.filter(d => d.deliveries > 0).reverse().map((day) => (
            <div key={day.date} className="border-b border-[#363636]/30 last:border-0">
              <button
                onClick={() => setExpandedDay(expandedDay === day.date ? null : day.date)}
                className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-[#2C2C2C]/30 transition-colors"
              >
                <span className="text-xs font-medium text-white">&#128197; {formatDate(day.date)}</span>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-medium text-[#9C9C9C]">{day.deliveries} orders</span>
                  <span className="text-xs font-bold text-white">{formatCurrency(day.total)}</span>
                  <ChevronDown
                    size={14}
                    className={`text-[#9C9C9C] transition-transform duration-200 ${expandedDay === day.date ? 'rotate-180' : ''}`}
                  />
                </div>
              </button>

              <AnimatePresence>
                {expandedDay === day.date && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    className="overflow-hidden"
                  >
                    <div className="px-5 pb-4 space-y-1.5 bg-[#2C2C2C]/10">
                      <div className="flex justify-between text-xs font-medium">
                        <span className="text-[#9C9C9C]">Orders</span>
                        <span className="text-white">{day.deliveries}</span>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}

          {weekly.every(d => d.deliveries === 0) && (
            <div className="px-5 py-8 text-center">
              <p className="text-xs text-[#9C9C9C] font-medium">No deliveries this week yet</p>
            </div>
          )}
        </div>
      )}

      {/* Week Settled Badge */}
      {!loading && !error && settledAt && (() => {
        const netTotal = weekPreview?.netTotal ?? weekTotal.total;
        const balance = netTotal - settledAmount;
        const settledDate = new Date(settledAt).toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
        });
        const penaltyNote = weekPreview && weekPreview.penaltyTotal > 0 ? (
          <p className="text-[10px] text-[#E23744] font-medium mt-1">
            This week nets {formatCurrency(weekPreview.netTotal)} after{' '}
            {formatCurrency(weekPreview.penaltyTotal)} in penalties.
          </p>
        ) : null;

        if (balance < -0.01) {
          return (
            <div
              data-testid="settlement-owes"
              className="bg-[#252525] border border-[#E23744] border-l-4 border-l-[#E23744] rounded-2xl p-4 flex items-center gap-3"
            >
              <div className="w-10 h-10 bg-[#E23744]/10 rounded-xl flex items-center justify-center">
                <AlertCircle size={20} className="text-[#E23744]" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-bold text-white">Rider Owes Owner</p>
                <p className="text-xs text-[#9C9C9C] font-medium mt-0.5">
                  Paid {formatCurrency(settledAmount)} {'·'} Week net {formatCurrency(netTotal)} {'·'} Owe{' '}
                  {formatCurrency(Math.abs(balance))}
                </p>
                {settlementNotes && (
                  <p className="text-[10px] text-[#696969] font-medium mt-1 italic">&ldquo;{settlementNotes}&rdquo;</p>
                )}
                {penaltyNote}
              </div>
            </div>
          );
        }

        if (balance > 0.01) {
          return (
            <div
              data-testid="settlement-partial"
              className="bg-[#252525] border border-[#E2B93B] border-l-4 border-l-[#E2B93B] rounded-2xl p-4 flex items-center gap-3"
            >
              <div className="w-10 h-10 bg-[#E2B93B]/10 rounded-xl flex items-center justify-center">
                <AlertCircle size={20} className="text-[#E2B93B]" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-bold text-white">Partial Settlement Done</p>
                <p className="text-xs text-[#9C9C9C] font-medium mt-0.5">
                  Paid {formatCurrency(settledAmount)} of {formatCurrency(netTotal)}. Remaining{' '}
                  {formatCurrency(balance)} will be settled soon.
                </p>
                {settlementNotes && (
                  <p className="text-[10px] text-[#696969] font-medium mt-1 italic">&ldquo;{settlementNotes}&rdquo;</p>
                )}
                {penaltyNote}
              </div>
            </div>
          );
        }

        return (
          <div
            data-testid="settlement-settled"
            className="bg-[#252525] border border-[#3AB757] border-l-4 border-l-[#3AB757] rounded-2xl p-4 flex items-center gap-3"
          >
            <div className="w-10 h-10 bg-[#3AB757]/10 rounded-xl flex items-center justify-center">
              <CheckCircle size={20} className="text-[#3AB757]" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-bold text-white">This Week is Settled</p>
              <p className="text-xs text-[#9C9C9C] font-medium mt-0.5">
                Paid {formatCurrency(settledAmount)} on {settledDate}
              </p>
              {settlementNotes && (
                <p className="text-[10px] text-[#696969] font-medium mt-1 italic">&ldquo;{settlementNotes}&rdquo;</p>
              )}
              {penaltyNote}
            </div>
          </div>
        );
      })()}

      {/* Week Total Footer */}
      {!loading && !error && (weekTotal.total > 0 || (weekPreview?.netTotal ?? 0) !== 0) && (
        <div data-testid="week-total-footer" className="bg-[#252525] border border-[#363636] rounded-2xl p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#9C9C9C] normal-case tracking-wide">This Week</span>
            <span className={`text-lg font-bold ${netWeekTotal < 0 ? 'text-[#E23744]' : 'text-[#3AB757]'}`}>
              {formatCurrency(netWeekTotal)}
            </span>
          </div>
          <p className="text-xs text-[#9C9C9C] font-medium mt-1">
            {weekTotal.deliveries} deliveries
          </p>
        </div>
      )}
    </div>
  );
}