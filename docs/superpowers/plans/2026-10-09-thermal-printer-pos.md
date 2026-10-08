# Thermal Printer POS (KOT + Bill) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owner POS prints a KOT when an order is Accepted and a Bill on demand, to an Epson network thermal printer over raw ESC/POS from the Electron app, with an optional GST-breakup toggle in owner Settings.

**Architecture:** Printing is a local-device job, so it lives in the Electron main process: `node-thermal-printer` sends raw ESC/POS to the printer's TCP port 9100. The web app fetches a print DTO via a new server action (`getOrderForPrint`) and hands it to the Electron main over IPC (`print-receipt`). Layout builders are pure CJS functions in `electron/printer/`, unit-tested in Vitest through a duck-typed printer stub. GST is a single `restaurant_profile.tax_enabled` toggle with tax-inclusive math (fixed statutory rates: CGST 2.5% + SGST 2.5%) — prices, checkout totals, and Razorpay amounts never change.

**Tech Stack:** `node-thermal-printer` (ESC/POS, EPSON type), Electron IPC (`ipcMain.handle` + `contextBridge`), Next.js server actions, Supabase (`restaurant_profile`), Vitest.

## Task Dependency Map (what can run in parallel / cloud)

| Task | Depends on | Independent? | Where to run |
|------|-----------|--------------|--------------|
| **T1** — GST toggle (migration + settings UI) | — | ✅ **YES** | Cloud instance, parallel |
| **T2** — Print DTO (`getOrderForPrint` + types) | — | ✅ **YES** | Cloud instance, parallel |
| T3 — Electron engine (format/math/KOT/bill/IPC) | T1, T2 | ❌ chain | After T1+T2 merged |
| T4 — client bridge + KOT-on-accept | T2, T3 | ❌ chain | Sequential |
| T5 — Print Bill button | T4 | ❌ chain | Sequential |
| T6 — Printer settings panel | T3 | ❌ chain | Sequential |
| T7 — Full verification | all | ❌ chain | Last, on merged main |

- **Only T1 and T2 are independent** — different files, zero overlap (`src/app/actions/restaurantProfileActions.ts`, `RestaurantInfoForm.tsx`, migration, `database.types.ts` vs `src/types/print.ts`, `printActions.ts`, their tests). They can be built in parallel cloud instances on branches `feat/t1-gst-toggle` and `feat/t2-print-dto`, then merged in either order (no conflict surface).
- T3+ are a strict chain (the dependency graph is linear: T1+T2 → T3 → T4 → T5 → T6 → T7); keep them in one session/branch, sequential, green-checkpoint commits after each.
- Every task's gate before merge: `npm run lint` + `npx vitest run <touched tests>` + `npm run build`.

## Global Constraints

- Template rules: **no restaurant-specific values in code**. Resto name/address/GSTIN/phone come from `restaurant_profile` rows; times come from the device-local clock (POS machine sits in the restaurant).
- Currency on prints: **"Rs." — never "₹"** (ESC/POS code pages lack ₹; this caused encoding bugs elsewhere).
- All orders are prepaid: bill always prints a `PAID` top banner. `payment_method === 'cod'` still maps to a defensive "Cash on Delivery" line.
- Paper v1: **80 mm, 48-char lines** (`node-thermal-printer` `width: 48`). No 58 mm config (YAGNI).
- Print triggers: KOT auto-prints on Accept success; Bill prints only via an explicit **"Print Bill"** button (ready + out_for_delivery cards).
- Web (non-Electron): auto-KOT is a **silent no-op**; explicit button clicks surface "Printing requires the desktop app". No QZ Tray, no cloud print, no Capacitor changes.
- Server actions return `{ success, data?, error? }`. Don't touch `src/lib/razorpay.ts` or auth code. Don't rename `.glass-card` (E2E selectors).
- Order numbers: reuse existing `friendly_id` + `formatFriendlyId(friendly_id, id)` → `#GR-142` / `#a1b2c3d4`. **No new sequence/migration for numbers.**
- GST math (inclusive): `taxable = itemsSubtotal - discount`; `taxTotal = round2(taxable * 5 / 105)`; `cgst = round2(taxTotal/2)`; `sgst = taxTotal - cgst`; `base = taxable - taxTotal`; `roundOff = totalAmount - (base + taxTotal + deliveryFee)`. Rates fixed at 2.5% + 2.5%; the toggle is the only knob.

## File Structure

**Create:**
- `supabase/migrations/20261009000000_restaurant_profile_tax_enabled.sql`
- `src/types/print.ts` — `PrintDTO` / `PrintItem` / `PrintRestaurant`
- `src/app/actions/printActions.ts` — `getOrderForPrint`
- `src/lib/printing/client.ts` — `printReceipt`, `canPrint`, `PRINT_SKIPPED`
- `electron/printer/format.js`, `electron/printer/billMath.js`, `electron/printer/kot.js`, `electron/printer/bill.js`, `electron/printer/printReceipt.js` (CJS)
- `src/components/admin/PrinterSettingsPanel.tsx`
- Tests: `src/tests/unit/printer/electronPrint.test.ts`, `src/tests/unit/actions/printActions.test.ts`, `src/tests/unit/printing/client.test.ts`, `src/tests/unit/components/PrinterSettingsPanel.test.tsx`, `src/tests/unit/components/RestaurantInfoForm.test.tsx`

**Modify:**
- `src/app/actions/restaurantProfileActions.ts` — `taxEnabled` get/save/validate
- `src/types/database.types.ts:722` (restaurant_profile) — `tax_enabled`
- `src/components/admin/RestaurantInfoForm.tsx` — GST toggle
- `src/app/admin/settings/page.tsx` — render `PrinterSettingsPanel`
- `src/components/owner/OrderCard.tsx` — `onPrintBill` prop + buttons
- `src/components/owner/OwnerDashboardClient.tsx` (OrderCard sites :385, :408, :451; `handleAccept` :142) — KOT hook + bill handler
- `src/app/admin/layout.tsx` (:296–322) — KOT hook on bell accept
- `electron/main.js` — print IPC handlers
- `electron/preload.js` — bridge additions
- `package.json` — `node-thermal-printer` dep + `build.files`
- Existing tests extended: `restaurantProfileActions.test.ts`, `OwnerDashboardClient.test.tsx`, `OrderCard.test.tsx`

---

### Task 1: GST tax toggle (migration + profile action + Settings UI)

**Files:**
- Create: `supabase/migrations/20261009000000_restaurant_profile_tax_enabled.sql`
- Modify: `src/app/actions/restaurantProfileActions.ts`, `src/types/database.types.ts:722`, `src/components/admin/RestaurantInfoForm.tsx`
- Test: `src/tests/unit/actions/restaurantProfileActions.test.ts`, `src/tests/unit/components/RestaurantInfoForm.test.tsx`

**Interfaces:**
- Produces: `getRestaurantProfile()` → `data.taxEnabled: boolean`; `saveRestaurantProfile({ ..., taxEnabled: boolean })`. Restaurant-neutral migration adds `restaurant_profile.tax_enabled BOOLEAN NOT NULL DEFAULT false`.

- [ ] **Step 1: Write failing action tests** — append to `src/tests/unit/actions/restaurantProfileActions.test.ts` (mocks already exist in that file: `db.from`, `authMocks`, `credsMocks`):

