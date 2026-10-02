# Five-Minute Onboarding Pipeline — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Internal `/setup` form provisions a restaurant (DB rows + license + menu + onboarding JSON) and one `npm run clone -- <slug>` command produces a renamed, verified, ready-to-deploy clone — no manual env editing.

**Architecture:** Form (Next.js server action, local-only + token-gated) writes `onboarding/<slug>.json` and provisions the clone DB with a client built from form input; a standalone Node script copies the template tree, rewrites brand files + `.env`, installs and verifies. Includes the P0 settings-mismatch fix: one canonical delivery toggle (`app_settings.delivery_enabled`).

**Tech Stack:** Next.js 16 (App Router, server actions), Supabase (service-role), Vitest, plain Node ESM scripts.

**Spec:** `docs/superpowers/specs/2026-10-02-five-minute-onboarding.md` (decisions D1–D6, D10). Executor reads both documents.

## Global Constraints

- Server actions always return `{ success, data?, error? }`; try/catch every async op.
- No restaurant-specific values in code/migrations/tests — everything flows through env or `onboarding/*.json` (TEMPLATE-DRIFT gate).
- Migrations stay restaurant-neutral; no destructive schema changes (columns are retired in code only).
- TypeScript strict — no `any`.
- Every task ends green: `npm run build && npm run test && npm run lint`.
- Commit style: `type(scope): summary` (e.g. `feat(onboarding): ...`). Never commit `.env*` or `onboarding/*.json`.
- `.env` files are gitignored; only `.env.example` may be edited in commits.

---

## Task → Verification Criteria Map

VCs are defined in spec §9 (`docs/superpowers/specs/2026-10-02-five-minute-onboarding.md`).
Full gates VC-21…VC-24 (`build && test && lint` + TEMPLATE-DRIFT) run at the end of every
task; the rows below are the task-specific criteria each task proves before moving on.

| Task | VCs verified |
|------|--------------|
| 1 | VC-5, VC-6 (ADR + `clone-config.sql` doc lines are part of VC-5) |
| 2 | VC-1 (gate core: `setupGate.ts`), VC-3, VC-4 |
| 3 | VC-2, VC-7, VC-8, VC-9 |
| 4 | VC-1 (page-level refusal), VC-3 (live form validation), VC-8 (success-card payload) |
| 5 | VC-10, VC-11 |
| 6 | VC-12, runbook doc groundwork for VC-25 |

---

### Task 1: Unify the delivery toggle (spec D1 — fixes P0 settings bug)

**Files:**
- Create: `supabase/migrations/20261002000000_unify_delivery_toggle.sql`
- Modify: `src/app/actions/ownerActions.ts:68-86` (`toggleOnlineStatus`)
- Modify: `src/app/actions/orderActions.ts:195-215` (online_status gate)
- Modify: `src/app/admin/orders/page.tsx:44-51`
- Modify: `scripts/reset_online.js:13-14`
- Modify: `docs/SETTINGS-ARCHITECTURE.md`, `docs/clone-config.sql:29-31`
- Test: `src/tests/unit/actions/ownerActions.test.ts:325-352`,
  `src/tests/unit/actions/failure-path-sweep.test.ts:172`,
  `src/tests/e2e/failure-path-sweep.spec.ts:160-178`,
  `src/tests/integration/cod/offline-restaurant.test.ts`

**Interfaces:**
- Produces: `toggleOnlineStatus(online: boolean)` keeps its name/signature but now reads/writes `app_settings.delivery_enabled` (row `id='global'`) and returns `{ success, data }` where `data` is the updated `app_settings` row.
- Consumes: nothing from later tasks.

- [ ] **Step 1: Write the failing test — owner toggle now writes the canonical row**

In `src/tests/unit/actions/ownerActions.test.ts`, replace the `describe('toggleOnlineStatus')` block (lines ~325-352) with:

```ts
describe('toggleOnlineStatus', () => {
  it('writes delivery_enabled on app_settings (canonical toggle, spec D1)', async () => {
    mocks.mockSingle.mockResolvedValueOnce({ data: { delivery_enabled: true }, error: null });
    const result = await toggleOnlineStatus(true);
    expect(result.success).toBe(true);
    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ delivery_enabled: true })
    );
    expect(mocks.mockEq).toHaveBeenCalledWith('id', 'global');
  });

  it('turns delivery off', async () => {
    mocks.mockSingle.mockResolvedValueOnce({ data: { delivery_enabled: false }, error: null });
    const result = await toggleOnlineStatus(false);
    expect(result.success).toBe(true);
    expect(mocks.mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ delivery_enabled: false })
    );
  });

  it('rejects unauthenticated', async () => { /* keep existing auth-rejection case */ });
});
```

