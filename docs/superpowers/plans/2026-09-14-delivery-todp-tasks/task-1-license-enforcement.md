# TASK 1: License enforcement (grace, checkout, createOrder, boolean API)

> **Goal workflow task file.** Execute independently. Source plan: `../2026-09-14-delivery-todp-implementation.md` (context/reference only — this file is self-contained).

**Objective:** Close all license enforcement gaps: block grace at login, boolean-only public license state (new `licenseActions.ts`), checkout lock check, locked-rejection in `createOrder` (defense-in-depth), dual WhatsApp links on the lock screen, retire the state-leaking `/api/license` route.

**Prerequisite:** Task 0 complete (git initialized, green baseline committed).

**Verification criteria (ALL must hold to mark this task complete):**
1. New test file `src/tests/unit/actions/licenseActions.test.ts` passes (6 tests: locked:true, grace:false, active:false, unconfigured:false, throw→fail-open, boolean-only shape).
2. `src/tests/unit/actions/authActions.test.ts` includes a grace-blocks-login test and it passes.
3. `src/tests/unit/actions/orderActions.test.ts` includes locked-rejection / grace-allows / throw-fails-open tests and they pass.
4. Full suite green: `npx vitest run src/tests/unit` — zero regressions vs baseline (1154+ tests).
5. `rg -n "api/license" src/` → no matches (route deleted AND no consumers).
6. `rg -n "'locked'" src/app/actions/authActions.ts` → the gate matches `locked' || license.state === 'grace'` (read the file to confirm both states blocked).
7. `rg -n "Goodrest" src/app/api/` → no matches (route gone).
8. `git status` clean after the Phase 1 commit; exactly ONE new commit on top of Task 0's.
9. ⚠️ CONSENT on record: route deletion (`git rm src/app/api/license/route.ts`) happened only after explicit user confirmation IN THIS SESSION — if no confirmation, leave the route and report the task as PARTIAL.

**Evidence to record:**
- vitest summary lines for the 3 touched test files + full unit run
- Output of the `rg` commands above
- `git log --oneline -3`
- User's consent message (quote it) for the route deletion

---
## Phase 1: License enforcement (grace, checkout, createOrder, boolean API)

### Task 1.1: Block `grace` state at login

**Files:**
- Modify: `src/app/actions/authActions.ts:58-62`
- Test: `src/tests/unit/actions/authActions.test.ts` (extend)

Current code only rejects `locked`; a restaurant in 3-day grace must also have its owner/admin dashboard locked (customers keep ordering â€” do NOT touch storefront here).

- [ ] **Step 1: Write the failing test**

In `src/tests/unit/actions/authActions.test.ts`, add (the file's `login` takes a plain password string â€” `login(ACTUAL_PASSWORD)` â€” and the password check runs BEFORE the license gate, so the grace test must use the correct password):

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

(`checkLicense` returns `{ state, message? }`; the mock provides only `state`, so the fallback error `'Plan expired or deactivated. Contact support to renew.'` applies â€” hence `toContain('renew')`, not `'renewal'`.)

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/actions/authActions.test.ts`
Expected: FAIL â€” new test errors because grace currently passes through.

- [ ] **Step 3: Implement â€” one-line condition change**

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

### Task 1.2: Create `licenseActions.ts` â€” boolean-only public state

**Files:**
- Create: `src/app/actions/licenseActions.ts`
- Test: `src/tests/unit/actions/licenseActions.test.ts` (new)

Why: `/api/license/route.ts` currently leaks the full license state (`active`/`expiry`) publicly. The storefront only needs a boolean. The caching + fail-open semantics already live in `getLicenseState()` in `src/lib/license.ts` (6h TTL) â€” this action is a thin, non-leaking wrapper.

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
Expected: FAIL â€” module `@/app/actions/licenseActions` does not exist.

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
Expected: checkout renders normally (license unconfigured/active â†’ `locked:false`).

### Task 1.4: Locked rejection in `createOrder` (defense-in-depth)

**Files:**
- Modify: `src/app/actions/orderActions.ts` (`createOrder` at :71; gate inserted after input validation ends at :95, before rate limiting at :97)
- Test: `src/tests/unit/actions/orderActions.test.ts` (extend)

Why: the UI lock check is client-side; a locked restaurant must also have direct `createOrder` calls rejected server-side. Placement AFTER validation and BEFORE rate-limiting means rejected requests don't consume the phone's rate-limit budget. Only `state === 'locked'` rejects â€” `grace` and any fetch failure (fail-open) must NOT affect COD or grace ordering.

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
Expected: FAIL â€” locked case currently succeeds; no gate exists.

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

(Keep the exact `{ success, error }` shape used by the file's other rejection returns; if its success literal type needs `as const` to satisfy TS, keep it â€” strict mode, no `any`.)

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/tests/unit/actions/orderActions.test.ts`
Expected: PASS (locked rejects; grace + fail-open proceed; all pre-existing cases green).

- [ ] **Step 5: Full unit regression**

Run: `npx vitest run src/tests/unit`
Expected: all green.

### Task 1.5: LicenseLock â€” customer WhatsApp + optional platform renewal link

**Files:**
- Modify: `src/components/LicenseLock.tsx` (22 lines)

Design decision (template-for-any-resto): the lock screen serves two audiences.
- **Customers** (restaurant is down): WhatsApp/Call the *restaurant* â†’ uses `restaurant.phone` (always shown, no new env).
- **Owner** (locked out, needs renewal): WhatsApp the *platform* â†’ uses optional `NEXT_PUBLIC_PLATFORM_WHATSAPP` env; the link renders ONLY when that env is set, so clones without it stay clean (YAGNI, Â§10: no per-resto features).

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

{/* owner: renewal contact â€” renders only when platform number is configured */}
{process.env.NEXT_PUBLIC_PLATFORM_WHATSAPP && (
  <a
    href={`https://wa.me/${process.env.NEXT_PUBLIC_PLATFORM_WHATSAPP}?text=${encodeURIComponent(
      `Our subscription renewal (â‚¹999/month) â€” please renew ${restaurant.name}.`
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

Manual: with a locked license and `NEXT_PUBLIC_PLATFORM_WHATSAPP` unset â†’ Call + WhatsApp only. With it set â†’ also "Renew / Support" with a prefilled â‚¹999 message.

### Task 1.6: Retire `/api/license` route âš ï¸ CONSENT

**Files:**
- Delete: `src/app/api/license/route.ts` âš ï¸ CONSENT â€” file deletion; this route leaks full license state and is superseded by `getPublicLicenseState()`. Get explicit user confirmation before `git rm`.
- Modify: `src/app/page.tsx:23-30` (home page still fetches the route â€” must switch first or the lock screen breaks)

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

- [ ] **Step 4: âš ï¸ CONSENT â€” delete the route**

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