```ts
describe('tax_enabled', () => {
  it('getRestaurantProfile returns taxEnabled false when column absent from row', async () => {
    db.from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { ...validProfileRow }, error: null }) }) }),
    });
    const res = await getRestaurantProfile();
    expect(res.success).toBe(true);
    expect(res.data?.taxEnabled).toBe(false);
  });

  it('getRestaurantProfile returns taxEnabled true when set', async () => {
    db.from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { ...validProfileRow, tax_enabled: true }, error: null }) }) }),
    });
    const res = await getRestaurantProfile();
    expect(res.success).toBe(true);
    expect(res.data?.taxEnabled).toBe(true);
  });

  it('saveRestaurantProfile persists taxEnabled true in upsert payload', async () => {
    let captured: Record<string, unknown> = {};
    db.from.mockReturnValueOnce({
      upsert: async (payload: Record<string, unknown>) => { captured = payload; return { error: null }; },
    });
    const res = await saveRestaurantProfile({ ...validPayload, taxEnabled: true });
    expect(res.success).toBe(true);
    expect(captured.tax_enabled).toBe(true);
  });

  it('saveRestaurantProfile defaults taxEnabled to false when omitted', async () => {
    let captured: Record<string, unknown> = {};
    db.from.mockReturnValueOnce({
      upsert: async (payload: Record<string, unknown>) => { captured = payload; return { error: null }; },
    });
    const res = await saveRestaurantProfile(validPayload);
    expect(res.success).toBe(true);
    expect(captured.tax_enabled).toBe(false);
  });
});
```