(Keep the existing auth-failure case from the current block; adapt mock helper names to whatever the file already uses — it builds `mockFrom/mockUpdate/mockEq/mockSingle` chain mocks.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/tests/unit/actions/ownerActions.test.ts`
Expected: FAIL — update is called with `online_status` on `restaurant_settings`.

- [ ] **Step 3: Rewrite `toggleOnlineStatus`**

`src/app/actions/ownerActions.ts:68-86` becomes:

```ts
export async function toggleOnlineStatus(online: boolean) {
  const auth = await verifyAdminSession();
  if (!auth.success) return { success: false, error: auth.error };

  // Spec D1: app_settings.delivery_enabled is the single canonical on/off switch.
  // restaurant_settings.online_status is retired from app code (column kept).
  const { data, error } = await supabaseAdmin
    .from('app_settings')
    .update({ delivery_enabled: online, updated_at: new Date().toISOString() })
    .eq('id', 'global')
    .select()
    .single();

  if (error) return { success: false, error: error.message };

  revalidatePath('/');
  revalidatePath('/checkout');
  revalidatePath('/admin/orders');
  revalidatePath('/admin/reports');
  return { success: true, data };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/tests/unit/actions/ownerActions.test.ts`
Expected: PASS

- [ ] **Step 5: Remove the second gate from `createOrder`**

`src/app/actions/orderActions.ts:195-205` — drop `online_status` from the select and delete the gate:

```ts
    // Check restaurant settings before creating order (operating hours, min order amount).
    // Spec D1: the on/off gate is delivery_enabled below (single source of truth).
    const { data: settings } = await supabaseAdmin
      .from('restaurant_settings')
      .select('min_order_amount, open_time, close_time')
      .eq('id', 1)
      .single();

    if (settings) {
      if (!isWithinOperatingHours(settings.open_time, settings.close_time)) {
        return { success: false, error: 'Restaurant is currently closed. Please check operating hours.' };
      }
      // ...min-order block unchanged...
    }
```

Leave the `app_settings` `delivery_enabled` block (lines 217-227) untouched — it is now the only switch.

- [ ] **Step 6: Point the orders page initial state at the canonical row**

`src/app/admin/orders/page.tsx:44-51` becomes:

```ts
  // Spec D1: canonical delivery toggle lives in app_settings.
  const { data: appSettings } = await supabaseAdmin
    .from('app_settings')
    .select('delivery_enabled')
    .eq('id', 'global')
    .single();

  const onlineStatus = appSettings?.delivery_enabled ?? true;
```

(`onlineStatus` prop consumed by `OwnerDashboardClient` stays as-is.)

- [ ] **Step 7: Add the one-time sync migration**

Create `supabase/migrations/20261002000000_unify_delivery_toggle.sql`:

```sql
-- Spec 2026-10-02-five-minute-onboarding D1: app_settings.delivery_enabled is the
-- single canonical on/off switch. One-time sync so any restaurant that had
-- turned OFF via restaurant_settings.online_status stays off across the deploy.
UPDATE public.app_settings a
SET delivery_enabled = false, updated_at = now()
FROM public.restaurant_settings r
WHERE r.id = 1
  AND r.online_status = false
  AND a.id = 'global';
```

- [ ] **Step 8: Update the ops script and docs**

- `scripts/reset_online.js:13-14`: change to
  `console.log('Resetting delivery_enabled to true...');` +
  `await client.query("UPDATE public.app_settings SET delivery_enabled = true WHERE id = 'global'");`
- `docs/clone-config.sql:29-31`: add comment `-- online_status is retired from app code (spec D1); the canonical switch is app_settings.delivery_enabled above.` (keep the row update — harmless defaults).
- `docs/SETTINGS-ARCHITECTURE.md`: add a line to Tier 4: "`app_settings` (row `id='global'`) holds `delivery_enabled` + `max_delivery_radius` — the single canonical delivery switch (spec 2026-10-02 D1). `restaurant_settings.online_status` is retired from application code; column retained for history."

- [ ] **Step 9: Fix the remaining tests that toggle `online_status`**

- `src/tests/integration/cod/offline-restaurant.test.ts`: replace both blocks that
  `.from('restaurant_settings').update({ online_status: ... })` with
  `.from('app_settings').update({ delivery_enabled: false|true }).eq('id', 'global')`,
  read back `delivery_enabled`, and change the rejection assertion at line 95 to
  `expect(result.error).toContain('disabled');` (the message is now
  "Delivery is currently disabled. ..."). `afterAll` restore:
  `await supabase.from('app_settings').update({ delivery_enabled: true }).eq('id', 'global');`
- `src/tests/e2e/failure-path-sweep.spec.ts:160-178`: same replacement — read/save/restore
  `app_settings.delivery_enabled` (`id=global`) instead of `restaurant_settings.online_status`.
- `src/tests/unit/actions/failure-path-sweep.test.ts:172`: change the mock settings to
  `currentSettings = { min_order_amount: 0, open_time: null, close_time: null }` and ensure the
  `app_settings` mock returns `{ delivery_enabled: true, max_delivery_radius: 7 }` (the off-case
  test in that file must mock `delivery_enabled: false` on the `app_settings` branch instead).
- `src/tests/unit/actions/task6-serviceability.test.ts` and
  `src/tests/unit/actions/orderActions.test.ts` / `open-bugs-t006-t019.test.ts`: their
  `online_status: true` mock payloads become harmless once the select no longer requests the
  column — run them and update only if a `.select('...')` string assertion or an
  offline-rejection case fails (pattern: mock `app_settings.delivery_enabled:false` to
  trigger the off path).

- [ ] **Step 10: Run the full verification gate**

Run: `npm run build && npm run test && npm run lint`
Expected: all green (integration/E2E live suites excluded from `npm run test` by design;
run `npm run test:cod:integration` too if DB creds are available — `offline-restaurant.test.ts`
must pass).

- [ ] **Step 11: Commit**

```bash
git add supabase/migrations/20261002000000_unify_delivery_toggle.sql src/app/actions/ownerActions.ts src/app/actions/orderActions.ts src/app/admin/orders/page.tsx scripts/reset_online.js docs/SETTINGS-ARCHITECTURE.md docs/clone-config.sql src/tests
git commit -m "fix(settings): single canonical delivery toggle — app_settings.delivery_enabled"
```

---

### Task 2: Onboarding types, validation, setup gate, sample menu

**Files:**
- Create: `src/types/onboarding.ts`
- Create: `src/lib/setupGate.ts`
- Create: `src/lib/sampleMenu.ts`
- Test: `src/tests/unit/types/onboarding.test.ts`, `src/tests/unit/lib/setupGate.test.ts`, `src/tests/unit/lib/sampleMenu.test.ts`

**Interfaces:**
- Produces (later tasks consume exactly these):
  - `interface OnboardingInput { slug, name, tagline, city, phone, lat, lng, radiusKm, trialDays, adminPassword, supabaseUrl, supabasePublishableKey, supabaseSecretKey, razorpayKeyId?, razorpayKeySecret?, razorpayWebhookSecret?, mapsKey?, deployUrl?, menuDraft?: MenuDraftItem[] }`
  - `interface MenuDraftItem { name: string; price: number; category: string; isVeg: boolean; description?: string }`
  - `validateOnboardingInput(input: unknown): string[]` (empty = valid)
  - `slugifyResto(name: string): string`
  - `setupEnvAllowed(): boolean`, `verifySetupToken(provided: string): boolean`
  - `SAMPLE_CATEGORIES: string[]`, `SAMPLE_MENU_ITEMS: { name, price, category, isVeg, description }[]`

- [ ] **Step 1: Write the failing validation tests**

`src/tests/unit/types/onboarding.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { validateOnboardingInput, slugifyResto } from '@/types/onboarding';

const valid = {
  slug: 'spice-garden', name: 'Spice Garden', tagline: 'Fresh & Fast', city: 'Pune',
  phone: '+919876543210', lat: 18.52, lng: 73.85, radiusKm: 7, trialDays: 7,
  adminPassword: 'correct-horse-battery', supabaseUrl: 'https://abc.supabase.co',
  supabasePublishableKey: 'pub', supabaseSecretKey: 'sec',
};

describe('validateOnboardingInput', () => {
  it('accepts a minimal valid payload', () => expect(validateOnboardingInput(valid)).toEqual([]));
  it('rejects bad slug', () =>
    expect(validateOnboardingInput({ ...valid, slug: 'Bad Slug!' })).toContain('slug'));
  it('rejects radius out of range', () =>
    expect(validateOnboardingInput({ ...valid, radiusKm: 51 })).toContain('radiusKm'));
  it('rejects trialDays < 1 or > 90', () => {
    expect(validateOnboardingInput({ ...valid, trialDays: 0 })).toContain('trialDays');
    expect(validateOnboardingInput({ ...valid, trialDays: 91 })).toContain('trialDays');
  });
  it('rejects non-https supabase url', () =>
    expect(validateOnboardingInput({ ...valid, supabaseUrl: 'http://x.co' })).toContain('supabaseUrl'));
  it('rejects short admin password', () =>
    expect(validateOnboardingInput({ ...valid, adminPassword: 'short' })).toContain('adminPassword'));
  it('rejects missing name', () =>
    expect(validateOnboardingInput({ ...valid, name: '' })).toContain('name'));
});

describe('slugifyResto', () => {
  it('lowercases and hyphenates', () => expect(slugifyResto('Spice Garden')).toBe('spice-garden'));
  it('strips invalid chars', () => expect(slugifyResto('Biryani & Co! 2024')).toBe('biryani-co-2024'));
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/tests/unit/types/onboarding.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement `src/types/onboarding.ts`**

```ts
export interface MenuDraftItem {
  name: string;
  price: number;
  category: string;
  isVeg: boolean;
  description?: string;
}

export interface OnboardingInput {
  slug: string;
  name: string;
  tagline: string;
  city: string;
  phone: string;          // E.164, e.g. +919876543210
  lat: number;
  lng: number;
  radiusKm: number;       // 1..50
  trialDays: number;      // 1..90
  adminPassword: string;  // min 8 chars
  supabaseUrl: string;    // https://
  supabasePublishableKey: string;
  supabaseSecretKey: string;
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  razorpayWebhookSecret?: string;
  mapsKey?: string;
  deployUrl?: string;     // https://<clone>.vercel.app
  menuDraft?: MenuDraftItem[];
}

const SLUG_RE = /^[a-z0-9-]{3,40}$/;
const PHONE_RE = /^\+\d{10,15}$/;

export function slugifyResto(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

export function validateOnboardingInput(input: unknown): string[] {
  const i = input as Partial<OnboardingInput>;
  const errs: string[] = [];
  if (!i || typeof i !== 'object') return ['input'];
  if (!i.slug || !SLUG_RE.test(i.slug)) errs.push('slug');
  if (!i.name || !i.name.trim()) errs.push('name');
  if (!i.tagline) errs.push('tagline');
  if (!i.city) errs.push('city');
  if (!i.phone || !PHONE_RE.test(i.phone)) errs.push('phone');
  if (typeof i.lat !== 'number' || i.lat < -90 || i.lat > 90) errs.push('lat');
  if (typeof i.lng !== 'number' || i.lng < -180 || i.lng > 180) errs.push('lng');
  if (typeof i.radiusKm !== 'number' || i.radiusKm < 1 || i.radiusKm > 50) errs.push('radiusKm');
  if (typeof i.trialDays !== 'number' || i.trialDays < 1 || i.trialDays > 90) errs.push('trialDays');
  if (!i.adminPassword || i.adminPassword.length < 8) errs.push('adminPassword');
  try {
    const u = new URL(String(i.supabaseUrl));
    if (u.protocol !== 'https:') errs.push('supabaseUrl');
  } catch { errs.push('supabaseUrl'); }
  if (!i.supabasePublishableKey) errs.push('supabasePublishableKey');
  if (!i.supabaseSecretKey) errs.push('supabaseSecretKey');
  if (i.deployUrl) {
    try { if (new URL(i.deployUrl).protocol !== 'https:') errs.push('deployUrl'); }
    catch { errs.push('deployUrl'); }
  }
  return errs;
}
```

- [ ] **Step 4: Write + implement the setup gate**

`src/tests/unit/lib/setupGate.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setupEnvAllowed, verifySetupToken } from '@/lib/setupGate';

const KEYS = ['NODE_ENV', 'VERCEL', 'SETUP_TOKEN'] as const;
let saved: Record<string, string | undefined>;

beforeEach(() => { saved = {}; for (const k of KEYS) saved[k] = process.env[k]; });
afterEach(() => { for (const k of KEYS) { saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]); } });

describe('setupEnvAllowed', () => {
  it('allows dev with SETUP_TOKEN set', () => {
    process.env.NODE_ENV = 'development'; process.env.VERCEL = ''; process.env.SETUP_TOKEN = 'tok';
    expect(setupEnvAllowed()).toBe(true);
  });
  it('blocks production', () => {
    process.env.NODE_ENV = 'production'; process.env.SETUP_TOKEN = 'tok';
    expect(setupEnvAllowed()).toBe(false);
  });
  it('blocks vercel deploys', () => {
    process.env.NODE_ENV = 'development'; process.env.VERCEL = '1'; process.env.SETUP_TOKEN = 'tok';
    expect(setupEnvAllowed()).toBe(false);
  });
  it('blocks when SETUP_TOKEN unset', () => {
    process.env.NODE_ENV = 'development'; delete process.env.SETUP_TOKEN;
    expect(setupEnvAllowed()).toBe(false);
  });
});

describe('verifySetupToken', () => {
  it('accepts exact token', () => {
    process.env.SETUP_TOKEN = 'right-token';
    expect(verifySetupToken('right-token')).toBe(true);
  });
  it('rejects wrong/empty token', () => {
    process.env.SETUP_TOKEN = 'right-token';
    expect(verifySetupToken('wrong')).toBe(false);
    expect(verifySetupToken('')).toBe(false);
  });
});
```

Implement `src/lib/setupGate.ts`:

```ts
import { timingSafeEqual } from 'crypto';

export function setupEnvAllowed(): boolean {
  return (
    process.env.NODE_ENV !== 'production' &&
    !process.env.VERCEL &&
    Boolean(process.env.SETUP_TOKEN)
  );
}

export function verifySetupToken(provided: string): boolean {
  const expected = process.env.SETUP_TOKEN;
  if (!expected || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
```

- [ ] **Step 5: Write + implement the sample menu**

`src/tests/unit/lib/sampleMenu.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { SAMPLE_CATEGORIES, SAMPLE_MENU_ITEMS } from '@/lib/sampleMenu';

describe('sampleMenu', () => {
  it('matches supabase/seed.sql: 4 categories, 6 items with prices', () => {
    expect(SAMPLE_CATEGORIES).toEqual(['Starters', 'Main Course', 'Beverages', 'Desserts']);
    expect(SAMPLE_MENU_ITEMS).toHaveLength(6);
    expect(SAMPLE_MENU_ITEMS.map(i => i.price)).toEqual([160, 220, 240, 260, 80, 100]);
  });
  it('every item references a known category', () => {
    for (const item of SAMPLE_MENU_ITEMS) expect(SAMPLE_CATEGORIES).toContain(item.category);
  });
});
```

Implement `src/lib/sampleMenu.ts` (values copied from `supabase/seed.sql` — D10):

```ts
export interface SampleMenuItem {
  name: string; price: number; category: string; isVeg: boolean; description: string;
}

export const SAMPLE_CATEGORIES = ['Starters', 'Main Course', 'Beverages', 'Desserts'] as const;

export const SAMPLE_MENU_ITEMS: SampleMenuItem[] = [
  { name: 'Crispy Corn', price: 160, category: 'Starters', isVeg: true, description: 'Crunchy golden corn tossed with herbs and spices.' },
  { name: 'Paneer Tikka', price: 220, category: 'Starters', isVeg: true, description: 'Char-grilled cottage cheese marinated in smoky spices.' },
  { name: 'Dal Makhani', price: 240, category: 'Main Course', isVeg: true, description: 'Slow-cooked black lentils finished with butter and cream.' },
  { name: 'Veg Biryani', price: 260, category: 'Main Course', isVeg: true, description: 'Fragrant basmati rice layered with spiced vegetables.' },
  { name: 'Fresh Lime Soda', price: 80, category: 'Beverages', isVeg: true, description: 'Zesty lime with soda, sweet or salty.' },
  { name: 'Gulab Jamun', price: 100, category: 'Desserts', isVeg: true, description: 'Warm milk dumplings in rose-cardamom syrup.' },
];
```

(Verify against `supabase/seed.sql` while implementing — names/prices/qty must match exactly; adjust the test if seed.sql differs.)

- [ ] **Step 6: Run all three test files + gate**

Run: `npx vitest run src/tests/unit/types/onboarding.test.ts src/tests/unit/lib/setupGate.test.ts src/tests/unit/lib/sampleMenu.test.ts && npm run lint`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add src/types/onboarding.ts src/lib/setupGate.ts src/lib/sampleMenu.ts src/tests/unit
git commit -m "feat(onboarding): input types, validation, setup gate, sample menu"
```

---

### Task 3: Provisioning server action

**Files:**
- Create: `src/app/actions/onboardingActions.ts`
- Modify: `.env.example` (append `SETUP_TOKEN=` block)
- Modify: `.gitignore` (append `onboarding/*.json`)
- Test: `src/tests/unit/actions/onboardingActions.test.ts`

**Interfaces:**
- Consumes: `OnboardingInput`, `validateOnboardingInput`, `setupEnvAllowed`, `verifySetupToken`, `SAMPLE_*` (Task 2).
- Produces:
  - `provisionRestaurant(input: OnboardingInput, token: string): Promise<{ success: boolean; data?: { slug: string; cloneCommand: string; expiryDate: string; menuItems: number; adminPassword: string }; error?: string }>`
  - Writes `onboarding/<slug>.json` (full `OnboardingInput`).
  - Onboarding JSON schema consumed by Task 4's clone script.

- [ ] **Step 1: Write the failing action tests**

`src/tests/unit/actions/onboardingActions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const fsMocks = vi.hoisted(() => ({
  mkdir: vi.fn().mockResolvedValue(undefined),
  writeFile: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('node:fs/promises', () => fsMocks);

const clientMocks = vi.hoisted(() => ({
  upsert: vi.fn().mockReturnThis(),
  insert: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  single: vi.fn().mockResolvedValue({ data: { id: 'global' }, error: null }),
  limit: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ from: vi.fn(() => clientMocks) })),
}));

import { provisionRestaurant } from '@/app/actions/onboardingActions';

const input = {
  slug: 'spice-garden', name: 'Spice Garden', tagline: 'Fresh', city: 'Pune',
  phone: '+919876543210', lat: 18.52, lng: 73.85, radiusKm: 7, trialDays: 7,
  adminPassword: 'correct-horse-battery', supabaseUrl: 'https://abc.supabase.co',
  supabasePublishableKey: 'pub', supabaseSecretKey: 'sec',
};

let saved: Record<string, string | undefined>;
const KEYS = ['NODE_ENV', 'VERCEL', 'SETUP_TOKEN', 'NEXT_PUBLIC_LICENSE_URL', 'CENTRAL_SUPABASE_SERVICE_ROLE_KEY'] as const;

beforeEach(() => {
  vi.clearAllMocks();
  saved = {}; for (const k of KEYS) saved[k] = process.env[k];
  process.env.NODE_ENV = 'development';
  delete process.env.VERCEL;
  process.env.SETUP_TOKEN = 'test-token';
  process.env.NEXT_PUBLIC_LICENSE_URL = 'https://license.supabase.co';
  process.env.CENTRAL_SUPABASE_SERVICE_ROLE_KEY = 'central-key';
});
afterEach(() => { for (const k of KEYS) { saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]); } });

describe('provisionRestaurant', () => {
  it('rejects when setup is disabled in production', async () => {
    process.env.NODE_ENV = 'production';
    const r = await provisionRestaurant(input, 'test-token');
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/not available/i);
  });

  it('rejects a wrong token', async () => {
    const r = await provisionRestaurant(input, 'nope');
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/token/i);
  });

  it('rejects invalid input with field list', async () => {
    const r = await provisionRestaurant({ ...input, radiusKm: 99 }, 'test-token');
    expect(r.success).toBe(false);
    expect(r.error).toContain('radiusKm');
  });

  it('returns an actionable error when schema is missing', async () => {
    clientMocks.single.mockResolvedValueOnce({ data: null, error: { message: "Could not find the table 'app_settings'" } });
    const r = await provisionRestaurant(input, 'test-token');
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/supabase db push/);
  });

  it('provisions rows, seeds sample menu, writes JSON, registers license', async () => {
    const r = await provisionRestaurant(input, 'test-token');
    expect(r.success).toBe(true);
    expect(r.data?.slug).toBe('spice-garden');
    expect(r.data?.cloneCommand).toContain('npm run clone -- spice-garden');
    expect(fsMocks.writeFile).toHaveBeenCalledWith(
      expect.stringContaining('onboarding/spice-garden.json'),
      expect.stringContaining('"slug": "spice-garden"'),
      'utf8'
    );
    // sample menu insert happened (categories + items)
    expect(clientMocks.insert).toHaveBeenCalled();
  });

  it('uses menuDraft instead of sample when provided', async () => {
    const r = await provisionRestaurant(
      { ...input, menuDraft: [{ name: 'Butter Chicken', price: 320, category: 'Main Course', isVeg: false }] },
      'test-token'
    );
    expect(r.success).toBe(true);
    expect(r.data?.menuItems).toBe(1);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/tests/unit/actions/onboardingActions.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement `src/app/actions/onboardingActions.ts`**

```ts
'use server';

import { createClient } from '@supabase/supabase-js';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { setupEnvAllowed, verifySetupToken } from '@/lib/setupGate';
import { validateOnboardingInput, type OnboardingInput } from '@/types/onboarding';
import { SAMPLE_CATEGORIES, SAMPLE_MENU_ITEMS } from '@/lib/sampleMenu';
import { logger } from '@/lib/logger';

export type ProvisionResult = {
  slug: string;
  cloneCommand: string;
  expiryDate: string;
  menuItems: number;
  adminPassword: string;
};

function istDate(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

export async function provisionRestaurant(
  input: OnboardingInput,
  token: string
): Promise<{ success: boolean; data?: ProvisionResult; error?: string }> {
  try {
    if (!setupEnvAllowed()) {
      return { success: false, error: 'Setup is not available in this environment.' };
    }
    if (!verifySetupToken(token)) {
      return { success: false, error: 'Invalid setup token.' };
    }
    const errs = validateOnboardingInput(input);
    if (errs.length) return { success: false, error: `Invalid fields: ${errs.join(', ')}` };

    const licenseUrl = process.env.NEXT_PUBLIC_LICENSE_URL;
    const centralKey = process.env.CENTRAL_SUPABASE_SERVICE_ROLE_KEY;
    if (!licenseUrl || !centralKey) {
      return { success: false, error: 'License env missing: NEXT_PUBLIC_LICENSE_URL / CENTRAL_SUPABASE_SERVICE_ROLE_KEY' };
    }

    const db = createClient(input.supabaseUrl, input.supabaseSecretKey, {
      auth: { persistSession: false },
    });

    // 1. Schema pre-check (actionable guidance, spec §6.1)
    const probe = await db.from('app_settings').select('id').eq('id', 'global').maybeSingle();
    if (probe.error) {
      logger.error('[onboarding] schema probe failed', probe.error);
      return { success: false, error: `Clone DB not ready — run \`npx supabase db push\` first (${probe.error.message})` };
    }

    const now = new Date().toISOString();
    const expiryDate = istDate(input.trialDays);

    // 2. delivery toggle + radius (canonical row)
    await db.from('app_settings')
      .upsert({ id: 'global', delivery_enabled: true, max_delivery_radius: input.radiusKm, updated_at: now });
    // 3. resto coordinates (join_batch RPC guard row)
    await db.from('app_settings')
      .upsert({ id: '1', resto_lat: input.lat, resto_lng: input.lng, updated_at: now });
    // 4. owner dashboard defaults (online_status kept for backward compat only — spec D1)
    await db.from('restaurant_settings')
      .upsert({ id: 1, online_status: true, prep_time_minutes: 20, auto_reject_minutes: 5, updated_at: now });
    // 5. restaurant record (local)
    await db.from('restaurants').upsert({
      name: input.name, phone: input.phone, latitude: input.lat, longitude: input.lng,
      restaurant_id: input.slug, active: true, plan_expiry: expiryDate,
      plan_id: 'starter', included_orders: 250, overage_rate: 2.50, updated_at: now,
    }, { onConflict: 'restaurant_id' });

    // 6. menu: draft if provided, else sample (skip when menu already populated)
    const existing = await db.from('menu_items').select('id').limit(1);
    let menuItems = 0;
    if (!existing.data?.length) {
      const cats = input.menuDraft?.length
        ? [...new Set(input.menuDraft.map(m => m.category))]
        : [...SAMPLE_CATEGORIES];
      const catIds = new Map<string, string>();
      for (const [i, name] of cats.entries()) {
        const { data } = await db.from('categories')
          .insert({ name, display_order: i, is_active: true })
          .select('id').single();
        if (data) catIds.set(name, data.id);
      }
      const items = input.menuDraft?.length ? input.menuDraft : SAMPLE_MENU_ITEMS;
      for (const item of items) {
        const { error } = await db.from('menu_items').insert({
          name: item.name, price: item.price, category_id: catIds.get(item.category) ?? null,
          is_available: true, is_veg: item.isVeg,
          description: 'description' in item ? (item as { description?: string }).description ?? null : null,
        });
        if (!error) menuItems++;
      }
    } else {
      menuItems = existing.data.length;
    }

    // 7. central license registration
    const central = createClient(licenseUrl, centralKey, { auth: { persistSession: false } });
    const { error: licErr } = await central.from('restaurants').upsert({
      restaurant_id: input.slug, active: true, plan_expiry: expiryDate,
      plan_id: 'starter', included_orders: 250, overage_rate: 2.50,
    }, { onConflict: 'restaurant_id' });
    if (licErr) {
      logger.error('[onboarding] license upsert failed', licErr);
      return { success: false, error: `License registration failed: ${licErr.message}` };
    }

    // 8. persist onboarding payload for the clone script (gitignored)
    await fs.mkdir(path.join(process.cwd(), 'onboarding'), { recursive: true });
    await fs.writeFile(
      path.join(process.cwd(), 'onboarding', `${input.slug}.json`),
      JSON.stringify(input, null, 2),
      'utf8'
    );

    return {
      success: true,
      data: {
        slug: input.slug,
        cloneCommand: `npm run clone -- ${input.slug}`,
        expiryDate,
        menuItems,
        adminPassword: input.adminPassword,
      },
    };
  } catch (err) {
    logger.error('[onboarding] provisioning failed', err);
    return { success: false, error: err instanceof Error ? err.message : 'Provisioning failed' };
  }
}
```

Note: `restaurants` insert uses `restaurant_id/plan_id/included_orders/overage_rate` — first regenerate types if `npm run lint` complains
(`src/types/database.types.ts` `restaurants.Row` predates migration `20260918000000_license_table.sql`):
add `restaurant_id: string | null`, `active: boolean | null`, `plan_expiry: string | null`,
`plan_id: string | null`, `included_orders: number | null`, `overage_rate: number | null`
to `restaurants.Row`/`Insert`/`Update`. Same for `app_settings.Row` if `resto_lat/resto_lng` are missing.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/tests/unit/actions/onboardingActions.test.ts`
Expected: PASS. If the "schema missing" case does not trigger (mock chain ordering), make the
`maybeSingle` mock return the error only on the first call (`mockResolvedValueOnce`) — the probe
is the first `.single()/maybeSingle()` in the action.

- [ ] **Step 5: Wire env example + gitignore**

- `.env.example` append:

```
# Internal onboarding tool (/setup) — local dev only. Required to enable the setup page.
# Leave empty to disable /setup entirely.
SETUP_TOKEN=
```

- `.gitignore` append under the env section: `onboarding/*.json`

- [ ] **Step 6: Full gate + commit**

Run: `npm run build && npm run test && npm run lint`
Expected: green.

```bash
git add src/app/actions/onboardingActions.ts src/types/database.types.ts .env.example .gitignore src/tests/unit/actions/onboardingActions.test.ts
git commit -m "feat(onboarding): provisionRestaurant server action (DB + license + menu + JSON)"
```

---

### Task 4: Setup page + form UI (incl. map pin picker)

**Files:**
- Create: `src/app/setup/page.tsx`
- Create: `src/components/setup/OnboardingForm.tsx`
- Create: `src/components/setup/MapPinPicker.tsx`
- Test: `src/tests/unit/components/MapPinPicker.test.tsx`, `src/tests/unit/components/OnboardingForm.test.tsx`

**Interfaces:**
- Consumes: `provisionRestaurant` (Task 3), `slugifyResto`, `validateOnboardingInput`, `OnboardingInput` (Task 2).
- Produces: the `/setup` route (gated), the success card that prints the clone command
  (Task 5/plan 2 attach the menu-photo step to `menuDraft`).

- [ ] **Step 1: Write the failing map picker test**

`src/tests/unit/components/MapPinPicker.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MapPinPicker from '@/components/setup/MapPinPicker';

type ClickCb = (e: { latLng: { lat: () => number; lng: () => number } }) => void;

describe('MapPinPicker', () => {
  beforeEach(() => { delete (window as unknown as { google?: unknown }).google; });

  it('falls back to manual inputs when no API key', () => {
    render(<MapPinPicker apiKey="" onChange={vi.fn()} />);
    expect(screen.getByLabelText(/latitude/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/longitude/i)).toBeInTheDocument();
  });

  it('reports clicks on the map', () => {
    let clickCb: ClickCb | undefined;
    class Map { constructor() { /* noop */ } addListener(_: string, cb: ClickCb) { clickCb = cb; } }
    class Marker { constructor() { /* noop */ } setMap() { /* noop */ } setPosition() { /* noop */ } }
    (window as unknown as { google: unknown }).google = {
      maps: {
        Map, Marker,
        event: { addListener: (_o: unknown, _e: string, cb: ClickCb) => { clickCb = cb; } },
        MapId: {}, // not required; loader mock bypasses real script
      },
    };
    const onChange = vi.fn();
    render(<MapPinPicker apiKey="test-key" onChange={onChange} />);
    // loader is mocked below; invoke the captured click handler
    vi.waitFor(() => expect(clickCb).toBeDefined());
    clickCb?.({ latLng: { lat: () => 18.5201, lng: () => 73.8567 } });
    expect(onChange).toHaveBeenCalledWith({ lat: 18.5201, lng: 73.8567 });
  });
});
```

Also mock the script loader: `vi.mock('@/lib/googleMapsLoader', () => ({ loadGoogleMaps: vi.fn().mockResolvedValue(undefined) }));`
(the loader module is created in Step 3).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/components/MapPinPicker.test.tsx`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement the loader + picker**

