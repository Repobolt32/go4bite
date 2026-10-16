"use client";

import { useState, useEffect } from 'react';
import { useMenu } from '@/hooks/useMenu';
import { useCart } from '@/hooks/useCart';
import { Category } from '@/types/menu';
import Header from '@/components/Header';
import LiveOrderBanner from '@/components/LiveOrderBanner';
import LicenseLock from '@/components/LicenseLock';
import FloatingCart from '@/components/FloatingCart';
import HomeFeed from '@/components/HomeFeed';
import MenuView from '@/components/MenuView';
import CartView from '@/components/CartView';
import CustomerBottomNav, { type CustomerTab } from '@/components/CustomerBottomNav';
import { getPublicLicenseState } from '@/app/actions/licenseActions';

export default function Home() {
  const [activeTab, setActiveTab] = useState<CustomerTab>('home');
  const [activeCategory, setActiveCategory] = useState<Category | 'All'>('All');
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

  const getQuantity = (id: string) => items.find((i) => i.id === id)?.quantity || 0;

  if (locked) return <LicenseLock />;

  return (
    <div className="min-h-screen bg-store-bg pb-28">
      <LiveOrderBanner />
      <Header variant="light" />

      <main className="pt-20">
        {activeTab === 'home' && (
          <HomeFeed
            items={menuItems}
            loading={loading}
            getQuantity={getQuantity}
            onAdd={addToCart}
            onRemove={removeFromCart}
            onViewMenu={() => setActiveTab('menu')}
          />
        )}
        {activeTab === 'menu' && (
          <MenuView
            categories={categories}
            activeCategory={activeCategory}
            onSelectCategory={setActiveCategory}
            items={menuItems}
            loading={loading}
            getQuantity={getQuantity}
            onAdd={addToCart}
            onRemove={removeFromCart}
          />
        )}
        {activeTab === 'cart' && (
          <CartView
            items={items}
            totalPrice={totalPrice}
            onRemove={removeFromCart}
            onBrowseMenu={() => setActiveTab('menu')}
          />
        )}
      </main>

      {totalItems > 0 && <FloatingCart totalItems={totalItems} totalPrice={totalPrice} />}

      <CustomerBottomNav activeTab={activeTab} onSelect={setActiveTab} cartCount={totalItems} />
    </div>
  );
}
