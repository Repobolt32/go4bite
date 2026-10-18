"use client";
import React from 'react';
import { Receipt } from 'lucide-react';
import { computeBillMath, round2 } from '@/lib/billMath';

interface Props {
  itemsSubtotal: number;
  discountAmount: number;
  deliveryFee: number;
  totalAmount: number;
  taxEnabled: boolean;
  gstRate: number;
}
const rupee = (n: number) => `₹${Math.abs(n).toFixed(2)}`;

export default function BillDetails({
  itemsSubtotal,
  discountAmount,
  deliveryFee,
  totalAmount,
  taxEnabled,
  gstRate,
}: Props) {
  const m = computeBillMath({ itemsSubtotal, discountAmount, deliveryFee, totalAmount, taxEnabled, gstRate });
  const rate = gstRate > 0 ? gstRate : 5;
  return (
    <details className="bg-white rounded-bento border-2 border-slate-100 shadow-md" data-testid="bill-details" open>
      <summary className="flex items-center justify-between p-4 sm:p-6 cursor-pointer font-bold text-slate-900">
        <span className="flex items-center gap-2">
          <Receipt size={18} className="text-primary" />
          Bill Details
        </span>
        <span className="text-lg font-black">₹{totalAmount.toFixed(2)}</span>
      </summary>
      <div className="px-4 sm:px-6 pb-4 space-y-2 text-sm font-bold text-slate-600">
        <Row label="Sub Total" value={rupee(round2(itemsSubtotal))} />
        {discountAmount > 0 && <Row label="Discount" value={`-${rupee(discountAmount)}`} green />}
        {taxEnabled && <Row label="Taxable Value" value={rupee(m.taxable)} />}
        {taxEnabled && m.taxTotal > 0 && (
          <>
            <Row label={`CGST ${rate / 2}%`} value={rupee(m.cgst)} />
            <Row label={`SGST ${rate / 2}%`} value={rupee(m.sgst)} />
          </>
        )}
        {deliveryFee > 0 && <Row label="Delivery Fee" value={rupee(deliveryFee)} />}
        {m.roundOff !== 0 && <Row label="Round off" value={`${m.roundOff > 0 ? '+' : '-'}${rupee(m.roundOff)}`} />}
        {taxEnabled && <p className="text-[11px] font-medium text-slate-400">Prices include GST</p>}
        <div className="border-t-2 border-slate-100 pt-3 flex justify-between text-lg font-black text-gray-900">
          <span>GRAND TOTAL</span>
          <span>₹{totalAmount.toFixed(2)}</span>
        </div>
      </div>
    </details>
  );
}

function Row({ label, value, green }: { label: string; value: string; green?: boolean }) {
  return (
    <div className={`flex justify-between ${green ? 'text-green-600' : ''}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