`src/lib/googleMapsLoader.ts` (client-only):

```ts
let pending: Promise<void> | null = null;

export function loadGoogleMaps(apiKey: string): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('client only'));
  if ((window as unknown as { google?: { maps?: unknown } }).google?.maps) return Promise.resolve();
  if (!pending) {
    pending = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}`;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Failed to load Google Maps'));
      document.head.appendChild(s);
    });
  }
  return pending;
}
```

`src/components/setup/MapPinPicker.tsx`:

```tsx
'use client';

import { useEffect, useRef, useState } from 'react';
import { loadGoogleMaps } from '@/lib/googleMapsLoader';

type LatLng = { lat: number; lng: number };

export default function MapPinPicker({
  apiKey, initial, onChange,
}: { apiKey?: string; initial?: LatLng; onChange: (p: LatLng) => void }) {
  const mapRef = useRef<HTMLDivElement>(null);
  const [manual, setManual] = useState<LatLng>(initial ?? { lat: 0, lng: 0 });
  const [error, setError] = useState('');

  useEffect(() => {
    if (!apiKey || !mapRef.current) return;
    let marker: { setPosition: (l: unknown) => void; setMap: (m: unknown) => void } | undefined;
    loadGoogleMaps(apiKey)
      .then(() => {
        const g = (window as unknown as { google: typeof google }).google;
        const center = initial ?? { lat: 19.076, lng: 72.8777 }; // default: Mumbai
        const map = new g.maps.Map(mapRef.current!, { center, zoom: 13, mapId: 'GO4BITE_SETUP' });
        marker = new g.maps.Marker({ map, position: center });
        onChange(center);
        g.maps.event.addListener(map, 'click', (e: google.maps.MapMouseEvent) => {
          const pos = e.latLng!;
          const p = { lat: pos.lat(), lng: pos.lng() };
          marker?.setPosition(pos);
          onChange(p);
        });
      })
      .catch(() => setError('Maps failed to load — enter coordinates manually below.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey]);

  if (!apiKey || error) {
    return (
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-bold uppercase text-gray-500">Latitude
          <input aria-label="Latitude" type="number" step="any" value={manual.lat}
            onChange={e => { const lat = Number(e.target.value); setManual({ ...manual, lat }); onChange({ ...manual, lat }); }}
            className="w-full mt-1 p-2 bg-white/5 border border-white/10 rounded-xl text-white" />
        </label>
        <label className="text-xs font-bold uppercase text-gray-500">Longitude
          <input aria-label="Longitude" type="number" step="any" value={manual.lng}
            onChange={e => { const lng = Number(e.target.value); setManual({ ...manual, lng }); onChange({ ...manual, lng }); }}
            className="w-full mt-1 p-2 bg-white/5 border border-white/10 rounded-xl text-white" />
        </label>
        {error && <p className="col-span-2 text-red-400 text-xs">{error}</p>}
      </div>
    );
  }
  return <div ref={mapRef} data-testid="map-pin" className="h-72 w-full rounded-2xl overflow-hidden border border-white/10" />;
}
```

(If the `google` global type is unavailable in strict TS, declare
`declare const google: { maps: ... }` locally or use `window.google` typing — keep `any` out.)

- [ ] **Step 4: Write the failing form test**

`src/tests/unit/components/OnboardingForm.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const provision = vi.fn();
vi.mock('@/app/actions/onboardingActions', () => ({
  provisionRestaurant: (...a: unknown[]) => provision(...a),
}));

import OnboardingForm from '@/components/setup/OnboardingForm';

function fillMinimalForm() {
  fireEvent.change(screen.getByLabelText(/restaurant name/i), { target: { value: 'Spice Garden' } });
  fireEvent.change(screen.getByLabelText(/tagline/i), { target: { value: 'Fresh' } });
  fireEvent.change(screen.getByLabelText(/city/i), { target: { value: 'Pune' } });
  fireEvent.change(screen.getByLabelText(/phone/i), { target: { value: '+919876543210' } });
  fireEvent.change(screen.getByLabelText(/admin password/i), { target: { value: 'correct-horse-battery' } });
  fireEvent.change(screen.getByLabelText(/latitude/i), { target: { value: '18.52' } });
  fireEvent.change(screen.getByLabelText(/longitude/i), { target: { value: '73.85' } });
  fireEvent.change(screen.getByLabelText(/setup token/i), { target: { value: 'tok' } });
}

describe('OnboardingForm', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows field errors for invalid input without calling the action', async () => {
    render(<OnboardingForm />);
    fireEvent.click(screen.getByRole('button', { name: /create/i }));
    await waitFor(() => expect(screen.queryByText(/invalid fields/i)).toBeInTheDocument());
    expect(provision).not.toHaveBeenCalled();
  });

  it('submits valid input and shows the success card with the clone command', async () => {
    provision.mockResolvedValue({
      success: true,
      data: { slug: 'spice-garden', cloneCommand: 'npm run clone -- spice-garden', expiryDate: '2026-10-09', menuItems: 6, adminPassword: 'correct-horse-battery' },
    });
    render(<OnboardingForm />);
    fillMinimalForm();
    fireEvent.click(screen.getByRole('button', { name: /create/i }));
    await waitFor(() => expect(provision).toHaveBeenCalledOnce());
    expect(await screen.findByText(/npm run clone -- spice-garden/i)).toBeInTheDocument();
    expect(await screen.findByText(/correct-horse-battery/i)).toBeInTheDocument();
  });

  it('surfaces action errors', async () => {
    provision.mockResolvedValue({ success: false, error: 'Invalid setup token.' });
    render(<OnboardingForm />);
    fillMinimalForm();
    fireEvent.click(screen.getByRole('button', { name: /create/i }));
    expect(await screen.findByText(/invalid setup token/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 5: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/components/OnboardingForm.test.tsx`
Expected: FAIL (module not found)

- [ ] **Step 6: Implement `OnboardingForm`**

Single client component, one `useState<OnboardingInput>` + `token` + `submitting` + `result`.
Required fields per spec §5 (name, tagline, city, phone, admin password, lat/lng via
`MapPinPicker`, radiusKm default 7, trialDays default 7, slug auto-derived from name via
`slugifyResto` until manually edited, supabase URL/publishable/secret).
Optional collapse section: Razorpay (3 fields), Google Maps key, deploy URL.
Client validation = `validateOnboardingInput` → render `Invalid fields: ...` banner.
Submit:

```tsx
const res = await provisionRestaurant(input, token);
if (res.success && res.data) setResult(res.data); else setError(res.error ?? 'Failed');
```

Success card must show (per spec §6): slug, `res.data.cloneCommand` in a `<code>` block,
admin password, expiry date, menu item count, and ordered next-steps:
1) `cd ../go4bite-<slug>` 2) `npm run dev` to smoke-test 3) deploy to Vercel 4) open the
customer link + log into `/admin/orders`.
Follow existing form styling of `src/app/admin/login/page.tsx` (Tailwind + framer-motion is
fine but not required — plain Tailwind is acceptable).

- [ ] **Step 7: Implement the gated page**

`src/app/setup/page.tsx`:

```tsx
import { notFound } from 'next/navigation';
import { setupEnvAllowed } from '@/lib/setupGate';
import OnboardingForm from '@/components/setup/OnboardingForm';

export const dynamic = 'force-dynamic';

export default function SetupPage() {
  if (!setupEnvAllowed()) notFound();
  return (
    <main className="min-h-screen bg-[#0A0A0A] text-white p-6">
      <OnboardingForm apiKey={process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY} />
    </main>
  );
}
```

(The API key is safe to expose here: `/setup` only exists in local dev (D2), and the same
public key already ships to the customer app.)

- [ ] **Step 8: Run tests + full gate**

Run: `npx vitest run src/tests/unit/components && npm run build && npm run test && npm run lint`
Expected: green. Manual smoke: set `SETUP_TOKEN=devtoken` in `.env`, `npm run dev`, open
`http://localhost:3000/setup` → form renders; with `SETUP_TOKEN` unset → 404.

- [ ] **Step 9: Commit**

```bash
git add src/app/setup src/components/setup src/lib/googleMapsLoader.ts src/tests/unit/components
git commit -m "feat(onboarding): /setup form with map pin picker and success card"
```

---

### Task 5: Clone script (`npm run clone -- <slug>`)

**Files:**
- Create: `scripts/clone.mjs`
- Create: `scripts/lib/clone-lib.mjs`
- Modify: `package.json` (scripts: `"clone": "node scripts/clone.mjs"`)
- Test: `src/tests/unit/scripts/clone-lib.test.mjs`

**Interfaces:**
- Consumes: `onboarding/<slug>.json` (Task 3, exact `OnboardingInput` JSON shape).
- Produces: sibling directory `../go4bite-<slug>` with renamed brand files + written `.env`;
  extended verification (Task 6).

- [ ] **Step 1: Write the failing lib tests**

`src/tests/unit/scripts/clone-lib.test.mjs` (kept as `.mjs` so tsc never typechecks it):

```js
import { describe, it, expect } from 'vitest';
import { slugify, assertSlug, renamePackageJson, renameElectronPackage, renameStringsXml, composeCloneEnv, shouldSkipCopy } from '../../../../scripts/lib/clone-lib.mjs';

describe('slugify/assertSlug', () => {
  it('slugifies', () => expect(slugify('Spice Garden')).toBe('spice-garden'));
  it('rejects bad slugs', () => {
    expect(() => assertSlug('Bad Slug!')).toThrow();
    expect(() => assertSlug('ab')).toThrow();
    expect(() => assertSlug('spice-garden')).not.toThrow();
  });
});

describe('renamePackageJson', () => {
  const pkg = { name: 'Resto', build: { appId: 'com.Resto.dashboard', productName: 'Resto Dashboard', win: {} }, scripts: { dev: 'next dev' } };
  it('rewrites name/appId/productName and keeps everything else', () => {
    const out = renamePackageJson(pkg, 'spice-garden', 'Spice Garden');
    expect(out.name).toBe('go4bite-spice-garden');
    expect(out.build.appId).toBe('com.spicegarden.dashboard');
    expect(out.build.productName).toBe('Spice Garden Dashboard');
    expect(out.build.win).toEqual({});
    expect(out.scripts.dev).toBe('next dev');
  });
});

describe('renameStringsXml', () => {
  it('renames both labels and XML-escapes', () => {
    const xml = '<string name="app_name">Resto Rider</string>\n<string name="title_activity_main">Resto Rider</string>';
    const out = renameStringsXml(xml, 'Biryani & Co Rider');
    expect(out).toContain('<string name="app_name">Biryani &amp; Co Rider</string>');
    expect(out).toContain('<string name="title_activity_main">Biryani &amp; Co Rider</string>');
  });
});

describe('composeCloneEnv', () => {
  const base = [
    'NEXT_PUBLIC_RESTO_NAME=Resto', 'ADMIN_PASSWORD=admin-password-here',
    'JWT_SECRET=base-jwt', 'CRON_SECRET=base-cron',
    'NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_test_old', 'RAZORPAY_KEY_ID=rzp_test_old',
    'NEXT_PUBLIC_LICENSE_URL=https://license.supabase.co',
    'CAPACITOR_SERVER_URL=https://old.vercel.app',
  ].join('\n');
  const input = {
    slug: 'spice-garden', name: 'Spice Garden', tagline: 'Fresh', city: 'Pune', phone: '+919876543210',
    lat: 18.52, lng: 73.85, radiusKm: 7, trialDays: 7, adminPassword: 'pw-12345678',
    supabaseUrl: 'https://abc.supabase.co', supabasePublishableKey: 'pub', supabaseSecretKey: 'sec',
    deployUrl: 'https://spice-garden.vercel.app',
  };
  it('overrides restaurant keys, regenerates secrets, clears stale razorpay + URLs', () => {
    const out = composeCloneEnv(base, input, { jwtSecret: 'new-jwt', cronSecret: 'new-cron' });
    expect(out).toContain('NEXT_PUBLIC_RESTO_NAME=Spice Garden');
    expect(out).toContain('NEXT_PUBLIC_RESTO_ID=spice-garden');
    expect(out).toContain('JWT_SECRET=new-jwt');
    expect(out).toContain('NEXT_PUBLIC_RAZORPAY_KEY_ID=');
    expect(out).not.toContain('rzp_test_old');
    expect(out).toContain('CAPACITOR_SERVER_URL=https://spice-garden.vercel.app');
    expect(out).toContain('NEXT_PUBLIC_LICENSE_URL=https://license.supabase.co');
    expect(out).toContain('SUPABASE_SECRET_KEY=sec');
  });
  it('keeps razorpay when provided', () => {
    const out = composeCloneEnv(base, { ...input, razorpayKeyId: 'rzp_live_new', razorpayKeySecret: 's' }, { jwtSecret: 'j', cronSecret: 'c' });
    expect(out).toContain('NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_live_new');
  });
});

describe('shouldSkipCopy', () => {
  it('skips build/vendor dirs', () => {
    expect(shouldSkipCopy('node_modules')).toBe(true);
    expect(shouldSkipCopy('.next')).toBe(true);
    expect(shouldSkipCopy('.git')).toBe(true);
    expect(shouldSkipCopy('release')).toBe(true);
    expect(shouldSkipCopy('onboarding')).toBe(true);
    expect(shouldSkipCopy('src')).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/tests/unit/scripts/clone-lib.test.mjs`
Expected: FAIL (cannot resolve `clone-lib.mjs`)

- [ ] **Step 3: Implement `scripts/lib/clone-lib.mjs`**

```js
import crypto from 'node:crypto';

const SLUG_RE = /^[a-z0-9-]{3,40}$/;
const SKIP = new Set(['node_modules', '.next', '.git', 'release', 'onboarding', 'coverage', '.chrome-profile', '.planning']);

export function slugify(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

export function assertSlug(slug) {
  if (!SLUG_RE.test(slug)) throw new Error(`Invalid slug "${slug}" (expected ^[a-z0-9-]{3,40}$)`);
  return slug;
}

export function shouldSkipCopy(entryName) {
  return SKIP.has(entryName);
}

function xmlEscape(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renamePackageJson(pkg, slug, restoName) {
  const out = JSON.parse(JSON.stringify(pkg));
  out.name = `go4bite-${slug}`;
  if (out.build) {
    out.build.appId = `com.${slug.replace(/-/g, '')}.dashboard`;
    out.build.productName = `${restoName} Dashboard`;
  }
  return out;
}

export function renameElectronPackage(pkg, slug) {
  const out = JSON.parse(JSON.stringify(pkg));
  out.name = `${slug}-dashboard`;
  return out;
}

export function renameStringsXml(xml, riderLabel) {
  const esc = xmlEscape(riderLabel);
  return xml
    .replace(/(<string name="app_name">)(.*?)(<\/string>)/, `$1${esc}$3`)
    .replace(/(<string name="title_activity_main">)(.*?)(<\/string>)/, `$1${esc}$3`);
}

function setLine(lines, key, value) {
  const idx = lines.findIndex(l => l.trimStart().startsWith(`${key}=`));
  const line = `${key}=${value}`;
  if (idx >= 0) lines[idx] = line;
  else lines.push(line);
}

export function composeCloneEnv(baseContent, input, generated) {
  const lines = String(baseContent).split(/\r?\n/);
  const host = input.deployUrl ? input.deployUrl.replace(/^https?:\/\//, '').replace(/\/$/, '') : '';
  setLine(lines, 'NEXT_PUBLIC_RESTO_NAME', input.name);
  setLine(lines, 'NEXT_PUBLIC_RESTO_TAGLINE', input.tagline);
  setLine(lines, 'NEXT_PUBLIC_RESTO_CITY', input.city);
  setLine(lines, 'NEXT_PUBLIC_RESTO_PHONE', input.phone);
  setLine(lines, 'NEXT_PUBLIC_RESTO_LAT', String(input.lat));
  setLine(lines, 'NEXT_PUBLIC_RESTO_LNG', String(input.lng));
  setLine(lines, 'NEXT_PUBLIC_RESTO_ID', input.slug);
  setLine(lines, 'NEXT_PUBLIC_ALLOWED_ORIGINS', host);
  setLine(lines, 'ADMIN_PASSWORD', input.adminPassword);
  setLine(lines, 'NEXT_PUBLIC_SUPABASE_URL', input.supabaseUrl);
  setLine(lines, 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', input.supabasePublishableKey);
  setLine(lines, 'SUPABASE_SECRET_KEY', input.supabaseSecretKey);
  setLine(lines, 'JWT_SECRET', generated.jwtSecret);
  setLine(lines, 'CRON_SECRET', generated.cronSecret);
  setLine(lines, 'CAPACITOR_SERVER_URL', input.deployUrl ?? '');
  setLine(lines, 'ELECTRON_SERVER_URL', input.deployUrl ?? 'http://localhost:3000');
  setLine(lines, 'NEXT_PUBLIC_RAZORPAY_KEY_ID', input.razorpayKeyId ?? '');
  setLine(lines, 'RAZORPAY_KEY_ID', input.razorpayKeyId ?? '');
  setLine(lines, 'RAZORPAY_KEY_SECRET', input.razorpayKeySecret ?? '');
  setLine(lines, 'RAZORPAY_WEBHOOK_SECRET', input.razorpayWebhookSecret ?? '');
  if (input.mapsKey) {
    setLine(lines, 'GOOGLE_MAPS_API_KEY', input.mapsKey);
    setLine(lines, 'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', input.mapsKey);
  }
  return lines.join('\n');
}

export function randomSecret(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/tests/unit/scripts/clone-lib.test.mjs`
Expected: PASS

- [ ] **Step 5: Implement the CLI `scripts/clone.mjs`**

```js
#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { assertSlug, renamePackageJson, renameElectronPackage, renameStringsXml, composeCloneEnv, shouldSkipCopy, randomSecret } from './lib/clone-lib.mjs';

const [slug, ...rest] = process.argv.slice(2);
const dryRun = rest.includes('--dry-run');
const noInstall = rest.includes('--no-install');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

if (!slug) { console.error('Usage: npm run clone -- <slug> [--dry-run] [--no-install]'); process.exit(1); }
assertSlug(slug);

const jsonPath = path.join(root, 'onboarding', `${slug}.json`);
if (!fs.existsSync(jsonPath)) {
  console.error(`❌ onboarding/${slug}.json not found — run http://localhost:3000/setup first.`);
  process.exit(1);
}
const input = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

const dest = path.resolve(root, '..', `go4bite-${slug}`);
if (fs.existsSync(dest)) { console.error(`❌ ${dest} already exists — remove it or pick another slug.`); process.exit(1); }

console.log(`--- Clone: ${input.name} → ${dest}`);

if (dryRun) {
  console.log('[dry-run] would copy tree, rewrite package.json / electron/package.json / strings.xml, write .env, npm install, verify');
  process.exit(0);
}

// 1. copy tree
fs.cpSync(root, dest, {
  recursive: true,
  filter: (src) => {
    const rel = path.relative(root, src);
    const first = rel.split(path.sep)[0];
    if (rel && shouldSkipCopy(first)) return false;
    if (rel.startsWith('android' + path.sep + '.gradle') || rel.startsWith('android' + path.sep + 'app' + path.sep + 'build')) return false;
    if (path.basename(src).startsWith('.env')) return false; // .env is composed below
    return true;
  },
});

// 2. brand renames
const pkgPath = path.join(dest, 'package.json');
fs.writeFileSync(pkgPath, JSON.stringify(renamePackageJson(JSON.parse(fs.readFileSync(pkgPath, 'utf8')), slug, input.name), null, 2));

const elPkgPath = path.join(dest, 'electron', 'package.json');
if (fs.existsSync(elPkgPath)) {
  fs.writeFileSync(elPkgPath, JSON.stringify(renameElectronPackage(JSON.parse(fs.readFileSync(elPkgPath, 'utf8')), slug), null, 2));
}

const stringsPath = path.join(dest, 'android', 'app', 'src', 'main', 'res', 'values', 'strings.xml');
if (fs.existsSync(stringsPath)) {
  fs.writeFileSync(stringsPath, renameStringsXml(fs.readFileSync(stringsPath, 'utf8'), `${input.name} Rider`));
}

// 3. compose .env (base = template .env if present, else .env.example)
const baseEnvPath = fs.existsSync(path.join(root, '.env')) ? path.join(root, '.env') : path.join(root, '.env.example');
const env = composeCloneEnv(fs.readFileSync(baseEnvPath, 'utf8'), input, { jwtSecret: randomSecret(), cronSecret: randomSecret(24) });
fs.writeFileSync(path.join(dest, '.env'), env.replace(/\n{3,}/g, '\n\n'), 'utf8');
console.log('• .env written');

// 4. install + verify
if (!noInstall) {
  console.log('• npm install (this is the slow step)…');
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install'], { cwd: dest, stdio: 'inherit' });
}
console.log('• verifying clone…');
execFileSync(process.execPath, [path.join(dest, 'scripts', 'verify-clone-names.mjs')], {
  cwd: dest, stdio: 'inherit', env: { ...process.env, STRICT_CLONE_CHECK: 'true' },
});

console.log(`
✅ Clone ready: ${dest}
Next:
  1. cd ${path.relative(process.cwd(), dest) || dest}
  2. npm run dev            # smoke-test /admin + checkout
  3. Deploy to Vercel, set NEXT_PUBLIC_ALLOWED_ORIGINS / CAPACITOR_SERVER_URL / ELECTRON_SERVER_URL to the deploy URL (already written if you supplied it)
  4. Open the customer link, place a COD test order
`);
```

- [ ] **Step 6: Wire the npm script + dry-run smoke**

- `package.json` scripts: add `"clone": "node scripts/clone.mjs"`.
- Manual check: `node scripts/clone.mjs spice-garden --dry-run` (fails without JSON — expected),
  then create a throwaway `onboarding/test-slug.json` (any valid input) and re-run → prints plan,
  then delete the JSON and any partial dir.
- Note Windows: `fs.cpSync` filter receives absolute `src`; `path.relative` handles it. If the
  filter misbehaves on Windows for the root itself (`rel === ''`), ensure the root is never
  filtered (`if (!rel) return true`).

- [ ] **Step 7: Full gate + commit**

Run: `npm run build && npm run test && npm run lint`
Expected: green (the new `.mjs` test runs inside `npm run test`).

```bash
git add scripts/clone.mjs scripts/lib/clone-lib.mjs package.json src/tests/unit/scripts
git commit -m "feat(onboarding): npm run clone — copy, rename, compose .env, verify"
```

---

### Task 6: Extend clone verification + docs

**Files:**
- Modify: `scripts/verify-clone-names.mjs`
- Modify: `docs/DEPLOY-CHECKLIST.md`
- Test: none new (script verified by running it)

**Interfaces:**
- Consumes: renamed files + `.env` from Task 5 (invoked with `STRICT_CLONE_CHECK=true`).

- [ ] **Step 1: Add `.env` validation to `scripts/verify-clone-names.mjs`**

After the Android strings check (line ~38), insert:

```js
// 4. .env sanity (onboarding pipeline, spec §7)
const envPath = path.join(root, '.env');
let envProblems = [];
if (fs.existsSync(envPath)) {
  const env = Object.fromEntries(
    fs.readFileSync(envPath, 'utf8').split(/\r?\n/)
      .filter(l => l.includes('=') && !l.trimStart().startsWith('#'))
      .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
  );
  const need = ['NEXT_PUBLIC_RESTO_NAME', 'NEXT_PUBLIC_RESTO_ID', 'NEXT_PUBLIC_RESTO_LAT', 'NEXT_PUBLIC_RESTO_LNG', 'ADMIN_PASSWORD', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SECRET_KEY'];
  for (const k of need) if (!env[k] || /your-|<RESTO|admin-password-here/.test(env[k])) envProblems.push(`${k} missing or placeholder`);
  if (env.NEXT_PUBLIC_RESTO_ID && !/^[a-z0-9-]{3,40}$/.test(env.NEXT_PUBLIC_RESTO_ID)) envProblems.push('NEXT_PUBLIC_RESTO_ID not slug-shaped');
  if (env.NEXT_PUBLIC_RESTO_NAME && env.NEXT_PUBLIC_RESTO_NAME !== pkgName) { /* informational only */ }
  console.log(`• .env: ${envProblems.length ? '❌ ' + envProblems.join('; ') : 'OK'}`);
} else {
  envProblems.push('.env not found');
}

const failed = envProblems.length > 0;
if (process.env.STRICT_CLONE_CHECK === 'true' && (isTemplateDefault || failed)) {
  console.error('\n❌ STRICT_CLONE_CHECK failed:', failed ? envProblems.join('; ') : 'template defaults detected');
  process.exit(1);
}
```

(Remove the old `STRICT_CLONE_CHECK` block at lines 41-44 so there is exactly one gate.)

- [ ] **Step 2: Verify against the template itself (negative control)**

Run: `STRICT_CLONE_CHECK=true node scripts/verify-clone-names.mjs` in the template repo.
Expected: exits 1 (template defaults + placeholder `.env` values) — this is correct behavior
for the template; clones pass.

- [ ] **Step 3: Verify against a real clone**

Run: `node scripts/clone.mjs <real-slug> --dry-run` then a full run if a test onboarding JSON
exists; in the clone dir run `STRICT_CLONE_CHECK=true node scripts/verify-clone-names.mjs`.
Expected: exits 0 with `Custom clone names configured` + `.env: OK`.

- [ ] **Step 4: Update `docs/DEPLOY-CHECKLIST.md`**

Add a section at the top:

```markdown
## Onboarding pipeline (fast path — spec: docs/superpowers/specs/2026-10-02-five-minute-onboarding.md)

1. Create Supabase project + `npx supabase db push` (schema must exist before the form).
2. Template repo: set `SETUP_TOKEN` in `.env`, `npm run dev`, open `/setup`, fill the form → Create.
3. `npm run clone -- <slug>` → `../go4bite-<slug>` (renames + `.env` + install + verify).
4. Deploy clone to Vercel; smoke-test COD order; hand over links.
Manual fallback: `docs/clone-config.sql` + hand-editing `.env` still work.
```

- [ ] **Step 5: Full gate + commit**

Run: `npm run build && npm run test && npm run lint` → green.

```bash
git add scripts/verify-clone-names.mjs docs/DEPLOY-CHECKLIST.md
git commit -m "feat(onboarding): clone verification checks .env + deploy runbook docs"
```

---

## Self-review notes

- Spec coverage: D1 → Task 1; D2/D3/D4 → Tasks 2-5; D5/D6 → encoded in clone script (no
  package-id/icon rename) + noted in spec; D10 → Tasks 2/3; runbook §3 → Task 6 docs;
  acceptance §7 (toggle unification, no manual env editing, clone <5 min) → Tasks 1/5/6.
- Menu-photo import (spec D7) is intentionally a separate plan (depends on this plan's form).
- Desktop/Android builds + trial renewal screen (D8/D9) are a separate plan.