(`validProfileRow` = a minimal object with the profile columns the select already returns; define it once above the describe.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/tests/unit/actions/restaurantProfileActions.test.ts`
Expected: FAIL (`taxEnabled` undefined / `tax_enabled` undefined in upsert payload).

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261009000000_restaurant_profile_tax_enabled.sql`:

```sql
-- GST breakup toggle for printed bills (restaurant-neutral; on by owner choice).
-- Inclusive pricing: enabling the toggle only changes what the bill SHOWS,
-- never order totals or payment amounts.
ALTER TABLE public.restaurant_profile
  ADD COLUMN IF NOT EXISTS tax_enabled BOOLEAN NOT NULL DEFAULT false;
```

- [ ] **Step 4: Update generated types** — in `src/types/database.types.ts` find `restaurant_profile` (line ~722). Add `tax_enabled: boolean;` after `iso_license` in `Row`; add `tax_enabled?: boolean;` in `Insert` and `Update`.

- [ ] **Step 5: Implement action changes** in `src/app/actions/restaurantProfileActions.ts`:
  - `RestaurantProfileData`: add `taxEnabled: boolean;`
  - `EMPTY_PROFILE`: add `taxEnabled: false,`
  - `validateProfile` input type: add `taxEnabled?: boolean;`; in the normalized return add `taxEnabled: input.taxEnabled === true,`
  - `getRestaurantProfile` select string: `'name, email, phone, address, city, state, pincode, gstin, fssai_license, iso_license, tax_enabled'`; mapped data adds `taxEnabled: data.tax_enabled ?? false,`
  - `saveRestaurantProfile` input type: add `taxEnabled?: boolean;`; upsert object adds `tax_enabled: input.taxEnabled === true,`

- [ ] **Step 6: Run action tests to verify they pass**

Run: `npx vitest run src/tests/unit/actions/restaurantProfileActions.test.ts`
Expected: PASS (all, including pre-existing).

- [ ] **Step 7: Write failing form test** — `src/tests/unit/components/RestaurantInfoForm.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  getRestaurantProfile: vi.fn(),
  saveRestaurantProfile: vi.fn(),
}));

vi.mock('@/app/actions/restaurantProfileActions', () => mocks);
vi.mock('@/components/ui/ToastProvider', () => ({
  useToast: () => ({ push: vi.fn() }),
}));

import RestaurantInfoForm from '@/components/admin/RestaurantInfoForm';

const profileRow = {
  success: true,
  data: {
    name: 'Test Hotel', email: 'a@b.com', phone: '9876543210',
    address: '123 MG Road', city: 'Pune', state: 'Maharashtra',
    pincode: '411001', gstin: '07ABCDE1234F1Z5', fssai_license: '', iso_license: '',
    taxEnabled: false,
  },
};

describe('RestaurantInfoForm GST toggle', () => {
  it('renders the GST breakup toggle unchecked when taxEnabled false', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    render(<RestaurantInfoForm />);
    await waitFor(() =>
      expect(screen.getByLabelText(/show gst breakup on bills/i)).toBeInTheDocument()
    );
    expect(screen.getByLabelText(/show gst breakup on bills/i)).not.toBeChecked();
  });

  it('saves taxEnabled true when toggle is switched on', async () => {
    mocks.getRestaurantProfile.mockResolvedValue(profileRow);
    mocks.saveRestaurantProfile.mockResolvedValue({ success: true });
    render(<RestaurantInfoForm />);
    const toggle = await screen.findByLabelText(/show gst breakup on bills/i);
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mocks.saveRestaurantProfile).toHaveBeenCalled());
    expect(mocks.saveRestaurantProfile.mock.calls[0][0].taxEnabled).toBe(true);
  });
});
```

- [ ] **Step 8: Run form test to verify it fails**

Run: `npx vitest run src/tests/unit/components/RestaurantInfoForm.test.tsx`
Expected: FAIL — no label `Show GST breakup on bills`.

- [ ] **Step 9: Add the toggle to `RestaurantInfoForm.tsx`**
  - `const [taxEnabled, setTaxEnabled] = useState(false);`
  - Load: `setTaxEnabled(!!data.taxEnabled);` next to `setGstin(...)` (~line 43)
  - Save payload: include `taxEnabled,` next to `gstin` (~line 95)
  - After the GSTIN input block (~line 253) render:

```tsx
<label className="flex items-center gap-2 text-sm font-bold text-gray-700">
  <input
    type="checkbox"
    checked={taxEnabled}
    onChange={(e) => setTaxEnabled(e.target.checked)}
    aria-label="Show GST breakup on bills"
    className="h-4 w-4 rounded border-gray-300"
  />
  Show GST breakup on bills (CGST 2.5% + SGST 2.5%)
</label>
```

- [ ] **Step 10: Run both test files**

Run: `npx vitest run src/tests/unit/components/RestaurantInfoForm.test.tsx src/tests/unit/actions/restaurantProfileActions.test.ts`
Expected: PASS.

- [ ] **Step 11: Commit**

```bash
git add supabase/migrations/20261009000000_restaurant_profile_tax_enabled.sql src/app/actions/restaurantProfileActions.ts src/types/database.types.ts src/components/admin/RestaurantInfoForm.tsx src/tests/unit/actions/restaurantProfileActions.test.ts src/tests/unit/components/RestaurantInfoForm.test.tsx
git commit -m "feat(settings): GST breakup toggle for printed bills (tax_enabled on restaurant_profile)"
```

---

### Task 2: Print DTO server action

**Files:**
- Create: `src/types/print.ts`, `src/app/actions/printActions.ts`
- Test: `src/tests/unit/actions/printActions.test.ts`

**Interfaces:**
- Produces: `getOrderForPrint(orderId: string) => Promise<{ success: boolean; data?: PrintDTO; error?: string }>` (admin-session gated). `PrintDTO` is the exact shape Tasks 3–5 consume over IPC.

- [ ] **Step 1: Shared types** — `src/types/print.ts`:

```ts
export interface PrintItem {
  name: string;
  price: number;
  quantity: number;
}

export interface PrintRestaurant {
  name: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  gstin: string;
  taxEnabled: boolean;
}

export interface PrintDTO {
  orderNo: string;
  createdAt: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  items: PrintItem[];
  itemsSubtotal: number;
  discountAmount: number;
  deliveryFee: number;
  totalAmount: number;
  paymentMethod: string;
  restaurant: PrintRestaurant;
}
```

- [ ] **Step 2: Write failing test** — `src/tests/unit/actions/printActions.test.ts` (mock pattern mirrors `restaurantProfileActions.test.ts`):

```ts
import { describe, it, expect, beforeEach, vi } from 'vitest';

const db = vi.hoisted(() => ({ from: vi.fn() }));
const authMocks = vi.hoisted(() => ({ verifyAdminSession: vi.fn() }));
const credsMocks = vi.hoisted(() => ({ getDeploymentTenantId: vi.fn() }));

vi.mock('@/lib/supabaseAdmin', () => ({ supabaseAdmin: { from: db.from } }));
vi.mock('@/lib/auth', () => ({ verifyAdminSession: authMocks.verifyAdminSession }));
vi.mock('@/lib/razorpayCredentials', () => ({ getDeploymentTenantId: credsMocks.getDeploymentTenantId }));
vi.mock('@/lib/logger', () => ({
  logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { getOrderForPrint } from '@/app/actions/printActions';

const ORDER_ID = '00000000-0000-0000-0000-000000000001';
const TENANT = '00000000-0000-0000-0000-0000000000aa';

const orderRow = {
  id: ORDER_ID,
  friendly_id: '142',
  customer_name: 'Shubh Kumar',
  customer_phone: '9876543210',
  delivery_address: 'Ram Nagar Colony, Gaya',
  items: [{ id: 'x', name: 'Chicken Chilli Dry', price: 399, quantity: 1 }],
  itemsSubtotalIgnored: null,
  total_amount: 419,
  discount_amount: 0,
  delivery_fee: 20,
  payment_method: 'online',
  order_status: 'preparing',
  created_at: '2026-10-09T07:01:00.000Z',
};

const profileRow = {
  name: 'Good Rest Hotel', phone: '9097105984', address: 'Near Prem talkies',
  city: 'Gaya', state: 'Bihar', pincode: '823001', gstin: '10ADSPA2062R1ZH',
  tax_enabled: true,
};

function mockTables(order: Partial<typeof orderRow> | null, profile: typeof profileRow | null) {
  db.from.mockImplementation((table: string) => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({
          data: table === 'orders' ? (order ?? null) : profile,
          error: null,
        }),
      }),
    }),
  }));
}

beforeEach(() => {
  authMocks.verifyAdminSession.mockReset().mockResolvedValue({ success: true });
  credsMocks.getDeploymentTenantId.mockReset().mockResolvedValue(TENANT);
  db.from.mockReset();
});

describe('getOrderForPrint', () => {
  it('rejects unauthorized', async () => {
    authMocks.verifyAdminSession.mockResolvedValue({ success: false, error: 'Unauthorized' });
    expect(await getOrderForPrint(ORDER_ID)).toEqual({ success: false, error: 'Unauthorized' });
    expect(db.from).not.toHaveBeenCalled();
  });

  it('rejects invalid UUID', async () => {
    const res = await getOrderForPrint('not-a-uuid');
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/invalid/i);
  });

  it('rejects cancelled orders', async () => {
    mockTables({ ...orderRow, order_status: 'cancelled' }, profileRow);
    const res = await getOrderForPrint(ORDER_ID);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/cancelled/i);
  });

  it('returns full DTO with parsed items and inclusive subtotal', async () => {
    mockTables(orderRow, profileRow);
    const res = await getOrderForPrint(ORDER_ID);
    expect(res.success).toBe(true);
    expect(res.data).toMatchObject({
      orderNo: '#142',
      customerName: 'Shubh Kumar',
      itemsSubtotal: 399,
      totalAmount: 419,
      deliveryFee: 20,
      restaurant: { name: 'Good Rest Hotel', gstin: '10ADSPA2062R1ZH', taxEnabled: true },
    });
    expect(res.data?.items).toEqual([{ name: 'Chicken Chilli Dry', price: 399, quantity: 1 }]);
  });

  it('parses items when stored as JSON string', async () => {
    mockTables(
      { ...orderRow, items: JSON.stringify(orderRow.items) as never },
      { ...profileRow, tax_enabled: false }
    );
    const res = await getOrderForPrint(ORDER_ID);
    expect(res.success).toBe(true);
    expect(res.data?.items[0].name).toBe('Chicken Chilli Dry');
    expect(res.data?.restaurant.taxEnabled).toBe(false);
  });

  it('survives missing profile row with empty restaurant defaults', async () => {
    mockTables(orderRow, null);
    const res = await getOrderForPrint(ORDER_ID);
    expect(res.success).toBe(true);
    expect(res.data?.restaurant).toEqual({
      name: '', address: '', city: '', state: '', pincode: '', phone: '', gstin: '', taxEnabled: false,
    });
  });
});
```

- [ ] **Step 3: Run to verify FAIL**

Run: `npx vitest run src/tests/unit/actions/printActions.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 4: Implement** — `src/app/actions/printActions.ts`:

```ts
'use server';

import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { verifyAdminSession } from '@/lib/auth';
import { getDeploymentTenantId } from '@/lib/razorpayCredentials';
import { isValidUUID } from '@/lib/validation';
import { formatFriendlyId } from '@/lib/formatFriendlyId';
import { logger } from '@/lib/logger';
import type { PrintDTO, PrintItem } from '@/types/print';

function parseItems(raw: unknown): PrintItem[] {
  let arr: unknown = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(arr)) return [];
  return arr.map((it) => {
    const item = it as { name?: unknown; price?: unknown; quantity?: unknown };
    return {
      name: String(item.name ?? ''),
      price: Number(item.price ?? 0),
      quantity: Number(item.quantity ?? 0),
    };
  });
}

