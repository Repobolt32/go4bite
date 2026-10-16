"use client";

import { MenuItem } from '@/types/menu';
import MenuItemCard from '@/components/MenuItemCard';
import { restaurant } from '../../config/restaurant';

interface HomeFeedProps {
  items: MenuItem[];
  loading: boolean;
  getQuantity: (id: string) => number;
  onAdd: (item: MenuItem) => void;
  onRemove: (id: string) => void;
  onViewMenu: () => void;
}

export default function HomeFeed({ items, loading, getQuantity, onAdd, onRemove, onViewMenu }: HomeFeedProps) {
  const featured = items.filter(
    (item) => item.tags.includes('Most Ordered') || item.tags.includes('Recommended')
  );
  const feed = featured.length > 0 ? featured : items;

  return (
    <section aria-label="Home">
      <div className="bg-white border-b border-store-muted/10 px-6 pt-6 pb-5">
        <h1 className="font-display text-2xl font-bold text-store-ink tracking-tight">{restaurant.name}</h1>
        {restaurant.tagline && (
          <p className="font-body text-[12px] text-store-muted mt-1">{restaurant.tagline}</p>
        )}
      </div>

      <div className="px-6 pt-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-lg font-bold text-store-ink tracking-tight">Highly Ordered</h2>
          <button
            type="button"
            onClick={onViewMenu}
            className="font-body text-[11px] font-semibold text-store-accent"
          >
            View full menu →
          </button>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="bg-white rounded-store-lg h-40 animate-pulse border border-store-muted/10" />
            ))}
          </div>
        ) : feed.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {feed.map((item) => (
              <MenuItemCard
                key={item.id}
                item={item}
                quantity={getQuantity(item.id)}
                onAdd={() => onAdd(item)}
                onRemove={() => onRemove(item.id)}
              />
            ))}
          </div>
        ) : (
          <div className="text-center py-16">
            <p className="text-store-muted font-bold">No dishes available right now.</p>
          </div>
        )}
      </div>
    </section>
  );
}
