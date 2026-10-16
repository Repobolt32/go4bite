"use client";

import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import Image from 'next/image';
import type { CartItem } from '@/types/menu';

interface CartItemsProps {
  items: CartItem[];
  onRemove: (id: string) => void;
}

export default function CartItems({ items, onRemove }: CartItemsProps) {
  return (
    <ul className="divide-y divide-gray-50">
      <AnimatePresence mode="popLayout">
        {items.map((item) => (
          <motion.li
            key={item.id}
            layout
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="p-4 flex items-center gap-4 group"
          >
            {item.image_url ? (
              <div className="relative w-16 h-16 rounded-xl overflow-hidden flex-shrink-0">
                <Image src={item.image_url} alt={item.name} fill sizes="4rem" className="object-cover" />
              </div>
            ) : (
              <div className="w-16 h-16 bg-gray-50 rounded-xl flex items-center justify-center text-gray-300 font-black text-xl">
                {item.name[0]}
              </div>
            )}

            <div className="flex-grow">
              <div className="flex justify-between items-start">
                <h3 className="font-bold text-gray-900 group-hover:text-primary transition-colors">{item.name}</h3>
                <button
                  onClick={() => onRemove(item.id)}
                  aria-label={`Remove ${item.name} from cart`}
                  className="p-1 hover:bg-red-50 text-gray-300 hover:text-red-500 rounded-full transition-all opacity-0 group-hover:opacity-100"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="flex justify-between items-center mt-1">
                <p className="text-sm font-medium text-gray-500">
                  <span className="text-primary font-black">Rs {item.price}</span> × {item.quantity}
                </p>
                <p className="font-black text-gray-900">Rs {item.price * item.quantity}</p>
              </div>
            </div>
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}