export async function getOrderForPrint(orderId: string) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  if (!isValidUUID(orderId)) {
    return { success: false, error: 'Invalid order ID' };
  }

  try {
    const { data: order, error } = await supabaseAdmin
      .from('orders')
      .select('id, friendly_id, customer_name, customer_phone, delivery_address, items, total_amount, discount_amount, delivery_fee, payment_method, order_status, created_at')
      .eq('id', orderId)
      .single();

    if (error || !order) return { success: false, error: 'Order not found' };
    if (order.order_status === 'cancelled') {
      return { success: false, error: 'Cannot print a cancelled order' };
    }

    let tenantId: string | null = null;
    try {
      tenantId = await getDeploymentTenantId();
    } catch {
      tenantId = null;
    }

    let profile: {
      name: string | null; phone: string | null; address: string | null;
      city: string | null; state: string | null; pincode: string | null;
      gstin: string | null; tax_enabled: boolean | null;
    } | null = null;

    if (tenantId) {
      const { data } = await supabaseAdmin
        .from('restaurant_profile')
        .select('name, phone, address, city, state, pincode, gstin, tax_enabled')
        .eq('restaurant_id', tenantId)
        .maybeSingle();
      profile = data;
    }

    const items = parseItems(order.items);
    const itemsSubtotal = items.reduce((sum, it) => sum + it.price * it.quantity, 0);

    const dto: PrintDTO = {
      orderNo: formatFriendlyId(order.friendly_id, order.id),
      createdAt: order.created_at,
      customerName: order.customer_name ?? '',
      customerPhone: order.customer_phone ?? '',
      customerAddress: order.delivery_address ?? '',
      items,
      itemsSubtotal: Math.round((itemsSubtotal + Number.EPSILON) * 100) / 100,
      discountAmount: Number(order.discount_amount ?? 0),
      deliveryFee: Number(order.delivery_fee ?? 0),
      totalAmount: Number(order.total_amount ?? 0),
      paymentMethod: order.payment_method ?? 'online',
      restaurant: {
        name: profile?.name ?? '',
        address: profile?.address ?? '',
        city: profile?.city ?? '',
        state: profile?.state ?? '',
        pincode: profile?.pincode ?? '',
        phone: profile?.phone ?? '',
        gstin: profile?.gstin ?? '',
        taxEnabled: profile?.tax_enabled ?? false,
      },
    };

    return { success: true, data: dto };
  } catch (err) {
    logger.error('[getOrderForPrint] failed:', err);
    const message = err instanceof Error ? err.message : 'Failed to load order for printing';
    return { success: false, error: message };
  }
}
```

(`isValidUUID` import path: confirm via `grep "isValidUUID" src/app/actions/ownerActions.ts` — same module, e.g. `@/lib/validation`.)

- [ ] **Step 5: Run to verify PASS**

Run: `npx vitest run src/tests/unit/actions/printActions.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/types/print.ts src/app/actions/printActions.ts src/tests/unit/actions/printActions.test.ts
git commit -m "feat(print): getOrderForPrint server action + shared PrintDTO"
```

---

### Task 3: Electron print engine (layouts + IPC + config)

**Files:**
- Create: `electron/printer/format.js`, `electron/printer/billMath.js`, `electron/printer/kot.js`, `electron/printer/bill.js`, `electron/printer/printReceipt.js`
- Modify: `electron/main.js` (after IPC block ~line 254), `electron/preload.js`, `package.json` (deps + `build.files`)
- Test: `src/tests/unit/printer/electronPrint.test.ts`

**Interfaces:**
- Consumes: `PrintDTO` from Task 2 (plain JSON over IPC).
- Produces (main process, CJS): `buildKOT(printer, dto)`, `buildBill(printer, dto)`, `computeBillMath(input)`, `printReceipt(kind, dto) => { ok, error? }`, `testPrint()`, `loadPrintConfig()`, `savePrintConfig(ip)`. Preload exposes `window.electronAPI.printReceipt/testPrint/getPrintConfig/setPrintConfig`.

- [ ] **Step 1: Write failing tests** — `src/tests/unit/printer/electronPrint.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore CJS module consumed from electron/ (outside src)
import billMath from '../../../../electron/printer/billMath.js';
// @ts-ignore
import kot from '../../../../electron/printer/kot.js';
// @ts-ignore
import bill from '../../../../electron/printer/bill.js';

const { computeBillMath } = billMath;
const { buildKOT } = kot;
const { buildBill } = bill;

function makePrinterStub() {
  const calls: string[] = [];
  return {
    calls,
    alignCenter: () => calls.push('alignCenter'),
    alignLeft: () => calls.push('alignLeft'),
    println: (text: string) => calls.push(`println:${text}`),
    bold: (on: boolean) => calls.push(`bold:${on}`),
    setTextDoubleHeight: () => calls.push('doubleHeight'),
    setTextNormal: () => calls.push('normal'),
    drawLine: () => calls.push('drawLine'),
    cut: () => calls.push('cut'),
  };
}

const dto = {
  orderNo: '#142',
  createdAt: '2026-10-09T12:31:00.000Z',
  customerName: 'Shubh Kumar',
  customerPhone: '9876543210',
  customerAddress: 'Ram Nagar Colony, Gaya',
  items: [
    { name: 'Chicken Chilli Dry', price: 399, quantity: 1 },
    { name: 'Butter Naan', price: 40, quantity: 2 },
  ],
  itemsSubtotal: 479,
  discountAmount: 0,
  deliveryFee: 20,
  totalAmount: 499,
  paymentMethod: 'online',
  restaurant: {
    name: 'Good Rest Hotel', address: 'Near Prem talkies', city: 'Gaya',
    state: 'Bihar', pincode: '823001', phone: '9097105984',
    gstin: '10ADSPA2062R1ZH', taxEnabled: true,
  },
};

describe('computeBillMath (inclusive GST)', () => {
  it('splits 479 taxable into base 456.19 + tax 22.81 (cgst 11.41 / sgst 11.40)', () => {
    const m = computeBillMath({ itemsSubtotal: 479, discountAmount: 0, deliveryFee: 20, totalAmount: 499, taxEnabled: true });
    expect(m.taxTotal).toBe(22.81);
    expect(m.cgst).toBe(11.41);
    expect(m.sgst).toBe(11.4);
    expect(m.base).toBe(456.19);
    expect(m.roundOff).toBe(0);
  });

  it('applies discount before tax', () => {
    const m = computeBillMath({ itemsSubtotal: 399, discountAmount: 49, deliveryFee: 20, totalAmount: 370, taxEnabled: true });
    expect(m.taxable).toBe(350);
    expect(m.taxTotal).toBe(16.67);
    expect(m.roundOff).toBe(0);
  });

  it('returns zero tax and reconciliation roundOff when disabled', () => {
    const m = computeBillMath({ itemsSubtotal: 479, discountAmount: 0, deliveryFee: 20, totalAmount: 499, taxEnabled: false });
    expect(m.taxTotal).toBe(0);
    expect(m.base).toBe(479);
    expect(m.roundOff).toBe(0);
  });
});

describe('buildKOT', () => {
  it('prints order number, delivery type, items with qty, no prices, and cuts', () => {
    const p = makePrinterStub();
    buildKOT(p, dto);
    expect(p.calls.some((c) => c.includes('KOT #142'))).toBe(true);
    expect(p.calls).toContain('println:Delivery');
    expect(p.calls.some((c) => c.includes('Chicken Chilli Dry'))).toBe(true);
    expect(p.calls.some((c) => c.includes('Butter Naan'))).toBe(true);
    expect(p.calls.some((c) => c.includes('399'))).toBe(false);
    expect(p.calls.filter((c) => c === 'drawLine').length).toBe(2);
    expect(p.calls).toContain('cut');
  });
});

