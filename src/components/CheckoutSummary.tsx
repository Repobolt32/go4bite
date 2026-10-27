"use client";

import { useCart } from '@/hooks/useCart';
import { ShoppingBag, Tag, Truck } from 'lucide-react';
import CartItems from '@/components/CartItems';
import type { OfferResult } from '@/lib/offers';

interface CheckoutSummaryProps {
  offerResult?: OfferResult;
  minOrderAmount?: number;
  taxCfg?: { taxEnabled: boolean; gstRate: number };
}

import { computeBillMath } from '@/lib/billMath';

export default function CheckoutSummary({ offerResult, minOrderAmount, taxCfg }: CheckoutSummaryProps) {
  const { items, totalPrice, removeFromCart, mounted } = useCart();

  if (!mounted) return (
    <div className="bg-white p-8 rounded-bento border border-gray-100 flex items-center justify-center">
      <div className="animate-pulse flex space-x-4">
        <div className="rounded-full bg-gray-200 h-10 w-10"></div>
        <div className="flex-1 space-y-6 py-1">
          <div className="h-2 bg-gray-200 rounded"></div>
        </div>
      </div>
    </div>
  );

  if (items.length === 0) {
    return (
      <div className="bg-white p-8 rounded-bento border border-gray-100 text-center">
        <div className="inline-flex p-3 bg-gray-50 rounded-full mb-4">
          <ShoppingBag className="text-gray-300" size={32} />
        </div>
        <p className="text-gray-400 font-bold">Your cart is empty.</p>
      </div>
    );
  }

  const discount = offerResult?.discountAmount ?? 0;
  const delivery = offerResult?.finalDeliveryFee ?? 0;
  const rate = Number(taxCfg?.gstRate) > 0 ? Number(taxCfg?.gstRate) : 5;
  const taxEnabled = Boolean(taxCfg?.taxEnabled);

  const bill = computeBillMath({
    itemsSubtotal: totalPrice,
    discountAmount: discount,
    deliveryFee: delivery,
    taxEnabled,
    gstRate: rate,
  });
  const payableTotal = bill.total;

  return (
    <div className="bg-white rounded-bento border border-gray-100 shadow-sm overflow-hidden">
      <CartItems items={items} onRemove={removeFromCart} />
      
      <div className="bg-gray-50 p-6 border-t border-gray-100 space-y-2">
        <div className="flex justify-between items-center text-sm text-gray-600">
          <span>Subtotal</span>
          <span>₹{totalPrice.toFixed(2)}</span>
        </div>
        {discount > 0 && (
          <div className="flex justify-between items-center text-sm">
            <span className="flex items-center gap-1.5 text-green-600 font-medium">
              <Tag size={14} />
              Discount
            </span>
            <span className="text-green-600 font-bold">-₹{discount.toFixed(2)}</span>
          </div>
        )}
        {taxEnabled && bill.taxTotal > 0 && (
          <div className="flex justify-between items-center text-sm text-gray-600">
            <span>GST ({rate}%)</span>
            <span>₹{bill.taxTotal.toFixed(2)}</span>
          </div>
        )}
        {offerResult && offerResult.appliedOffers.some(o => o.type === 'free_delivery') ? (
          <div className="flex justify-between items-center text-sm">
            <span className="flex items-center gap-1.5 text-green-600 font-medium">
              <Truck size={14} />
              Delivery
            </span>
            <span className="text-green-600 font-bold">Free</span>
          </div>
        ) : delivery > 0 ? (
          <div className="flex justify-between items-center text-sm text-gray-600">
            <span>Delivery</span>
            <span>₹{delivery.toFixed(2)}</span>
          </div>
        ) : null}
        <div className="flex justify-between items-center pt-2 border-t border-gray-200">
          <span className="font-bold uppercase tracking-widest text-xs text-gray-400">Total</span>
          <div className="text-right">
            {discount > 0 && (
              <span className="text-sm text-gray-400 line-through mr-2">₹{totalPrice.toFixed(2)}</span>
            )}
            <span className="text-2xl font-black text-primary">
              ₹{payableTotal.toFixed(2)}
            </span>
          </div>
        </div>
        {minOrderAmount && minOrderAmount > 0 && totalPrice < minOrderAmount ? (
          <div className="mt-2 text-xs font-medium text-amber-800 bg-amber-50 p-2 rounded-lg border border-amber-200 flex items-center justify-between">
            <span>Minimum order: ₹{minOrderAmount}</span>
            <span className="font-bold">Add ₹{minOrderAmount - totalPrice} more</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
