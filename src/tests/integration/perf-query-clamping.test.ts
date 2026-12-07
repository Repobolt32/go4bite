import { describe, it, expect } from 'vitest';
import { getCancelledOrdersPageData } from '@/app/admin/cancelled-orders/page';
import { loadHomeMenu, MENU_ITEM_PERF_COLUMNS } from '@/lib/homeMenu';
import { OWNER_ORDER_COLUMNS, OWNER_ORDER_COLUMN_LIST } from '@/lib/ownerOrderColumns';
import { supabase } from '@/lib/supabase';
import { supabaseAdmin } from '@/lib/supabaseAdmin';

const ALLOWED_MENU_COLUMNS = new Set([
  'id',
  'name',
  'price',
  'category_id',
  'image_url',
  'description',
  'tags',
  'is_available',
  'is_veg',
]);

describe('perf-query-clamping integration (T1.3, T4.4)', () => {
  it('T1.3: calls real cancelled-orders loader and caps results to 100 rows newest-first', async () => {
    const { orders } = await getCancelledOrdersPageData();

    expect(Array.isArray(orders)).toBe(true);
    expect(orders.length).toBeLessThanOrEqual(100);

    // Verify newest-first ordering
    for (let i = 0; i < orders.length - 1; i++) {
      const t1 = new Date(orders[i].created_at).getTime();
      const t2 = new Date(orders[i + 1].created_at).getTime();
      expect(t1).toBeGreaterThanOrEqual(t2);
    }
  });

  it('T4.4: MENU_ITEM_PERF_COLUMNS restricts menu_items select to needed columns only', async () => {
    const requestedColumns = MENU_ITEM_PERF_COLUMNS.split(',').map((c) => c.trim());
    expect(requestedColumns).not.toContain('*');

    for (const col of requestedColumns) {
      expect(ALLOWED_MENU_COLUMNS.has(col)).toBe(true);
    }

    const res = await supabase.from('menu_items').select(MENU_ITEM_PERF_COLUMNS).limit(10);
    expect(res.error).toBeNull();
    expect(res.data).toBeDefined();

    if (res.data && res.data.length > 0) {
      for (const row of res.data) {
        const rowKeys = Object.keys(row);
        for (const key of rowKeys) {
          expect(ALLOWED_MENU_COLUMNS.has(key)).toBe(true);
        }
      }
    }
  });

  it('T4.4: calls real loadHomeMenu loader and returns valid menu data', async () => {
    const data = await loadHomeMenu();
    // In test environment, data can be non-null if menu items exist
    if (data) {
      expect(Array.isArray(data.categories)).toBe(true);
      expect(Array.isArray(data.items)).toBe(true);
    }
  });

  it('Ticket 08: OWNER_ORDER_COLUMNS selects only rendered fields and excludes route_polyline', async () => {
    const allowed = new Set<string>(OWNER_ORDER_COLUMN_LIST);
    const requested = OWNER_ORDER_COLUMNS.split(',').map((c) => c.trim());
    expect(requested).not.toContain('*');
    expect(allowed.has('route_polyline')).toBe(false);
    expect(allowed.has('delivery_code_encrypted')).toBe(false);

    const res = await supabaseAdmin
      .from('orders')
      .select(OWNER_ORDER_COLUMNS)
      .is('deleted_at', null)
      .limit(5);
    expect(res.error).toBeNull();
    expect(res.data).toBeDefined();

    for (const row of res.data ?? []) {
      const keys = Object.keys(row);
      expect(keys).not.toContain('route_polyline');
      for (const key of keys) {
        expect(allowed.has(key)).toBe(true);
      }
    }
  });
});
