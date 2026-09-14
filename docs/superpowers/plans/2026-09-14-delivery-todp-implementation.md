# Delivery ToDP Implementation Plan (Remaining 40%)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the single-restaurant system into a reusable onboarding template: close the remaining ~40% of the delivery spec (delivery-todp.md + onboarding-0-to-1.md §1-§9) — license enforcement (grace + checkout + createOrder), template drift removal, env-driven pricing, cleanup, and the recorded 8-scenario acceptance drill. Success = a new restaurant needs ONLY env changes + APK rename to go live.

**Architecture:** Clone-per-restaurant. License is a central lightweight check (`src/lib/license.ts` already exists: cached 6h, fail-open, 3-day grace). Enforcement gaps are closed at 3 layers: login (authActions), storefront (page + checkout via a new boolean-only server action), and order creation (defense-in-depth inside `createOrder`). Pricing constants move from hardcoded to env-backed with current values as defaults. Template drift (Goodrest strings, brand values in `.env.example`) is removed so the next clone is copy-paste safe.

**Tech Stack:** Next.js App Router (Server Actions), Supabase (per-restaurant + central license DB), Vitest (unit), Electron + Capacitor (owner/rider shells).

**Binding constraints (do not violate):**
- onboarding-0-to-1.md §10 anti-scope: NO signup, NO auto-billing, NO custom domains, NO per-restaurant features.
- Pricing: flat ₹999/month, no trial, manual renewal.
- COD always works — never gated on Razorpay key/SDK readiness.
- Fail-open on license check failure; only `state === 'locked'` rejects orders; `grace` blocks owner login but customers keep ordering.
- Zero regressions: baseline is 92 test files / 1154 tests green, build + lint clean.
- `useCart.ts` storage key `goodrest_cart_v2` is FIXED by prior decision — do NOT change (spec line is marked outdated in Task 2.6).
- One commit per phase (git approved in Phase 0).

**Consent legend:** Tasks marked **⚠️ CONSENT** delete files — the executor must get explicit user confirmation immediately before the delete step, per AGENTS.md.

---

## File Structure (overview of all changes)

| File | Action | Phase |
|---|---|---|
| `.git/` | init repo + baseline commit | 0 |
| `src/app/actions/authActions.ts:58-62` | block `grace` in addition to `locked` | 1 |
| `src/app/actions/licenseActions.ts` | **create** — boolean-only public license state | 1 |
| `src/app/checkout/page.tsx` | add lock check + early return | 1 |
| `src/app/actions/orderActions.ts` | locked-rejection gate in `createOrder` | 1 |
| `src/components/LicenseLock.tsx` | customer WhatsApp + optional platform "Renew / Support" link | 1 |
| `src/app/page.tsx:23-30` | switch from `/api/license` fetch to server action | 1 |
| `src/app/api/license/route.ts` | **delete** ⚠️ CONSENT (state leak; superseded) | 1 |
| `src/tests/unit/actions/licenseActions.test.ts` | **create** | 1 |
| `src/tests/unit/actions/authActions.test.ts` | extend (grace case) | 1 |
| `src/tests/unit/actions/orderActions.test.ts` | extend (locked rejection) | 1 |
| `electron/main.js:234` | tooltip from `NEXT_PUBLIC_RESTO_NAME` | 2 |
| `src/components/CheckoutForm.tsx:112-113` | stale message uses `restaurant.name` | 2 |
| `src/components/CheckoutForm.tsx:894,908-924` | online-pay button conditional on key; COD default; badge removed | 2 |
| `src/app/actions/orderActions.ts:113` | stale message uses `restaurant.name` | 2 |
| `.env.example` | neutral placeholders + `ELECTRON_SERVER_URL` + E2E_MODE warning | 2 |
| `docs/DEPLOY-CHECKLIST.md` | add per-APK rename, pricing envs, ₹999 note, license drill, tracker columns | 2 |
| `docs/superpowers/specs/2026-09-12-multi-restaurant-template-design.md:51`, `docs/superpowers/goals/goal-01-identity.md:38` | mark cart-storage-key spec line outdated | 2 |
| `src/lib/pricing.ts:2-17` | 7 constants from env, current defaults | 3 |
| `src/tests/unit/lib/pricing.test.ts` | extend (env cases) | 3 |
| `public/hero-*.png` (9 files) | **delete** ⚠️ CONSENT (list first) | 4 |
| `docs/VERCEL-DEPLOY-REPORT.md`, `docs/superpowers/goals/goal-02-origins.md` | domain placeholders | 4 |
| `docs/superpowers/drills/<date>-license-drill.md` | **create** — recorded 8-scenario drill report | 5 |
| `.env.example` | add `NEXT_PUBLIC_PLATFORM_WHATSAPP` (optional, empty) | 2 |

---

## Phase 0: Setup — git init + verified green baseline

**Files:**
- Create: `.git/` (repo root: `E:\desktop\landing-page-restoloop\go4bite-new`)

- [ ] **Step 0.1: Verify git is not initialized and .gitignore covers .env**

Run: `git status`
Expected: "fatal: not a git repository" (or similar).

Run: `Select-String -Path .gitignore -Pattern "^\.env"` 
Expected: a match for `.env` (the file already exists; confirm secrets are excluded). If `.env` is NOT ignored, add `.env` to `.gitignore` BEFORE any `git add`.

- [ ] **Step 0.2: Verify green baseline BEFORE committing**

Run: `npm run lint`
Expected: 0 errors.

Run: `npm run build`
Expected: successful production build.

Run: `npm run test`
Expected: 92 test files passed / 1154 tests passed.

If ANY of these fail: STOP. Do not commit. Report the failure to the user — the baseline claim is wrong.

