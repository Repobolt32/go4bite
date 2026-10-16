'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Image from 'next/image';
import {
  Save,
  ChefHat,
  Eye,
  EyeOff,
  TrendingUp,
  Plus,
  Trash2,
  Edit2,
  Loader2,
} from 'lucide-react';
import {
  addMenuItem,
  updateMenuItem,
  deleteMenuItem,
  toggleItemAvailability,
  updateItemPrice,
} from '@/app/actions/adminActions';
import { MenuItem, Category, CategoryData } from '@/types/menu';
import { useToast } from '@/components/ui/ToastProvider';
import { canOptimizeImageSrc } from '@/lib/imageOptimization';
import MenuItemFormModal, { MenuFormState } from './MenuItemFormModal';
import PriceEditCell from './PriceEditCell';

export default function MenuManagementClient({
  initialItems,
  categories
}: {
  initialItems: MenuItem[];
  categories: CategoryData[];
}) {
  const { push } = useToast();
  const [items, setItems] = useState<MenuItem[]>(initialItems);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'add' | 'edit'>('add');
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);

  // Delivery Radius Settings
  const [radius, setRadius] = useState(10);
  const [radiusLoading, setRadiusLoading] = useState(false);

  useEffect(() => {
    const init = async () => {
      const { getAppSettings } = await import('@/app/actions/settingsActions');
      const res = await getAppSettings();
      if (res.success && res.data) {
        setRadius(res.data.max_delivery_radius ?? 10);
      }
    };
    init();
  }, []);

  const handleUpdateRadius = async () => {
    setRadiusLoading(true);
    const { updateAppSettings } = await import('@/app/actions/settingsActions');
    const result = await updateAppSettings({ max_delivery_radius: radius });
    if (!result.success) {
      push('Failed to update radius: ' + result.error, 'error');
    } else {
      push('Delivery radius updated successfully!', 'success');
    }
    setRadiusLoading(false);
  };

  const handleOpenAddModal = () => {
    setModalMode('add');
    setSelectedItem(null);
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (item: MenuItem) => {
    setModalMode('edit');
    setSelectedItem(item);
    setIsModalOpen(true);
  };

  const handleSubmit = async (formData: MenuFormState): Promise<boolean> => {
    setLoading('modal');

    const data = {
      ...formData,
      price: parseFloat(formData.price),
      category: formData.category as Category,
      tags: selectedItem?.tags || []
    };

    let result;
    if (modalMode === 'add') {
      result = await addMenuItem(data);
    } else if (selectedItem) {
      result = await updateMenuItem(selectedItem.id, data);
    }

    if (result?.success) {
      if (modalMode === 'add' && result.data) {
        setItems(prev => [result.data as MenuItem, ...prev]);
      } else if (selectedItem) {
        setItems(prev => prev.map(i => i.id === selectedItem.id ? { ...i, ...data } : i));
      }
      setIsModalOpen(false);
      setSelectedItem(null);
      setLoading(null);
      return true;
    } else {
      push('Error: ' + result?.error, 'error');
      setLoading(null);
      return false;
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to hide this item from the menu?')) return;

    setLoading(id);
    const result = await deleteMenuItem(id);
    if (result.success) {
      setItems(prev => prev.map(i => i.id === id ? { ...i, is_available: false } : i));
    } else {
      push('Error: ' + result.error, 'error');
    }
    setLoading(null);
  };

  const handleToggleAvailability = async (id: string, currentStatus: boolean) => {
    setLoading(id);
    // Optimistic Update
    setItems((prev) => prev.map(item => item.id === id ? { ...item, is_available: !currentStatus } : item));

    const result = await toggleItemAvailability(id, !currentStatus);
    if (!result.success) {
      push('Failed to update availability: ' + result.error, 'error');
      // Rollback
      setItems((prev) => prev.map(item => item.id === id ? { ...item, is_available: currentStatus } : item));
    }
    setLoading(null);
  };

  const handlePriceSave = async (id: string, priceStr: string) => {
    const newPrice = parseFloat(priceStr);
    if (isNaN(newPrice)) return;

    setLoading(id);
    const result = await updateItemPrice(id, newPrice);
    if (result.success) {
      setItems((prev) => prev.map(item => item.id === id ? { ...item, price: newPrice } : item));
      setEditingId(null);
    } else {
      push('Failed to update price: ' + result.error, 'error');
    }
    setLoading(null);
  };

  // Group items by category (using the prop list to ensure order and completeness)
  const displayCategories = categories.length > 0
    ? categories
    : Array.from(new Set(items.map(i => i.category || 'Uncategorized'))).map(name => ({ id: name, name } as CategoryData));

  return (
    <div className="space-y-12 pb-32">
      {/* Menu action cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1 — Add New Dish */}
        <div className="bg-white p-5 md:p-8 rounded-3xl border border-slate-100 shadow-sm flex items-center justify-between gap-6">
          <div>
            <h2 className="text-sm font-black text-slate-400 uppercase tracking-widest">Menu</h2>
            <p className="text-slate-500 text-sm">Add a new dish to your menu.</p>
          </div>
          <button
            onClick={handleOpenAddModal}
            className="shrink-0 flex items-center justify-center gap-2 bg-primary text-white px-6 py-4 md:py-3 rounded-2xl font-black uppercase tracking-widest hover:scale-105 active:scale-95 transition-all shadow-lg shadow-primary/20"
          >
            <Plus size={20} /> Add New Dish
          </button>
        </div>

        {/* Card 2 — Delivery Radius */}
        <div className="bg-white p-5 md:p-8 rounded-3xl border border-slate-100 shadow-sm">
          <h2 className="text-sm font-black text-slate-400 uppercase tracking-widest mb-4 flex items-center gap-2">
            <TrendingUp size={16} className="text-primary" />
            Delivery Settings
          </h2>
          <div className="flex flex-col sm:flex-row items-center gap-4">
            <div className="flex-1 w-full">
              <label htmlFor="maxRadius" className="block text-xs font-bold text-slate-500 mb-2">Maximum Delivery Radius (Kilometers)</label>
              <div className="relative">
                <input
                  id="maxRadius"
                  type="number"
                  value={radius}
                  onChange={(e) => setRadius(parseFloat(e.target.value))}
                  className="w-full bg-slate-50 border-2 border-slate-100 rounded-2xl p-4 pl-12 font-black text-slate-900 focus:border-primary outline-none transition-all"
                  placeholder="e.g. 10"
                />
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-bold">KM</span>
              </div>
            </div>
            <button
              onClick={handleUpdateRadius}
              disabled={radiusLoading}
              className="w-full sm:w-auto bg-slate-900 text-white px-8 py-4 rounded-2xl font-black uppercase tracking-widest hover:bg-slate-800 transition-all flex items-center justify-center gap-2"
            >
              {radiusLoading ? <Loader2 className="animate-spin" size={20} /> : <Save size={20} />}
              Save Radius
            </button>
          </div>
        </div>
      </div>

      {displayCategories.map((cat) => (
        <section key={cat.id} className="space-y-6">
          <div className="flex items-center gap-3 px-2">
            <div className="p-2 bg-primary/10 rounded-xl">
              <ChefHat className="text-primary" size={20} />
            </div>
            <h2 className="font-heading text-xl font-bold tracking-tight text-slate-800 uppercase tracking-widest">{cat.name}</h2>
            <div className="flex-1 h-[1px] bg-slate-100" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            <AnimatePresence>
              {items
                .filter(i => (i.category_id === cat.id) || (i.category === cat.name))
                .map((item) => (
                  <motion.div
                    layout
                    key={item.id}
                    data-testid="menu-item-card"
                    className={`bg-white rounded-[2rem] md:rounded-[2.5rem] p-4 md:p-6 border border-slate-100 shadow-sm hover:shadow-xl hover:shadow-slate-200/50 transition-all group relative overflow-hidden ${!item.is_available ? 'grayscale opacity-75' : ''
                      }`}
                  >
                    <div className="flex items-start gap-6 relative z-10">
                      {/* Image Preview */}
                      <div className="w-20 h-20 rounded-2xl bg-slate-50 border border-slate-100 overflow-hidden flex-shrink-0 relative group flex items-center justify-center">
                        {item.image_url ? (
                          <Image
                            src={item.image_url}
                            alt={item.name}
                            width={80}
                            height={80}
                            unoptimized={!canOptimizeImageSrc(item.image_url)}
                            className="w-full h-full object-cover transition-transform group-hover:scale-110"
                          />
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center bg-slate-50 text-slate-300 group-hover:bg-slate-100 transition-colors">
                            <ChefHat size={32} strokeWidth={1.5} />
                          </div>
                        )}
                        <button
                          onClick={() => handleOpenEditModal(item)}
                          className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white"
                        >
                          <Edit2 size={16} />
                        </button>
                      </div>

                      <div className="flex-1">
                        <div className="flex items-start justify-between mb-2">
                          <h3 className="font-black text-slate-900 leading-tight">{item.name}</h3>
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => handleOpenEditModal(item)}
                              className="p-2 text-slate-400 hover:text-primary hover:bg-primary/5 rounded-xl transition-all"
                              aria-label={`Edit ${item.name}`}
                              title="Edit"
                            >
                              <Edit2 size={18} />
                            </button>
                            <button
                              onClick={() => handleToggleAvailability(item.id, item.is_available)}
                              disabled={loading === item.id}
                              className={`p-2 rounded-xl transition-all ${item.is_available
                                  ? 'bg-green-50 text-green-600 hover:bg-green-100'
                                  : 'bg-red-50 text-red-600 hover:bg-red-100'
                                }`}
                              aria-label={item.is_available ? "Hide from menu" : "Show on menu"}
                              title={item.is_available ? "Hide" : "Show"}
                            >
                              {item.is_available ? <Eye size={18} /> : <EyeOff size={18} />}
                            </button>
                            <button
                              onClick={() => handleDelete(item.id)}
                              className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition-all"
                              aria-label={`Delete ${item.name}`}
                              title="Delete"
                            >
                              <Trash2 size={18} />
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 mb-4">
                          <span className={`text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-md ${item.is_available ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'
                            }`}>
                            {item.is_available ? 'In Stock' : 'Hidden'}
                          </span>
                        </div>

                        {/* Price Controls */}
                        <div className="flex items-center gap-3">
                          <PriceEditCell
                            editing={editingId === item.id}
                            loading={loading === item.id}
                            initialPrice={String(item.price)}
                            onStartEdit={() => setEditingId(item.id)}
                            onSave={(price) => handlePriceSave(item.id, price)}
                            onCancel={() => setEditingId(null)}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Background Visual Decoration */}
                    <div className="absolute -bottom-6 -right-6 opacity-[0.03] group-hover:opacity-[0.07] transition-opacity">
                      <TrendingUp size={120} strokeWidth={1} />
                    </div>
                  </motion.div>
                ))}
            </AnimatePresence>
          </div>
        </section>
      ))}
      <MenuItemFormModal
        isOpen={isModalOpen}
        mode={modalMode}
        initialItem={selectedItem}
        categories={categories}
        onClose={() => setIsModalOpen(false)}
        onSubmit={handleSubmit}
        push={push}
      />
    </div>
  );
}