describe('buildBill', () => {
  it('prints PAID, GSTIN, CGST/SGST rows, grand total in Rs., thanks', () => {
    const p = makePrinterStub();
    buildBill(p, dto);
    expect(p.calls).toContain('println:PAID');
    expect(p.calls.some((c) => c.includes('GSTIN: 10ADSPA2062R1ZH'))).toBe(true);
    expect(p.calls.some((c) => c.includes('CGST 2.5%') && c.includes('11.41'))).toBe(true);
    expect(p.calls.some((c) => c.includes('SGST 2.5%') && c.includes('11.40'))).toBe(true);
    expect(p.calls.some((c) => c.includes('GRAND TOTAL') && c.includes('Rs. 499.00'))).toBe(true);
    expect(p.calls).toContain('println:Paid Online');
    expect(p.calls.some((c) => c.includes('Thanks & Visit Again'))).toBe(true);
    expect(p.calls).toContain('cut');
  });

  it('omits GST rows and GSTIN when taxEnabled false', () => {
    const p = makePrinterStub();
    buildBill(p, { ...dto, restaurant: { ...dto.restaurant, taxEnabled: false } });
    expect(p.calls.some((c) => c.includes('CGST'))).toBe(false);
    expect(p.calls.some((c) => c.includes('GSTIN'))).toBe(false);
  });

  it('prints Cash on Delivery line for cod orders', () => {
    const p = makePrinterStub();
    buildBill(p, { ...dto, paymentMethod: 'cod' });
    expect(p.calls).toContain('println:Cash on Delivery');
  });
});
```

- [ ] **Step 2: Run to verify FAIL**

Run: `npx vitest run src/tests/unit/printer/electronPrint.test.ts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement the five CJS modules**

`electron/printer/format.js`:

```js
function formatDateTime(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function money(n) {
  return Number(n || 0).toFixed(2);
}

function row(label, value) {
  const l = label.length > 28 ? label.slice(0, 28) : label.padEnd(28);
  return `${l}${String(value).padStart(12)}`;
}

module.exports = { formatDateTime, money, row };
```

`electron/printer/billMath.js`:

```js
function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function computeBillMath({ itemsSubtotal, discountAmount, deliveryFee, totalAmount, taxEnabled }) {
  const subtotal = round2(itemsSubtotal);
  const discount = round2(discountAmount || 0);
  const delivery = round2(deliveryFee || 0);
  const grand = round2(totalAmount);
  const taxable = round2(subtotal - discount);

  if (!taxEnabled) {
    return {
      taxable,
      base: taxable,
      cgst: 0,
      sgst: 0,
      taxTotal: 0,
      roundOff: round2(grand - (taxable + delivery)),
    };
  }

  const taxTotal = round2((taxable * 5) / 105);
  const cgst = round2(taxTotal / 2);
  const sgst = round2(taxTotal - cgst);
  const base = round2(taxable - taxTotal);
  const roundOff = round2(grand - (base + taxTotal + delivery));
  return { taxable, base, cgst, sgst, taxTotal, roundOff };
}

module.exports = { computeBillMath, round2 };
```

`electron/printer/kot.js`:

```js
const { formatDateTime } = require('./format');

function buildKOT(printer, dto) {
  printer.alignCenter();
  printer.println(`${formatDateTime(dto.createdAt)}  KOT ${dto.orderNo}`);
  printer.println('Delivery');
  printer.drawLine();
  printer.alignLeft();
  for (const item of dto.items) {
    const name = String(item.name || '').slice(0, 43);
    const qty = String(item.quantity || 0).padStart(4);
    printer.println(`${name.padEnd(44)}${qty}`);
  }
  printer.drawLine();
  printer.cut();
}

module.exports = { buildKOT };
```

`electron/printer/bill.js`:

```js
const { formatDateTime, money, row } = require('./format');
const { computeBillMath } = require('./billMath');

function itemRow(item) {
  const name = String(item.name || '').slice(0, 24);
  const qty = String(item.quantity || 0).padStart(4);
  const price = money(item.price).padStart(9);
  const amount = money(Number(item.price || 0) * Number(item.quantity || 0)).padStart(11);
  return `${name.padEnd(24)}${qty}${price}${amount}`.slice(0, 48);
}

function buildBill(printer, dto) {
  const r = dto.restaurant || {};
  const items = Array.isArray(dto.items) ? dto.items : [];
  const math = computeBillMath({
    itemsSubtotal: dto.itemsSubtotal,
    discountAmount: dto.discountAmount,
    deliveryFee: dto.deliveryFee,
    totalAmount: dto.totalAmount,
    taxEnabled: !!r.taxEnabled,
  });
  const totalQty = items.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
  const discount = Number(dto.discountAmount || 0);

  printer.alignCenter();
  printer.bold(true);
  printer.println('PAID');
  printer.bold(false);
  printer.setTextDoubleHeight();
  printer.println(r.name || 'Restaurant');
  printer.setTextNormal();
  if (r.address) printer.println(r.address);
  const cityLine = [r.city, r.pincode].filter(Boolean).join(' - ');
  if (cityLine) printer.println(cityLine);
  if (r.taxEnabled && r.gstin) printer.println(`GSTIN: ${r.gstin}`);
  if (r.phone) printer.println(`Ph: ${r.phone}`);
  printer.drawLine();

  printer.println(`Online Order ${dto.orderNo}`);
  if (dto.customerName) printer.println(`Name: ${dto.customerName}`);
  if (dto.customerAddress) printer.println(`Addr: ${dto.customerAddress}`);
  printer.drawLine();

  printer.println(`Date: ${formatDateTime(dto.createdAt)}`);
  printer.println(`Bill No: ${dto.orderNo}`);
  printer.drawLine();

  printer.alignLeft();
  printer.println(`${'Item'.padEnd(24)}${'Qty'.padStart(4)}${'Price'.padStart(9)}${'Amount'.padStart(11)}`);
  for (const item of items) {
    printer.println(itemRow(item));
  }
  printer.drawLine();

  printer.println(row(`Total Qty: ${totalQty}`, ''));
  printer.println(row('Sub Total', money(dto.itemsSubtotal)));
  if (discount > 0) {
    printer.println(row('Discount', `-${money(discount)}`));
  }
  if (math.taxTotal > 0) {
    printer.println(row('CGST 2.5%', money(math.cgst)));
    printer.println(row('SGST 2.5%', money(math.sgst)));
  }
  if (Number(dto.deliveryFee) > 0) {
    printer.println(row('Delivery Fee', money(dto.deliveryFee)));
  }
  if (math.roundOff !== 0) {
    printer.println(row('Round off', `${math.roundOff > 0 ? '+' : ''}${money(math.roundOff)}`));
  }
  printer.bold(true);
  printer.setTextDoubleHeight();
  printer.println(row('GRAND TOTAL', `Rs. ${money(dto.totalAmount)}`));
  printer.setTextNormal();
  printer.bold(false);
  printer.println(dto.paymentMethod === 'cod' ? 'Cash on Delivery' : 'Paid Online');
  printer.drawLine();
  printer.println('Thanks & Visit Again !!!');
  printer.cut();
}

module.exports = { buildBill };
```

`electron/printer/printReceipt.js`:

```js
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { ThermalPrinter, PrinterTypes } = require('node-thermal-printer');
const { buildKOT } = require('./kot');
const { buildBill } = require('./bill');

function configPath() {
  return path.join(app.getPath('userData'), 'print-config.json');
}

function loadPrintConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    if (parsed && typeof parsed.ip === 'string' && parsed.ip.trim()) {
      return { ip: parsed.ip.trim() };
    }
  } catch {
    /* no config yet */
  }
  return null;
}

function savePrintConfig(ip) {
  const clean = String(ip || '').trim();
  if (!/^[0-9]{1,3}(\.[0-9]{1,3}){3}$/.test(clean)) {
    throw new Error('Enter a valid printer IP, e.g. 192.168.1.50');
  }
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify({ ip: clean }, null, 2));
  return { ip: clean };
}

function makePrinter(cfg) {
  return new ThermalPrinter({
    type: PrinterTypes.EPSON,
    interface: `tcp://${cfg.ip}:9100`,
    width: 48,
    options: { timeout: 3000 },
  });
}