- [ ] **Step 0.3: Initialize repo and commit baseline**

First confirm git identity is configured (fresh machine — commits fail without it):

```powershell
git config user.name; if (-not $?) { git config user.name "<your-name>" }
git config user.email; if (-not $?) { git config user.email "<your-email>" }
```

Then:

```powershell
git init
git add -A
git status   # CONFIRM .env and node_modules are NOT staged
git commit -m "chore: green baseline (92 files / 1154 tests) before delivery-todp work"
```

- [ ] **Step 0.4: Commit the plan itself**

```powershell
git add docs/superpowers/plans/2026-09-14-delivery-todp-implementation.md
git commit -m "docs: delivery-todp implementation plan"
```

---

## Phase 1: License enforcement (grace, checkout, createOrder, boolean API)

### Task 1.1: Block `grace` state at login

**Files:**
- Modify: `src/app/actions/authActions.ts:58-62`
- Test: `src/tests/unit/actions/authActions.test.ts` (extend)

Current code only rejects `locked`; a restaurant in 3-day grace must also have its owner/admin dashboard locked (customers keep ordering — do NOT touch storefront here).

- [ ] **Step 1: Write the failing test**

In `src/tests/unit/actions/authActions.test.ts`, add (the file's `login` takes a plain password string — `login(ACTUAL_PASSWORD)` — and the password check runs BEFORE the license gate, so the grace test must use the correct password):

```ts
vi.mock('@/lib/license', () => ({
  checkLicense: vi.fn(),
}));

// ... alongside existing imports:
import { checkLicense } from '@/lib/license';

it('blocks login during grace period', async () => {
  mockHeadersGet.mockReturnValue('127.0.0.1');
  vi.mocked(checkLicense).mockResolvedValue({
    state: 'grace',
  } as Awaited<ReturnType<typeof checkLicense>>);
  const result = await login(ACTUAL_PASSWORD);
  expect(result.success).toBe(false);
  expect(result.error).toContain('renew');
  expect(mockSet).not.toHaveBeenCalled();
});
```

(`checkLicense` returns `{ state, message? }`; the mock provides only `state`, so the fallback error `'Plan expired or deactivated. Contact support to renew.'` applies — hence `toContain('renew')`, not `'renewal'`.)

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/actions/authActions.test.ts`
Expected: FAIL — new test errors because grace currently passes through.

- [ ] **Step 3: Implement — one-line condition change**

In `src/app/actions/authActions.ts:58-62`, change:

```ts
if (license.state === 'locked') {
```

to:

```ts
if (license.state === 'locked' || license.state === 'grace') {
```

Keep the existing error message/body of that block unchanged.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/tests/unit/actions/authActions.test.ts`
Expected: PASS (all cases in file).

- [ ] **Step 5: Regression check**

Run: `npx vitest run src/tests/unit`
Expected: no regressions.

### Task 1.2: Create `licenseActions.ts` — boolean-only public state

**Files:**
- Create: `src/app/actions/licenseActions.ts`
- Test: `src/tests/unit/actions/licenseActions.test.ts` (new)

Why: `/api/license/route.ts` currently leaks the full license state (`active`/`expiry`) publicly. The storefront only needs a boolean. The caching + fail-open semantics already live in `getLicenseState()` in `src/lib/license.ts` (6h TTL) — this action is a thin, non-leaking wrapper.

- [ ] **Step 1: Write the failing test**

Create `src/tests/unit/actions/licenseActions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/license', () => ({
  getLicenseState: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { getLicenseState } from '@/lib/license';
import { getPublicLicenseState } from '@/app/actions/licenseActions';

describe('getPublicLicenseState', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns locked:true only for locked state', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('locked');
    await expect(getPublicLicenseState()).resolves.toEqual({ locked: true });
  });

  it('returns locked:false for grace (customers keep ordering)', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('grace');
    await expect(getPublicLicenseState()).resolves.toEqual({ locked: false });
  });

  it('returns locked:false for active', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('active');
    await expect(getPublicLicenseState()).resolves.toEqual({ locked: false });
  });

  it('returns locked:false for unconfigured', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('unconfigured');
    await expect(getPublicLicenseState()).resolves.toEqual({ locked: false });
  });

  it('fails open (locked:false) when the license check throws', async () => {
    vi.mocked(getLicenseState).mockRejectedValue(new Error('central down'));
    await expect(getPublicLicenseState()).resolves.toEqual({ locked: false });
  });

  it('never exposes state names other than the boolean', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('grace');
    const result = await getPublicLicenseState();
    expect(Object.keys(result)).toEqual(['locked']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/actions/licenseActions.test.ts`
Expected: FAIL — module `@/app/actions/licenseActions` does not exist.

- [ ] **Step 3: Implement**

Create `src/app/actions/licenseActions.ts`:

```ts
'use server';

import { getLicenseState } from '@/lib/license';
import { logger } from '@/lib/logger';

export type PublicLicenseState = { locked: boolean };

export async function getPublicLicenseState(): Promise<PublicLicenseState> {
  try {
    const state = await getLicenseState();
    return { locked: state === 'locked' };
  } catch (error) {
    logger.warn('[license] public state check failed, failing open', { error });
    return { locked: false };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/tests/unit/actions/licenseActions.test.ts`
Expected: PASS (6/6).

### Task 1.3: Checkout page lock check

**Files:**
- Modify: `src/app/checkout/page.tsx` (51 lines; add lock check mirroring `src/app/page.tsx`)

`src/app/page.tsx` already locks the home page; checkout currently has NO lock check, so customers can reach checkout while locked.

- [ ] **Step 1: Add locked state + effect (hooks-safe)**

In `src/app/checkout/page.tsx`:

1. Add imports at the top (with the existing imports):

```tsx
import { useEffect, useState } from 'react';
import LicenseLock from '@/components/LicenseLock';
import { getPublicLicenseState } from '@/app/actions/licenseActions';
```

(Use the existing `useState`/`useEffect` imports if already present; `offerResult` state already exists so `useState` is likely imported. `LicenseLock` import path matches `src/app/page.tsx:14`.)

2. Inside the component, next to the existing `offerResult` state, add:

```tsx
const [locked, setLocked] = useState(false);

useEffect(() => {
  let cancelled = false;
  getPublicLicenseState().then((d) => {
    if (!cancelled) setLocked(d.locked);
  });
  return () => {
    cancelled = true;
  };
}, []);
```

3. AFTER all hooks (existing `useCallback handleOffersApplied` included) and BEFORE the page's JSX return, add:

```tsx
if (locked) return <LicenseLock />;
```

- [ ] **Step 2: Verify with build + existing tests**

Run: `npm run build`
Expected: build passes (hooks rules enforced by lint/build).

Run: `npx vitest run src/tests/unit`
Expected: no regressions. (If a checkout page test exists asserting the old render, update it to mock `getPublicLicenseState` returning `{ locked: false }`.)

- [ ] **Step 3: Manual smoke**

Run: `npm run dev`, open `/checkout` with a populated cart.
Expected: checkout renders normally (license unconfigured/active → `locked:false`).

### Task 1.4: Locked rejection in `createOrder` (defense-in-depth)

**Files:**
- Modify: `src/app/actions/orderActions.ts` (`createOrder` at :71; gate inserted after input validation ends at :95, before rate limiting at :97)
- Test: `src/tests/unit/actions/orderActions.test.ts` (extend)

Why: the UI lock check is client-side; a locked restaurant must also have direct `createOrder` calls rejected server-side. Placement AFTER validation and BEFORE rate-limiting means rejected requests don't consume the phone's rate-limit budget. Only `state === 'locked'` rejects — `grace` and any fetch failure (fail-open) must NOT affect COD or grace ordering.

- [ ] **Step 1: Write the failing tests**

In `src/tests/unit/actions/orderActions.test.ts` (mirror the file's existing mock/fixture style):

```ts
describe('createOrder license gate', () => {
  it('rejects createOrder when license is locked', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('locked');
    const result = await createOrder(validOrderInput); // existing valid fixture from this file
    expect(result.success).toBe(false);
    expect(result.error).toContain('temporarily unavailable');
  });

  it('allows createOrder during grace (COD unaffected)', async () => {
    vi.mocked(getLicenseState).mockResolvedValue('grace');
    const result = await createOrder(validOrderInput);
    expect(result.success).toBe(true);
  });

  it('fails open when license check throws', async () => {
    vi.mocked(getLicenseState).mockRejectedValue(new Error('central down'));
    const result = await createOrder(validOrderInput);
    expect(result.success).toBe(true);
  });
});
```

Add to the existing mock block at the top of the file:

```ts
vi.mock('@/lib/license', () => ({
  getLicenseState: vi.fn(),
}));
```

and import `getLicenseState` from `@/lib/license` alongside existing imports. `validOrderInput` = the file's existing minimal valid order fixture (reuse whatever the current tests use for the happy path; it must pass validation so the gate is what rejects it). For the grace/fail-open cases, mock the DB price-lookup layer the same way the file's existing happy-path test does.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/tests/unit/actions/orderActions.test.ts`
Expected: FAIL — locked case currently succeeds; no gate exists.

- [ ] **Step 3: Implement the gate**

In `src/app/actions/orderActions.ts`:

1. Add import at top:

```ts
import { getLicenseState } from '@/lib/license';
```

2. Immediately AFTER the input validation block (ends ~line 95, after address/quantity checks) and BEFORE the rate-limit call (~line 97, `create_order_${phone}`), insert:

```ts
const licenseState = await getLicenseState();
if (licenseState === 'locked') {
  return {
    success: false as const,
    error:
      'Online ordering is temporarily unavailable. Please call the restaurant to place your order.',
  };
}
```

(Keep the exact `{ success, error }` shape used by the file's other rejection returns; if its success literal type needs `as const` to satisfy TS, keep it — strict mode, no `any`.)

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/tests/unit/actions/orderActions.test.ts`
Expected: PASS (locked rejects; grace + fail-open proceed; all pre-existing cases green).

- [ ] **Step 5: Full unit regression**

Run: `npx vitest run src/tests/unit`
Expected: all green.

### Task 1.5: LicenseLock — customer WhatsApp + optional platform renewal link

**Files:**
- Modify: `src/components/LicenseLock.tsx` (22 lines)

Design decision (template-for-any-resto): the lock screen serves two audiences.
- **Customers** (restaurant is down): WhatsApp/Call the *restaurant* → uses `restaurant.phone` (always shown, no new env).
- **Owner** (locked out, needs renewal): WhatsApp the *platform* → uses optional `NEXT_PUBLIC_PLATFORM_WHATSAPP` env; the link renders ONLY when that env is set, so clones without it stay clean (YAGNI, §10: no per-resto features).

- [ ] **Step 1: Add the links**

In `src/components/LicenseLock.tsx`, after the existing Call anchor (`<a href={`tel:${restaurant.phone}`}>Call {restaurant.phone}</a>`), add as siblings in the same container (match the Call link's styling weight):

```tsx
{/* customers: contact the restaurant */}
<a
  href={`https://wa.me/${restaurant.phone.replace(/\D/g, '')}`}
  target="_blank"
  rel="noopener noreferrer"
  className="text-green-400 underline underline-offset-4 hover:text-green-300"
>
  WhatsApp
</a>

{/* owner: renewal contact — renders only when platform number is configured */}
{process.env.NEXT_PUBLIC_PLATFORM_WHATSAPP && (
  <a
    href={`https://wa.me/${process.env.NEXT_PUBLIC_PLATFORM_WHATSAPP}?text=${encodeURIComponent(
      `Our subscription renewal (₹999/month) — please renew ${restaurant.name}.`
    )}`}
    target="_blank"
    rel="noopener noreferrer"
    className="text-green-400 underline underline-offset-4 hover:text-green-300"
  >
    Renew / Support
  </a>
)}
```

- [ ] **Step 2: Verify**

Run: `npm run build && npx vitest run src/tests/unit`
Expected: build passes, tests green. If a LicenseLock snapshot/test exists, update it to include the new link(s).

Manual: with a locked license and `NEXT_PUBLIC_PLATFORM_WHATSAPP` unset → Call + WhatsApp only. With it set → also "Renew / Support" with a prefilled ₹999 message.

### Task 1.6: Retire `/api/license` route ⚠️ CONSENT

**Files:**
- Delete: `src/app/api/license/route.ts` ⚠️ CONSENT — file deletion; this route leaks full license state and is superseded by `getPublicLicenseState()`. Get explicit user confirmation before `git rm`.
- Modify: `src/app/page.tsx:23-30` (home page still fetches the route — must switch first or the lock screen breaks)

- [ ] **Step 1: Switch home page to the server action**

In `src/app/page.tsx`:

1. Add import (top of file, with existing imports):

```tsx
import { getPublicLicenseState } from '@/app/actions/licenseActions';
```

2. Replace the `useEffect` at lines 23-30 (the one doing `fetch('/api/license')` and checking `d?.state === 'locked'`) with:

```tsx
useEffect(() => {
  let cancelled = false;
  getPublicLicenseState().then((d) => {
    if (!cancelled) setLocked(d.locked);
  });
  return () => {
    cancelled = true;
  };
}, []);
```

(The existing `const [locked, setLocked] = useState(false);` at :19 stays as-is; the early return `<LicenseLock />` at :45 stays as-is.)

- [ ] **Step 2: Verify no remaining consumers of the route**

Run: `rg -l "api/license" src/ electron/`
Expected: only matches inside this task's diff (i.e., none after the edit). If any other consumer appears, STOP and update it the same way before deleting.

- [ ] **Step 3: Verify build + tests**

Run: `npm run build && npx vitest run src/tests/unit`
Expected: all green.

- [ ] **Step 4: ⚠️ CONSENT — delete the route**

Ask the user: "Confirm deletion of `src/app/api/license/route.ts` (license state leak; replaced by `getPublicLicenseState`)."

After explicit confirmation:

```powershell
git rm src/app/api/license/route.ts
```

- [ ] **Step 5: Verify again after deletion**

Run: `npm run build && npm run test`
Expected: build + all 92+ test files green.

### Phase 1 commit

- [ ] **Step 1.7: Run full gate, then commit**

Run: `npm run lint && npm run build && npm run test`
Expected: all pass.

```powershell
git add -A
git commit -m "feat(license): enforce grace at login, lock checkout + createOrder, boolean-only public license state"
```

---

## Phase 2: Template drift removal

### Task 2.1: Electron tooltip from env

**Files:**
- Modify: `electron/main.js:234`

(Line :104 tray label is ALREADY env-driven — do not touch. Only :234 is hardcoded.)

- [ ] **Step 1: Fix the hardcoded tooltip**

In `electron/main.js`, near the top of the tooltip-building function (before line 234), add:

```js
const restoName = process.env.NEXT_PUBLIC_RESTO_NAME || 'Restaurant';
```

Replace line 234's two strings:

```js
// BEFORE:
// tooltip: `Goodrest — ${count} pending orders`
// label: 'Goodrest Owner Dashboard'

// AFTER:
tooltip: `${restoName} — ${count} pending orders`,
label: `${restoName} Owner Dashboard`,
```

(If `restoName` is already computed elsewhere in scope, reuse it instead of redeclaring.)

- [ ] **Step 2: Verify**

Run: `npm run build`
Expected: passes (electron/main.js is not part of the Next build; this is a syntax sanity check).

Manual (optional, requires electron env): launch electron with `NEXT_PUBLIC_RESTO_NAME=TestResto` — tooltip shows "TestResto — N pending orders".

### Task 2.2: Stale "Goodrest" strings → `restaurant.name`

**Files:**
- Modify: `src/components/CheckoutForm.tsx:112-113` (`staleBundleMessage`)
- Modify: `src/app/actions/orderActions.ts:113` (server error message)

- [ ] **Step 1: CheckoutForm**

In `src/components/CheckoutForm.tsx`, `staleBundleMessage()` at :112-113 currently returns a string containing `'A newer version of Goodrest is available'`. Replace the hardcoded name:

```ts
const staleBundleMessage = () =>
  `A newer version of ${restaurant.name} is available. Please refresh the page to update, then place your order again.`;
```

(Keep the surrounding punctuation/behavior identical; only substitute the name token. If the `restaurant` config import is missing in this file, add it — resolve the path with `rg --files src | rg "config/restaurant"` — do not guess.)

- [ ] **Step 2: orderActions server message**

In `src/app/actions/orderActions.ts` at :113, the validation/rejection message also hardcodes `Goodrest`. Add import at top (server file — path from `src/app/actions/`):

```ts
import { restaurant } from '../../../config/restaurant';
```

and replace the hardcoded `Goodrest` in that message with `${restaurant.name}`.

If the import path fails (`config/restaurant` not found at that location), run `rg --files src | rg "config/restaurant"` and use the correct relative path — do not guess further.

- [ ] **Step 3: Verify**

Run: `rg -n "Goodrest" src/components/CheckoutForm.tsx src/app/actions/orderActions.ts`
Expected: no matches.

Run: `npm run build && npx vitest run src/tests/unit`
Expected: green. If a test asserts the old literal "Goodrest" message, update the assertion to use `restaurant.name` from the config fixture.

### Task 2.3: Online-pay button conditional on Razorpay key; COD default (P1 decision 2b)

**Files:**
- Modify: `src/components/CheckoutForm.tsx` (pay button ~:894; COD button ~:908-924; 'Test Only' badge :921)

Accepted decision (option 2b): the online payment option renders ONLY when `NEXT_PUBLIC_RAZORPAY_KEY_ID` is set. COD is always present and is the default. COD is never gated on Razorpay SDK readiness. Preserve the existing check order (`locationConfirmed` before `lat`/`lng`).

- [ ] **Step 1: Add a module-level key check**

Near the top of `src/components/CheckoutForm.tsx` (module scope, outside the component):

```tsx
const RAZORPAY_KEY_ID = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
const ONLINE_PAY_ENABLED = Boolean(RAZORPAY_KEY_ID);
```

- [ ] **Step 2: Conditionally render the online-pay button**

Wrap the existing online pay button (~:894, currently `disabled={loading || items.length===0 || !formData.lat || !formData.lng || !isRazorpayReady}`) so it renders only when enabled. Keep the button's own `disabled` expression minus `!isRazorpayReady` only if `isRazorpayReady` is no longer referenced elsewhere — otherwise leave the disabled expression as-is; the gating requirement is the conditional RENDER:

```tsx
{ONLINE_PAY_ENABLED && (
  <button
    // ...existing online-pay button props/classes unchanged...
    disabled={loading || items.length===0 || !formData.lat || !formData.lng || !isRazorpayReady}
  >
    {/* ...existing label... */}
  </button>
)}
```

- [ ] **Step 3: Remove the "Test Only" COD badge + default payment method to COD**

In the COD button block (~:908-924), delete the badge span at :921 (the element rendering `Test Only`). The COD button itself stays, with its existing `disabled={loading || items.length===0 || !formData.lat || !formData.lng}` — no Razorpay condition may be added. If COD is rendered second, reorder so COD is the first/primary button.

Change the form default at :124 from `paymentMethod: 'online' as const` to `paymentMethod: 'cod' as const` (COD is the default method per the P1 decision). Then search the file for any other place that sets `paymentMethod` to `'online'` (effects, reset handlers, submit branching):

Run: `rg -n "paymentMethod" src/components/CheckoutForm.tsx`

Every remaining `'online'` assignment must be guarded so it only runs when `ONLINE_PAY_ENABLED` is true — when the key is unset, the method must never leave `'cod'`.

- [ ] **Step 4: Verify**

Run: `npx vitest run src/tests/unit`
Expected: green. Update any checkout test asserting the online button's unconditional presence: assert it does NOT render when `NEXT_PUBLIC_RAZORPAY_KEY_ID` is undefined and DOES render when set (`vi.stubEnv('NEXT_PUBLIC_RAZORPAY_KEY_ID', 'rzp_test_x')` + `vi.resetModules()` + dynamic import if the constant is module-level).

Manual: with key unset → only COD button, no badge. With `rzp_test_...` set → both buttons.

### Task 2.4: Neutralize `.env.example` + add `ELECTRON_SERVER_URL` + E2E_MODE warning

**Files:**
- Modify: `.env.example` (55 lines; real brand values at :33-50)

- [ ] **Step 1: Replace brand values with placeholders**

Edit the value side only — keys and comments stay:

```ini
NEXT_PUBLIC_RESTO_NAME=<RESTO-NAME>
NEXT_PUBLIC_RESTO_CITY=<RESTO-CITY>
NEXT_PUBLIC_RESTO_PHONE=<RESTO-PHONE-E164>
RESTO_LAT=<RESTO-LAT>
RESTO_LNG=<RESTO-LNG>
ALLOWED_ORIGINS=<DEPLOY-DOMAIN>.vercel.app
CAPACITOR_APP_ID=com.<brand>.rider
CAPACITOR_SERVER_URL=https://<DEPLOY-DOMAIN>.vercel.app
```

Neutralize EVERY other occurrence of `goodrest`, `Goodrest`, `com.goodrest`, or `goodrest-claude.vercel.app` in the file the same way. Run `rg -in "goodrest|gaya" .env.example` afterwards — expected: no matches.

- [ ] **Step 2: Add missing `ELECTRON_SERVER_URL` + optional platform WhatsApp**

In the Electron/desktop section of `.env.example`, add:

```ini
# Owner dashboard desktop shell: URL the Electron app loads (validated at startup)
ELECTRON_SERVER_URL=http://localhost:3000
```

In the license section, add (leave empty by default — the lock-screen "Renew / Support" link renders only when set):

```ini
# Platform owner WhatsApp (E.164 digits, no +) shown on the license lock screen for renewal contact
NEXT_PUBLIC_PLATFORM_WHATSAPP=
```

- [ ] **Step 3: E2E_MODE warning**

At the existing `E2E_MODE=false` line (~:22), add a comment directly above:

```ini
# WARNING: E2E_MODE bypasses safety checks for test runs. NEVER set true outside local test environments.
E2E_MODE=false
```

- [ ] **Step 4: Verify**

Run: `rg -in "goodrest|gaya" .env.example`
Expected: no matches.

Run: `npm run build`
Expected: passes (env example is not loaded by build).

### Task 2.5: DEPLOY-CHECKLIST additions

**Files:**
- Modify: `docs/DEPLOY-CHECKLIST.md`

- [ ] **Step 1: Append a "Per-restaurant clone checklist" section**

Append to the end of `docs/DEPLOY-CHECKLIST.md`:

```markdown
## Per-Restaurant Clone Checklist (before restaurant #N goes live)

### Identity
- [ ] Set all `NEXT_PUBLIC_RESTO_*` + `RESTO_LAT/LNG` envs from the clone intake sheet
- [ ] Rename `android/app/src/main/res/values/strings.xml` → `app_name` to "<RESTO-NAME> Rider" BEFORE building the APK (per-APK rename; the repo default stays "Goodrest Rider" — do not commit per-restaurant values)
- [ ] Electron builder identity lives in `package.json` → `build.appId` (`com.goodrest.dashboard`) + `build.productName` (`Goodrest Dashboard`): edit per-clone at build time, same rule — do not commit per-restaurant values
- [ ] Build + install the APK; confirm the app label and login screen show the restaurant name

### Pricing
- [ ] Set `DELIVERY_FEE_UPTO_2KM/3KM/5KM`, `AFTER_5KM_BASE`, `AFTER_5KM_PER_KM`, `DEAD_MILES_PER_KM`, `BONUS_6_ORDERS`, `BONUS_10_ORDERS` envs (defaults live in `src/lib/pricing.ts`; unset = current standard fees)
- [ ] Subscription is flat ₹999/month, manual renewal — no trial, no auto-billing. Record the renewal date in the tracker.

### Payments
- [ ] COD test order end-to-end on the live deployment (day-one requirement)
- [ ] If online payments: complete ONE ₹1 Razorpay test transaction before enabling online pay for real orders

### License
- [ ] Restaurant row exists in the central license DB with `plan_expiry` + `active`
- [ ] Run the lock/unlock drill (docs/superpowers/drills/) and record the report link

### Tracker columns (operator sheet — one row per restaurant)
- [ ] page link | owner dashboard link | expiry date | payment status | owner phone | online-payments pending (Y/N)
```

- [ ] **Step 2: Verify**

Run: `rg -n "Per-Restaurant Clone Checklist" docs/DEPLOY-CHECKLIST.md`
Expected: 1 match.

### Task 2.6: Mark cart-storage-key spec line outdated (NO code change)

**Files:**
- Modify: `docs/superpowers/specs/2026-09-12-multi-restaurant-template-design.md:51`
- Modify: `docs/superpowers/goals/goal-01-identity.md:38`

- [ ] **Step 1: Annotate both lines**

On each of the two lines that specify a name-derived cart storage key, append this exact note (do not delete the original text — strike it through):

```markdown
~~<original line text>~~ **OUTDATED (2026-09-14):** fixed key `goodrest_cart_v2` is a deliberate decision — per-origin storage + per-clone deploys make name-derivation unnecessary; ~10 tests pin this key. No code change.
```

- [ ] **Step 2: Verify**

Run: `rg -n "OUTDATED \(2026-09-14\)" docs/superpowers/specs/2026-09-12-multi-restaurant-template-design.md docs/superpowers/goals/goal-01-identity.md`
Expected: 2 matches.

Run: `npx vitest run src/tests/unit/hooks` (or the cart test path — `rg -l "goodrest_cart_v2" src/tests` to find it)
Expected: cart tests still green, untouched.

### Phase 2 commit

- [ ] **Step 2.7: Full gate + commit**

Run: `npm run lint && npm run build && npm run test`
Expected: all pass.

```powershell
git add -A
git commit -m "chore(template): remove Goodrest drift — env-driven electron tooltip, neutral .env.example, clone checklist"
```

---

## Phase 3: Env-driven pricing constants

### Task 3.1: `pricing.ts` constants from env

**Files:**
- Modify: `src/lib/pricing.ts:2-17`
- Test: `src/tests/unit/lib/pricing.test.ts` (extend; create if missing)

Export names and shapes stay EXACTLY the same (importers must not change). Invalid/unset env → current hardcoded default; invalid values → default + `logger.warn`.

- [ ] **Step 1: Write the failing tests**

In `src/tests/unit/lib/pricing.test.ts`, add:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { logger } from '@/lib/logger';
import * as pricing from '@/lib/pricing';

const ORIGINAL_ENV = { ...process.env };

describe('pricing env configuration', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('falls back to current defaults when env is unset', async () => {
    delete process.env.DELIVERY_FEE_UPTO_2KM;
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.DELIVERY_FEE_SLABS).toEqual({ UPTO_2KM: 30, UPTO_3KM: 35, UPTO_5KM: 45 });
    expect(mod.AFTER_5KM_BASE).toBe(15);
    expect(mod.AFTER_5KM_PER_KM).toBe(7);
    expect(mod.DEAD_MILES_PER_KM).toBe(2);
    expect(mod.BONUS_6_ORDERS).toBe(100);
    expect(mod.BONUS_10_ORDERS).toBe(200);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reads overrides from env', async () => {
    process.env.DELIVERY_FEE_UPTO_2KM = '40';
    process.env.BONUS_6_ORDERS = '150';
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.DELIVERY_FEE_SLABS.UPTO_2KM).toBe(40);
    expect(mod.BONUS_6_ORDERS).toBe(150);
  });

  it('warns and uses default for invalid env values', async () => {
    process.env.AFTER_5KM_BASE = 'not-a-number';
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.AFTER_5KM_BASE).toBe(15);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('AFTER_5KM_BASE'),
    );
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/tests/unit/lib/pricing.test.ts`
Expected: FAIL — env override case fails (values are hardcoded); possibly the logger-warn case too.

- [ ] **Step 3: Implement**

In `src/lib/pricing.ts`, replace lines 2-17 with:

```ts
import { logger } from '@/lib/logger';

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed < 0) {
    logger.warn(
      `[pricing] invalid ${name}="${raw}", falling back to default ${fallback}`,
    );
    return fallback;
  }
  return parsed;
}

export const DELIVERY_FEE_SLABS = {
  UPTO_2KM: envInt('DELIVERY_FEE_UPTO_2KM', 30),
  UPTO_3KM: envInt('DELIVERY_FEE_UPTO_3KM', 35),
  UPTO_5KM: envInt('DELIVERY_FEE_UPTO_5KM', 45),
} as const;
export const AFTER_5KM_BASE = envInt('AFTER_5KM_BASE', 15);
export const AFTER_5KM_PER_KM = envInt('AFTER_5KM_PER_KM', 7);
export const DEAD_MILES_PER_KM = envInt('DEAD_MILES_PER_KM', 2);
export const BONUS_6_ORDERS = envInt('BONUS_6_ORDERS', 100);
export const BONUS_10_ORDERS = envInt('BONUS_10_ORDERS', 200);
```

Keep everything below line 17 (fee/bonus calculation functions) untouched. If `logger` was already imported in this file, do not duplicate the import.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/tests/unit/lib/pricing.test.ts`
Expected: PASS.

- [ ] **Step 5: Full regression — pricing is used by order totals**

Run: `npx vitest run src/tests/unit`
Expected: all green (export names/shapes unchanged → no importer churn).

### Phase 3 commit

- [ ] **Step 3.2: Full gate + commit**

Run: `npm run lint && npm run build && npm run test`
Expected: all pass.

```powershell
git add -A
git commit -m "feat(pricing): source fee/bonus constants from env with current defaults"
```

---

## Phase 4: Cleanup

### Task 4.1: Delete 9 unused hero PNGs ⚠️ CONSENT REQUIRED

**Files:**
- Delete (9 files, ALL require explicit user consent — list shown first):
  - `public/hero-bg-abstract.png`
  - `public/hero-bg-ambient.png`
  - `public/hero-bg.png`
  - `public/hero-dish-final-authentic.png`
  - `public/hero-dish-transparent.png`
  - `public/hero-dish-user-final.png`
  - `public/hero-dish.png`
  - `public/hero-feast-bg.png`
  - `public/hero-feast-v2.png`
- KEEP: `public/hero-dish-isolated-pure.png` (used at `src/components/Hero.tsx:154`)

- [ ] **Step 1: Re-verify usage before asking**

Run: `rg -l "hero-bg-abstract|hero-bg-ambient|hero-bg\.png|hero-dish-final-authentic|hero-dish-transparent|hero-dish-user-final|hero-dish\.png|hero-feast-bg|hero-feast-v2" src/ electron/`
Expected: no matches. If ANY match appears, remove that file from the deletion list.

- [ ] **Step 2: Present the list and get consent**

Show the user the 9 filenames above and ask: "Confirm deletion of these 9 unused hero images? `hero-dish-isolated-pure.png` is kept."

- [ ] **Step 3: Delete after explicit confirmation**

```powershell
git rm public/hero-bg-abstract.png public/hero-bg-ambient.png public/hero-bg.png public/hero-dish-final-authentic.png public/hero-dish-transparent.png public/hero-dish-user-final.png public/hero-dish.png public/hero-feast-bg.png public/hero-feast-v2.png
```

- [ ] **Step 4: Verify**

Run: `npm run build && npx vitest run src/tests/unit`
Expected: green. `public/hero-dish-isolated-pure.png` still present (`Test-Path public/hero-dish-isolated-pure.png` → True).

### Task 4.2: Domain placeholders in live docs

**Files:**
- Modify: `docs/VERCEL-DEPLOY-REPORT.md`
- Modify: `docs/superpowers/goals/goal-02-origins.md`

(Historical specs/plans keep their original text — do NOT edit historical records.)

- [ ] **Step 1: Replace live-domain references**

In both files, replace every occurrence of `goodrest-claude.vercel.app` with `<DEPLOY-DOMAIN>.vercel.app`.

Run: `rg -n "goodrest-claude.vercel.app" docs/`
Expected: matches only in historical spec/plan files (leave those). The two files above must show none.

- [ ] **Step 2: Verify + commit phase**

Run: `npm run lint && npm run build && npm run test`
Expected: all pass.

```powershell
git add -A
git commit -m "chore(cleanup): remove unused hero images, placeholder live-doc domains"
```

---

## Phase 5: Acceptance drill (Goal-07 scenarios + locked createOrder) + recorded report

### Task 5.1: Run the 8-scenario license + template drill against local Supabase

**Files:**
- Create: `docs/superpowers/drills/2026-09-14-license-drill.md` (adjust date to execution day)

Prerequisites: local Supabase running (`npx supabase start` or the project's standard local stack), central license DB reachable (local Supabase acting as central for the drill — point `NEXT_PUBLIC_LICENSE_URL` at it, with `NEXT_PUBLIC_RESTO_ID` + `NEXT_PUBLIC_LICENSE_ANON_KEY` set), dev server on `http://localhost:3000`.

- [ ] **Step 5.1.0: Cache discipline (REQUIRED between every scenario)**

`getLicenseState()` caches for 6h (`CACHE_TTL_MS` in `src/lib/license.ts`). After EVERY central-DB change below, restart the dev server (or call `resetLicenseCache()`) before observing behavior — otherwise the previous scenario's cached state masks the change and the drill result is invalid. Record the restart in the report per scenario.

Seed values (from `evaluateState`: missing row → `locked`; boundary is inclusive `>=`, so stay clear of exact day boundaries):
- locked: `active=false` (any expiry) OR `plan_expiry` = 10 days ago
- grace: `active=true`, `plan_expiry` = 1 day ago

For each scenario, record in the report: timestamp, license DB row values (`plan_expiry`, `active`), cache reset confirmation, observed behavior, PASS/FAIL.

- [ ] **Scenario 1 — active:** central row `active=true`, `plan_expiry=tomorrow`. Expect: owner login succeeds; storefront + checkout work.
- [ ] **Scenario 2 — grace:** `active=true`, `plan_expiry=3 days ago`. Expect: owner login BLOCKED with renewal message (Task 1.1); customer storefront + checkout + COD order still work (grace semantics).
- [ ] **Scenario 3 — locked:** `active=false` (or expiry > 3 days past). Expect: owner login blocked; home page shows `<LicenseLock />` with Call + WhatsApp links (Task 1.5); `/checkout` also shows the lock screen (Task 1.3).
- [ ] **Scenario 4 — unconfigured:** no central env configured. Expect: everything works (fail-open, `locked:false`).
- [ ] **Scenario 5 — central unreachable:** point central URL at a dead port. Expect: login succeeds (fail-open) + `[license]` error in server logs; storefront unaffected.
- [ ] **Scenario 6 — locked + direct createOrder (integration test, live Supabase):** server actions cannot be curled, so this scenario runs as a real integration test with NO license mocks. Create `src/tests/integration/license/locked-createorder.drill.test.ts` (default `vitest run` excludes `src/tests/integration/**` per `vitest.config.ts:15`, so `npm run test` stays hermetic; run it explicitly):

```ts
// NO vi.mock('@/lib/license') — real getLicenseState against local central DB.
// Seed central `restaurants` row for NEXT_PUBLIC_RESTO_ID before each case
// (see src/tests/integration/cod/ for Supabase fixture patterns).
describe('locked createOrder gate (live license drill)', () => {
  it('rejects COD createOrder when central row is locked', async () => {
    await seedCentralRow({ active: false, plan_expiry: tenDaysAgo() });
    resetLicenseCache();
    const result = await createOrder(validCodInput); // reuse cod/ fixture builder
    expect(result.success).toBe(false);
  });

  it('accepts COD createOrder during grace', async () => {
    await seedCentralRow({ active: true, plan_expiry: yesterday() });
    resetLicenseCache();
    const result = await createOrder(validCodInput);
    expect(result.success).toBe(true);
  });
});
```

Run: `npx vitest run --config vitest.integration.config.ts src/tests/integration/license/` (equiv. `npm run test:integration` scoped to this dir)
Expected: PASS with local Supabase up and the restaurant schema (menu/order tables) migrated. This file is a KEEPER — it becomes permanent regression cover for the gate; record its output in the drill report. The mocked unit tests from Task 1.4 remain the fast-path cover.

- [ ] **Scenario 7 — row missing / ID typo (template-safety check):** clear the central `restaurants` row for `NEXT_PUBLIC_RESTO_ID` (or set the ID to a non-existent value), reset the cache, restart. Expect: owner login BLOCKED and storefront LOCKED — fail-CLOSED on unknown identity. Rationale: fail-open exists ONLY for "central unreachable"; an unverified restaurant identity must never be able to trade. This is the most likely real-world clone mistake on onboarding day (missing central row) — it must fail loudly, not silently. Restore the row afterwards and record in the report.

- [ ] **Scenario 8 — template-safety sweep (one-clone test):** the drill doubles as the first rehearsal of onboarding a NEW restaurant from this template. With `NEXT_PUBLIC_RESTO_NAME`/`NEXT_PUBLIC_RESTO_PHONE`/coords changed to a fake restaurant ("Test Dhaba"), verify: storefront header shows "Test Dhaba"; checkout stale-bundle message says "Test Dhaba" (Task 2.2); electron tooltip says "Test Dhaba — N pending orders" (Task 2.1); no "Goodrest" appears anywhere customer-visible (`rg -in "goodrest" .env.example src/components/CheckoutForm.tsx src/app/actions/orderActions.ts electron/main.js` → no matches). This proves the template's promise: change the envs, get a new restaurant.

- [ ] **Step 5.1.1: Write the drill report file**

`docs/superpowers/drills/2026-09-14-license-drill.md` — for each scenario: setup (DB values / env), steps performed, observed result, PASS/FAIL, plus a final section:

```markdown
## Gate Results
- lint: <command + PASS/FAIL>
- build: <command + PASS/FAIL>
- test: <files / tests counts + PASS/FAIL>
- git status: clean after phase commits
```

- [ ] **Step 5.1.2: Final full gate**

Run: `npm run lint && npm run build && npm run test`
Expected: lint clean, build passes, 92+ test files / 1154+ tests green, zero regressions.

- [ ] **Step 5.1.3: Commit**

```powershell
git add -A
git commit -m "docs(drill): recorded 8-scenario license + template acceptance drill + final gate results"
```

---

## Done Definition (all must hold)

1. All 8 scenarios PASS in the recorded drill report — including scenario 7 (fail-closed on missing row) and scenario 8 (one-clone "Test Dhaba" template sweep).
2. `npm run lint && npm run build && npm run test` green on the final commit.
3. `rg -in "goodrest" .env.example` → no matches; `rg -n "api/license" src/` → no matches; customer-visible surfaces (CheckoutForm, orderActions messages, electron tooltip) free of hardcoded "Goodrest".
4. Both ⚠️ CONSENT deletions (route.ts, 9 PNGs) have explicit user confirmation on record in this session.
5. One commit per phase (6 commits total incl. baseline/plan).
6. onboarding §10 anti-scope untouched: no signup flow, no auto-billing, no custom domains, no per-restaurant features added.
7. Template promise holds: a fresh clone needs ONLY env changes + APK rename to onboard a new restaurant (proven by scenario 8).
