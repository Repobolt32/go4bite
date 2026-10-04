"use client";

import { useState, useEffect } from 'react';
import { useMenu } from '@/hooks/useMenu';
import { useCart } from '@/hooks/useCart';
import { Category } from '@/types/menu';
import CategoryTabs from '@/components/CategoryTabs';
import MenuItemCard from '@/components/MenuItemCard';
import MostOrderedStrip from '@/components/MostOrderedStrip';
import FloatingCart from '@/components/FloatingCart';
import { motion, AnimatePresence } from 'framer-motion';
import Header from '@/components/Header';
import Hero from '@/components/Hero';
import LiveOrderBanner from '@/components/LiveOrderBanner';
import LicenseLock from '@/components/LicenseLock';
import { getPublicLicenseState } from '@/app/actions/licenseActions';

export default function Home() {
  const [activeCategory, setActiveCategory] = useState<Category | 'All'>('All');
  const [showFloatingElements, setShowFloatingElements] = useState(false);
  const [locked, setLocked] = useState(false);
  const { menuItems, categories, loading } = useMenu(activeCategory);
  const { items, addToCart, removeFromCart, totalItems, totalPrice } = useCart();

  useEffect(() => {
    let cancelled = false;
    getPublicLicenseState().then((d) => {
      if (!cancelled) setLocked(d.locked);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleScroll = () => {
      // Show floating cart only after scrolling past the first 200px
      setShowFloatingElements(window.scrollY > 200);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const getQuantity = (id: string) => {
    return items.find((i) => i.id === id)?.quantity || 0;
  };

  if (locked) return <LicenseLock />;

  return (
    <div className="min-h-screen pb-40">
      <LiveOrderBanner />
      <Header />
      <Hero />

      <section id="menu-section" className="scroll-mt-6 bg-store-bg">
        <div className="mx-6 mt-8 flex flex-col desk:flex-row gap-8 items-start">
          <CategoryTabs
            categories={categories}
            activeCategory={activeCategory}
            onSelect={setActiveCategory}
          />
          <div className="flex-1 min-w-0 w-full">
            <MostOrderedStrip
              items={menuItems}
              getQuantity={getQuantity}
              onAdd={addToCart}
              onRemove={removeFromCart}
            />
            <main className="py-8">
              {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="bg-white rounded-bento h-64 animate-pulse border border-gray-100" />
                  ))}
                </div>
              ) : (
                <motion.div
                  layout
                  className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
                >
                  <AnimatePresence mode="popLayout">
                    {menuItems.map((item) => (
                      <MenuItemCard
                        key={item.id}
                        item={item}
                        quantity={getQuantity(item.id)}
                        onAdd={() => addToCart(item)}
                        onRemove={() => removeFromCart(item.id)}
                      />
                    ))}
                  </AnimatePresence>
                </motion.div>
              )}

              {!loading && menuItems.length === 0 && (
                <div className="text-center py-20 px-8">
                  <p className="text-xl font-bold text-gray-400">No dishes found in this category.</p>
                </div>
              )}

              {/* Spacer for FloatingCart overlap prevention */}
              <div className="h-24" aria-hidden="true" />
            </main>
          </div>
        </div>
      </section>

      {/* Floating Cart (Only shown after scrolling) */}
      <AnimatePresence>
        {showFloatingElements && (
          <FloatingCart totalItems={totalItems} totalPrice={totalPrice} />
        )}
      </AnimatePresence>
    </div>
  );
}
