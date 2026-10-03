"use client";

import { MenuItem } from "@/types/menu";
import MenuItemCard from "@/components/MenuItemCard";

interface MostOrderedStripProps {
  items: MenuItem[];
}

export default function MostOrderedStrip({ items }: MostOrderedStripProps) {
  const mostOrdered = items.filter(
    (item) => item.tags.includes("Most Ordered") || item.tags.includes("Recommended")
  );

  if (mostOrdered.length === 0) return null;

  return (
    <section className="bg-store-bg px-6 py-6">
      <h2 className="font-display text-store-ink text-xl font-bold tracking-tight mb-4">
        Most Ordered
      </h2>
      <div className="overflow-x-auto hide-scrollbar">
        <div className="flex gap-4 pb-2">
          {mostOrdered.map((item) => (
            <div key={item.id} className="w-72 shrink-0">
              <MenuItemCard item={item} quantity={0} onAdd={() => {}} onRemove={() => {}} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