function friendlyError(err, ip) {
  const message = err instanceof Error ? err.message : String(err);
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|timeout|EHOSTUNREACH/i.test(message)) {
    return `Printer offline at ${ip}:9100 — check power, LAN cable/WiFi, and IP`;
  }
  return `Print failed: ${message}`;
}

async function printReceipt(kind, dto) {
  const cfg = loadPrintConfig();
  if (!cfg) return { ok: false, error: 'Printer not configured — set printer IP in Settings' };
  try {
    const printer = makePrinter(cfg);
    if (kind === 'kot') buildKOT(printer, dto);
    else buildBill(printer, dto);
    await printer.execute();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: friendlyError(err, cfg.ip) };
  }
}

async function testPrint() {
  const cfg = loadPrintConfig();
  if (!cfg) return { ok: false, error: 'Printer not configured — set printer IP in Settings' };
  try {
    const printer = makePrinter(cfg);
    printer.alignCenter();
    printer.setTextDoubleHeight();
    printer.println('PRINTER TEST');
    printer.setTextNormal();
    printer.println(`IP: ${cfg.ip}`);
    printer.cut();
    await printer.execute();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: friendlyError(err, cfg.ip) };
  }
}

module.exports = { printReceipt, testPrint, loadPrintConfig, savePrintConfig };
```

- [ ] **Step 4: Run tests to verify PASS**

Run: `npx vitest run src/tests/unit/printer/electronPrint.test.ts`
Expected: PASS.

- [ ] **Step 5: Wire IPC in `electron/main.js`** — after the existing handlers (after line ~254 `ipcMain.on('accept-order', ...)`):

```js
const printerService = require('./printer/printReceipt');

ipcMain.handle('print-receipt', async (_event, kind, dto) => {
  if (kind !== 'kot' && kind !== 'bill') return { ok: false, error: 'Unknown print kind' };
  return printerService.printReceipt(kind, dto);
});

ipcMain.handle('test-print', () => printerService.testPrint());

ipcMain.handle('get-print-config', () => printerService.loadPrintConfig());

ipcMain.handle('set-print-config', (_event, ip) => {
  try {
    return { success: true, data: printerService.savePrintConfig(ip) };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
});
```

- [ ] **Step 6: Extend `electron/preload.js`** — inside `contextBridge.exposeInMainWorld('electronAPI', {` add:

```js
printReceipt: (kind, dto) => ipcRenderer.invoke('print-receipt', kind, dto),
testPrint: () => ipcRenderer.invoke('test-print'),
getPrintConfig: () => ipcRenderer.invoke('get-print-config'),
setPrintConfig: (ip) => ipcRenderer.invoke('set-print-config', ip),
```

- [ ] **Step 7: package.json** — in `dependencies` add `"node-thermal-printer": "^5.0.13"` (or current v5). In `build.files` add `"electron/printer/**/*"` after `"electron/main.js"`. Run `npm install`.

- [ ] **Step 8: Commit**

```bash
git add electron/printer electron/main.js electron/preload.js package.json package-lock.json src/tests/unit/printer/electronPrint.test.ts
git commit -m "feat(print): Electron ESC/POS engine — KOT + bill builders, TCP print IPC, print-config store"
```

---

### Task 4: Client print bridge + KOT auto-print on accept

**Files:**
- Create: `src/lib/printing/client.ts`
- Modify: `src/components/owner/OwnerDashboardClient.tsx` (`handleAccept` :142–156), `src/app/admin/layout.tsx` (:296–309 and :313–322)
- Test: `src/tests/unit/printing/client.test.ts`, extend `src/tests/unit/components/OwnerDashboardClient.test.tsx`

**Interfaces:**
- Consumes: `getOrderForPrint` (Task 2), `window.electronAPI.printReceipt` (Task 3).
- Produces: `printReceipt(kind: 'kot' | 'bill', orderId: string) => Promise<{ ok: boolean; error?: string }>`; `canPrint(): boolean`; `PRINT_SKIPPED = 'PRINT_SKIPPED_NO_ELECTRON'`.

- [ ] **Step 1: Write failing bridge test** — `src/tests/unit/printing/client.test.ts`:

```ts
import { describe, it, expect, beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getOrderForPrint: vi.fn() }));
vi.mock('@/app/actions/printActions', () => mocks);

import { printReceipt, canPrint, PRINT_SKIPPED } from '@/lib/printing/client';

const dto = { orderNo: '#1', items: [] };

beforeEach(() => {
  mocks.getOrderForPrint.mockReset();
  // @ts-expect-error test cleanup of injected global
  delete window.electronAPI;
});

describe('printReceipt bridge', () => {
  it('returns PRINT_SKIPPED and never fetches the DTO in a plain browser', async () => {
    const res = await printReceipt('kot', 'order-1');
    expect(res).toEqual({ ok: false, error: PRINT_SKIPPED });
    expect(mocks.getOrderForPrint).not.toHaveBeenCalled();
    expect(canPrint()).toBe(false);
  });

  it('forwards kind + DTO to electronAPI.printReceipt', async () => {
    const api = { printReceipt: vi.fn().mockResolvedValue({ ok: true }) };
    // @ts-expect-error test injection
    window.electronAPI = api;
    mocks.getOrderForPrint.mockResolvedValue({ success: true, data: dto });

    const res = await printReceipt('bill', 'order-1');
    expect(res).toEqual({ ok: true });
    expect(api.printReceipt).toHaveBeenCalledWith('bill', dto);
    expect(canPrint()).toBe(true);
  });

  it('surfaces DTO fetch failures', async () => {
    const api = { printReceipt: vi.fn() };
    // @ts-expect-error test injection
    window.electronAPI = api;
    mocks.getOrderForPrint.mockResolvedValue({ success: false, error: 'Order not found' });

    const res = await printReceipt('kot', 'order-1');
    expect(res).toEqual({ ok: false, error: 'Order not found' });
    expect(api.printReceipt).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify FAIL**

Run: `npx vitest run src/tests/unit/printing/client.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the bridge** — `src/lib/printing/client.ts`:

```ts
import { getOrderForPrint } from '@/app/actions/printActions';

export type PrintKind = 'kot' | 'bill';

export interface PrintResult {
  ok: boolean;
  error?: string;
}

export const PRINT_SKIPPED = 'PRINT_SKIPPED_NO_ELECTRON';

interface ElectronPrintApi {
  printReceipt: (kind: PrintKind, dto: unknown) => Promise<PrintResult>;
}

function getPrintApi(): ElectronPrintApi | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { electronAPI?: ElectronPrintApi }).electronAPI ?? null;
}

export function canPrint(): boolean {
  return getPrintApi() !== null;
}

export async function printReceipt(kind: PrintKind, orderId: string): Promise<PrintResult> {
  const api = getPrintApi();
  if (!api) return { ok: false, error: PRINT_SKIPPED };

  const dtoResult = await getOrderForPrint(orderId);
  if (!dtoResult.success) {
    return { ok: false, error: dtoResult.error ?? 'Could not load order for printing' };
  }
  return api.printReceipt(kind, dtoResult.data);
}
```

- [ ] **Step 4: Run to verify PASS**

Run: `npx vitest run src/tests/unit/printing/client.test.ts`
Expected: PASS.

- [ ] **Step 5: Hook KOT into `OwnerDashboardClient.handleAccept`** — in the success branch (after line 147 `if (result.success) {`):

```ts
printReceipt('kot', orderId).then((res) => {
  if (!res.ok && res.error !== PRINT_SKIPPED) {
    push('KOT print failed: ' + res.error, 'error');
  }
});
```

Add imports: `import { printReceipt, PRINT_SKIPPED } from '@/lib/printing/client';`

- [ ] **Step 6: Hook KOT into both bell-accept paths in `src/app/admin/layout.tsx`** — inside `if (result.success) {` at the `onAcceptOrderFromBell` listener (~line 300) and in `handleAcceptFromBell` (~line 316), add the same block as Step 5 (import `printReceipt, PRINT_SKIPPED` from `@/lib/printing/client` at top).

- [ ] **Step 7: Extend `OwnerDashboardClient.test.tsx`** — add to the existing hoisted mocks + `vi.mock`:

```ts
// inside vi.hoisted mocks object:
printReceipt: vi.fn().mockResolvedValue({ ok: true }),
canPrint: () => false,

// new vi.mock call near the others:
vi.mock('@/lib/printing/client', () => ({
  printReceipt: mocks.printReceipt,
  canPrint: () => false,
  PRINT_SKIPPED: 'PRINT_SKIPPED_NO_ELECTRON',
}));
```

New test (append inside the existing describe; component already rendered with a confirmed order via `mockGetOrdersForOwner` — reuse the file's render helper / pattern):

```ts
it('auto-prints KOT after a successful accept', async () => {
  // render dashboard with mockConfirmedOrder, click the Accept button,
  // then assert:
  await waitFor(() =>
    expect(mocks.printReceipt).toHaveBeenCalledWith('kot', '00000000-0000-0000-0000-000000000001')
  );
});
```

(Use the file's existing render + `fireEvent.click(screen.getByText(/accept/i))` + `waitFor` — import `fireEvent, waitFor` if missing.)

- [ ] **Step 8: Run component + dashboard tests**

Run: `npx vitest run src/tests/unit/components/OwnerDashboardClient.test.tsx src/tests/unit/printing/client.test.ts`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add src/lib/printing/client.ts src/components/owner/OwnerDashboardClient.tsx src/app/admin/layout.tsx src/tests/unit/printing/client.test.ts src/tests/unit/components/OwnerDashboardClient.test.tsx
git commit -m "feat(print): client print bridge + auto-print KOT on order accept (dashboard + bell)"
```

---

### Task 5: Print Bill button on ready / out-for-delivery cards

**Files:**
- Modify: `src/components/owner/OrderCard.tsx` (props :14–30, actions row :342–390), `src/components/owner/OwnerDashboardClient.tsx` (OrderCard sites :385, :408, :451)
- Test: extend `src/tests/unit/components/OrderCard.test.tsx`, `OwnerDashboardClient.test.tsx`

**Interfaces:**
- Consumes: `printReceipt('bill', orderId)` + `canPrint()` (Task 4).
- Produces: `OrderCard` prop `onPrintBill?: (id: string) => void` — rendered only for `ready` and `out_for_delivery` cards, only when prop is passed.

- [ ] **Step 1: Extend OrderCard tests** — in `src/tests/unit/components/OrderCard.test.tsx` (base order fixture already has `friendly_id: '#GR-1001'`):

```ts
it('shows Print Bill on ready orders when onPrintBill is provided', () => {
  render(
    <OrderCard
      order={{ ...baseOrder, order_status: 'ready' }}
      updating={false}
      onAccept={vi.fn()}
      onFoodReady={vi.fn()}
      onDispatch={vi.fn()}
      onPrintBill={vi.fn()}
    />
  );
  expect(screen.getByText('Bill')).toBeInTheDocument();
});

it('hides Print Bill without the prop', () => {
  render(
    <OrderCard
      order={{ ...baseOrder, order_status: 'ready' }}
      updating={false}
      onAccept={vi.fn()}
      onFoodReady={vi.fn()}
      onDispatch={vi.fn()}
    />
  );
  expect(screen.queryByText('Bill')).not.toBeInTheDocument();
});

it('shows Print Bill on out_for_delivery orders too', () => {
  render(
    <OrderCard
      order={{ ...baseOrder, order_status: 'out_for_delivery' }}
      updating={false}
      onAccept={vi.fn()}
      onFoodReady={vi.fn()}
      onDispatch={vi.fn()}
      onPrintBill={vi.fn()}
    />
  );
  expect(screen.getByText('Bill')).toBeInTheDocument();
});
```

(Adapt `baseOrder`/render helpers to whatever the file already defines — keep the same fixture the existing tests use.)

- [ ] **Step 2: Run to verify FAIL**

Run: `npx vitest run src/tests/unit/components/OrderCard.test.tsx`
Expected: FAIL — no "Bill" text.

- [ ] **Step 3: Implement in `OrderCard.tsx`**
  - Import `Printer` from `lucide-react` (add to the existing import line 5).
  - Add to `OrderCardProps`: `onPrintBill?: (id: string) => void;` and destructure it.
  - In the `ready` branch (:360–375) wrap the Dispatch button and prepend (inside a fragment):

```tsx
{order.order_status === 'ready' && (
  <>
    {onPrintBill && (
      <button
        type="button"
        onClick={() => onPrintBill(order.id)}
        disabled={updating}
        className="flex items-center justify-center gap-2 px-4 py-2.5 bg-white text-gray-700 rounded-xl border border-gray-200 hover:bg-gray-50 text-[10px] font-black uppercase tracking-widest transition-colors disabled:opacity-50"
      >
        <Printer size={14} /> Bill
      </button>
    )}
    <button onClick={() => onDispatch(order.id)} ...existing dispatch button unchanged...>
  </>
)}
```

  - Same optional button inside the `out_for_delivery` branch (:376–389), before the Delivered button.

- [ ] **Step 4: Wire in `OwnerDashboardClient.tsx`**
  - State + effect (after existing useState block):

```ts
const [printReady, setPrintReady] = useState(false);
useEffect(() => { setPrintReady(canPrint()); }, []);
```

  - Handler:

```ts
const handlePrintBill = async (orderId: string) => {
  const res = await printReceipt('bill', orderId);
  if (!res.ok) {
    push(res.error === PRINT_SKIPPED ? 'Printing requires the desktop app' : 'Print failed: ' + res.error, 'error');
  }
};
```

  - Add `onPrintBill={printReady ? handlePrintBill : undefined}` to all three `<OrderCard ...>` call sites (:385, :408, :451).
  - Import `canPrint` alongside the existing print imports.

- [ ] **Step 5: Run tests**

Run: `npx vitest run src/tests/unit/components/OrderCard.test.tsx src/tests/unit/components/OwnerDashboardClient.test.tsx`
Expected: PASS. (Existing dashboard tests render without `electronAPI` → `printReady` false → no button → snapshots unchanged.)

- [ ] **Step 6: Commit**

```bash
git add src/components/owner/OrderCard.tsx src/components/owner/OwnerDashboardClient.tsx src/tests/unit/components/OrderCard.test.tsx src/tests/unit/components/OwnerDashboardClient.test.tsx
git commit -m "feat(print): Print Bill button on ready + out-for-delivery order cards"
```

---

### Task 6: Printer settings panel (Electron-only)

**Files:**
- Create: `src/components/admin/PrinterSettingsPanel.tsx`
- Modify: `src/app/admin/settings/page.tsx` (after `<RestaurantInfoForm />` :80)
- Test: `src/tests/unit/components/PrinterSettingsPanel.test.tsx`

**Interfaces:**
- Consumes: `window.electronAPI.getPrintConfig/setPrintConfig/testPrint` (Task 3).
- Produces: null-render in browser; in Electron, an IP field + Save + Test Print.

- [ ] **Step 1: Write failing test** — `src/tests/unit/components/PrinterSettingsPanel.test.tsx`:

```tsx
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/components/ui/ToastProvider', () => ({
  useToast: () => ({ push: vi.fn() }),
}));

import PrinterSettingsPanel from '@/components/admin/PrinterSettingsPanel';

beforeEach(() => {
  // @ts-expect-error cleanup injected global
  delete window.electronAPI;
});

describe('PrinterSettingsPanel', () => {
  it('renders nothing outside Electron', () => {
    const { container } = render(<PrinterSettingsPanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it('loads saved IP, saves a new one, and runs test print', async () => {
    const api = {
      getPrintConfig: vi.fn().mockResolvedValue({ ip: '192.168.1.50' }),
      setPrintConfig: vi.fn().mockResolvedValue({ success: true, data: { ip: '192.168.1.60' } }),
      testPrint: vi.fn().mockResolvedValue({ ok: true }),
    };
    // @ts-expect-error test injection
    window.electronAPI = api;

    render(<PrinterSettingsPanel />);
    await waitFor(() =>
      expect(screen.getByLabelText(/printer ip/i)).toHaveValue('192.168.1.50')
    );

    fireEvent.change(screen.getByLabelText(/printer ip/i), { target: { value: '192.168.1.60' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(api.setPrintConfig).toHaveBeenCalledWith('192.168.1.60'));

    fireEvent.click(screen.getByRole('button', { name: /test print/i }));
    await waitFor(() => expect(api.testPrint).toHaveBeenCalled());
  });
});
```

- [ ] **Step 2: Run to verify FAIL**

Run: `npx vitest run src/tests/unit/components/PrinterSettingsPanel.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement** — `src/components/admin/PrinterSettingsPanel.tsx`:

```tsx
'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@/components/ui/ToastProvider';

interface PrintApi {
  getPrintConfig: () => Promise<{ ip: string } | null>;
  setPrintConfig: (ip: string) => Promise<{ success: boolean; data?: { ip: string }; error?: string }>;
  testPrint: () => Promise<{ ok: boolean; error?: string }>;
}

export default function PrinterSettingsPanel() {
  const { push } = useToast();
  const [ip, setIp] = useState('');
  const [visible, setVisible] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const api = (window as unknown as { electronAPI?: PrintApi }).electronAPI;
    if (!api) return;
    setVisible(true);
    api.getPrintConfig().then((cfg) => {
      if (cfg?.ip) setIp(cfg.ip);
    });
  }, []);

  if (!visible) return null;

  const api = () => (window as unknown as { electronAPI: PrintApi }).electronAPI;

  const save = async () => {
    setSaving(true);
    try {
      const res = await api().setPrintConfig(ip);
      if (res.success) push('Printer IP saved.', 'success');
      else push(res.error ?? 'Failed to save printer IP', 'error');
    } finally {
      setSaving(false);
    }
  };

  const testPrint = async () => {
    const res = await api().testPrint();
    if (res.ok) push('Test slip sent to printer.', 'success');
    else push(res.error ?? 'Test print failed', 'error');
  };

  return (
    <div className="mt-8 rounded-2xl border border-gray-100 bg-white p-6">
      <h2 className="text-sm font-black uppercase tracking-widest text-gray-500">Thermal Printer</h2>
      <p className="mt-1 text-xs text-gray-500">
        Epson network printer on the same WiFi router. The printer prints its own IP on startup.
      </p>
      <label className="mt-4 block text-sm font-bold text-gray-700" htmlFor="printer-ip">
        Printer IP
      </label>
      <input
        id="printer-ip"
        type="text"
        value={ip}
        onChange={(e) => setIp(e.target.value)}
        placeholder="192.168.1.50"
        className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm"
      />
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={saving || !ip.trim()}
          className="rounded-xl bg-blue-500 px-5 py-2 text-[10px] font-black uppercase tracking-widest text-white hover:bg-blue-600 disabled:opacity-50"
        >
          Save
        </button>
        <button
          type="button"
          onClick={testPrint}
          disabled={!ip.trim()}
          className="rounded-xl border border-gray-200 px-5 py-2 text-[10px] font-black uppercase tracking-widest text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          Test Print
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Render on settings page** — `src/app/admin/settings/page.tsx`: import `PrinterSettingsPanel` and add `<PrinterSettingsPanel />` right after `{activeTab === 'info' && <RestaurantInfoForm />}` (same info tab block :80).

- [ ] **Step 5: Run tests**

Run: `npx vitest run src/tests/unit/components/PrinterSettingsPanel.test.tsx`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/admin/PrinterSettingsPanel.tsx src/app/admin/settings/page.tsx src/tests/unit/components/PrinterSettingsPanel.test.tsx
git commit -m "feat(print): Electron printer-IP settings panel with test print"
```

---

### Task 7: Full verification (Tier 3)

- [ ] **Step 1: Lint + typecheck**

Run: `npm run lint`
Expected: PASS, zero errors.

- [ ] **Step 2: Full unit suite**

Run: `npm run test`
Expected: PASS — all pre-existing + new suites green.

- [ ] **Step 3: Production build**

Run: `npm run build`
Expected: PASS.

- [ ] **Step 4: E2E smoke (no print regressions — `.glass-card` untouched)**

Run: `npm run test:e2e:smoke`
Expected: PASS — 6 critical specs.

- [ ] **Step 5: Electron packaging sanity** (native-deps risk gate for node-thermal-printer)

Run: `npm run electron:build`
Expected: build completes; open `release/` installer smoke — Settings shows Thermal Printer panel; Test Print against a real/absent printer returns a clear error (not a crash).

- [ ] **Step 6: Real-printer check (manual, restaurant LAN)** — set printer IP in Settings → Test Print → Accept an order from a second browser session → KOT slips out → Print Bill → bill slips out with GST rows when toggle on, none when off.

---

## Self-Review Notes

- **Spec coverage:** tax toggle (T1), print DTO (T2), ESC/POS engine + IPC + config (T3), KOT on accept in dashboard + bell (T4), Print Bill button ready + OFD (T5), printer settings UI (T6), tiers + smoke + packaging (T7). Order numbers reuse `friendly_id` — no task needed. ₹→"Rs." enforced in `bill.js` + tests assert `Rs.`.
- **Type consistency:** `PrintDTO` defined once in Task 2; electron builders consume the JSON shape; bridge forwards `dtoResult.data` unchanged. `printReceipt(kind, orderId)` name is consistent across client helper, preload (`printReceipt(kind, dto)` on the wire — different arity, same name; bridge is the single call site).
- **Known deliberate simplifications:** KOT always prints "Delivery" (no takeaway flag in the product); Discount row uses `dto.discountAmount`; 58 mm paper deferred; bill math is inclusive-only.
