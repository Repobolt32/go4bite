# Tracker Map Tap-to-Load (Maps Cost Fix) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Commit policy for this repo:** `AGENTS.md` forbids committing unless the user explicitly asks. Every "Commit" step below is therefore **approval-gated** — do not run `git commit` until the user says so.

**Goal:** Stop billing a Dynamic Maps load on every tracking-page open — the map mounts only after the customer taps "Show Live Map", then stays mounted for the page session.

**Architecture:** One boolean latch (`mapRevealed`) inside `OrderTracker`. It gates the `LiveRiderMap` render (and the recenter button) inside the existing `mapLayerContent` background layer, and adds a "Show Live Map" button in its place. No changes to `LiveRiderMap`, the tracking page, server actions, or DB. No new files in `src/`.

**Tech Stack:** React client component (`'use client'`), `next/dynamic` (already in place), Vitest + Testing Library (jsdom), Playwright E2E against the dev server with a seeded Supabase order.

---

## Motivation (verified Nov 2026)

- Google bills Dynamic Maps per map load. India pricing: 70,000 free loads/month, then $2.10/1k [verified: developers.google.com/maps/billing-and-pricing/pricing-india, updated 2026-10-16].
- Current code renders `LiveRiderMap` unconditionally on every tracker open (`OrderTracker.tsx:385-396`, condition is only `canRenderMap` at `:362`). At 900 orders/day with 3-4 tracker opens per order, that is 108-135k loads/month → **$80-137/month** in Maps charges alone.
- Post-fix: 1 checkout load (returning customers) + at most 1 tapped tracker load per order → ≤54k/month → **under the 70k cap → $0 marginal**.
- Google's own optimization guide prescribes exactly this: "waiting for the end user to perform an action (such as on-click) to initiate the API request, then using the results to load a map" [verified: developers.google.com/maps/billing-and-pricing/optimization-guide, updated 2026-11-03].

## Out of scope (explicit)

- CheckoutForm's mount-time map auto-load (`CheckoutForm.tsx:331`): returning customers legitimately need the pin map; 1 load/order stays within the post-fix budget.
- `MapPinPicker` admin/onboarding loads (low frequency, owner-initiated).
- Server Routes-call reduction (`quoteOrder` etc.) — Routes Essentials stays under the India cap post-tracker-fix at ≤3 calls/order; separate concern.
- Persisting the tap across page loads (sessionStorage) — **rejected**: re-bills on every revisit without engagement.
- Static Maps thumbnail placeholder — **rejected**: new billable SKU + new API enablement; a plain button communicates enough.
- IntersectionObserver auto-reveal — **rejected**: the map is a full-screen background layer, effectively always "in view"; a tap is the only honest engagement signal.

---

## Verified context (read before starting)

All line numbers verified in the working tree at HEAD `eeeb64c`.

**`src/components/OrderTracker.tsx`** (925 lines, `'use client'`):
- `LiveRiderMap` is a `next/dynamic` import, ssr:false — `:10`. The `Map` icon is already imported from lucide — `:6`.
- Props: `orderLat`/`orderLng` (`:101-102`), `routePolyline` (`:100`), `riderLocationProp?: { lat: number; lng: number } | null` (`:121`), `mapPortalNode?: HTMLElement | null` (`:124`), `onCancel` (`:125`).
- State block `:135-143`; anchor: `const [recenterCount, setRecenterCount] = useState(0);` at `:143`.
- `canRenderMap = orderLat != null && orderLng != null` — `:362`.
- `mapLayerContent` (`:368-427`) renders into the page's fixed background layer:
  - Floating Cancel button `:370-384` (condition `canRenderMap && onCancel && CANCELLABLE_STATUSES.includes(status) && !showCancelConfirm`) — **must stay reachable pre-tap**.
  - LiveRiderMap block `:385-396`: `{canRenderMap && (<div className="absolute inset-0 pointer-events-auto"><LiveRiderMap …/></div>)}`.
  - Recenter button `:397-406`: condition `{riderLocation && canRenderMap && (`, has `title="Recenter Map"`.
  - Fix-age chip `:407-415`; "Waiting for rider location..." chip `:416-419`; "Rider location unavailable" chip `:421-425`. Chips stay visible pre-tap (status info, no cost).
- Cancelled branch `:436` swaps out the entire non-cancelled render, so `mapLayerContent` (gate button included) never renders for cancelled orders — this is already correct and must be preserved.
- Portal render `:625-631`: `mapPortalNode === undefined` → standalone 300px div (unit tests); truthy → `createPortal`; `null` → skip one frame.

**`src/components/LiveRiderMap.tsx`**: mount-only effect `:82-132` calls `loadGoogleMaps(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || '')` at `:84`; container carries `data-testid="live-rider-map"` (`:238`). Prop changes mutate in place — the component never remounts on status/prop changes.

**`src/lib/googleMapsLoader.ts`**: injects the `<script src="https://maps.googleapis.com/maps/api/js?key=…">` even when the key is empty (`:6-14`) — so the E2E network assertion below works in a keyless e2e environment; a request to `maps.googleapis.com` fires exactly once per page load thanks to the `pending` promise dedupe.

**`src/app/track/order/[id]/page.tsx`**: background node `#tracker-map-bg` (`:225-230`), passes `mapPortalNode={bgPortalNode}` (`:289`). No changes needed here.

**E2E clickability precedent**: the smoke spec `src/tests/e2e/cod-cancel-window.spec.ts:104-144` successfully clicks `floating-cancel-button`, which lives in the exact same background layer — so a Playwright click on the gate button in that layer is proven workable.

**Existing tests that assert the current unconditional render and will go RED** (fixed in Task 2):
- `src/tests/unit/components/OrderTracker.realtime.test.tsx:66` — `expect(await screen.findByTestId('live-rider-map')).toBeTruthy();` (imports `render, screen` only — `fireEvent` must be added to the import at line 2).
- `src/tests/unit/components/adversarial-bug064-tracker.test.tsx:79` — `expect(screen.getByTestId('mock-live-rider-map')).toBeDefined();` inside the fake-timers test "ignores a malformed serverNow…" (imports `render, screen, act` — add `fireEvent`).
- `src/tests/unit/components/OrderTracker.vc3-malformed-ts.test.tsx:166` — same assertion/testid (add `fireEvent` to the import at line 2).

**E2E specs that assert the map and need a tap inserted** (fixed in Task 6):
- `src/tests/e2e/p2-tracker-session.spec.ts:129` — `await expect(page.getByTestId('live-rider-map')).toBeVisible({ timeout: 20000 });`
- `src/tests/e2e/w2-w5-manual-verification.spec.ts:280` — same assertion in the "W3 regression: non-Rapido OFD keeps map + Call Rider" test.

**Smoke gate is NOT affected**: `playwright.smoke.config.ts:22-29` lists 6 specs; none assert the tracker map (grep-verified: only p2 and w2-w5 match `live-rider-map` in `src/tests/e2e`).

**House unit-test conventions** (copy from `src/tests/unit/OrderTracker.test.tsx:6-34`): `vi.hoisted` mock bag; `vi.mock` for `@/lib/supabase`, `@/lib/distance`, `@/app/actions/trackActions`, `@/components/LiveRiderMap`, `framer-motion`.

---

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `src/components/OrderTracker.tsx` | Modify | `mapRevealed` latch; gate button; gated map + recenter conditions |
| `src/tests/unit/components/OrderTracker.mapGate.test.tsx` | Create | Gate unit tests (GATE-1…GATE-8), mocked-ideal-behavior |
| `src/tests/unit/components/OrderTracker.realtime.test.tsx` | Modify | Tap before map assertion (:66) |
| `src/tests/unit/components/adversarial-bug064-tracker.test.tsx` | Modify | Tap before map assertion (:79) |
| `src/tests/unit/components/OrderTracker.vc3-malformed-ts.test.tsx` | Modify | Tap before map assertion (:166) |
| `src/tests/e2e/tracker-map-gate.spec.ts` | Create | Real-world network-level verification (0 requests pre-tap) |
| `src/tests/e2e/p2-tracker-session.spec.ts` | Modify | Tap before :129 assertion |
| `src/tests/e2e/w2-w5-manual-verification.spec.ts` | Modify | Tap before :280 assertion |

---

### Task 1: Gate the map render behind a reveal latch (two RED→GREEN cycles)

**Files:**
- Create: `src/tests/unit/components/OrderTracker.mapGate.test.tsx`
- Modify: `src/components/OrderTracker.tsx` (state near `:143`; render conditions `:385`, `:397`)

- [ ] **Step 1: Create the test file with GATE-1 (absence before tap)**

Create `src/tests/unit/components/OrderTracker.mapGate.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import OrderTracker from '@/components/OrderTracker';

const mocks = vi.hoisted(() => ({
  mockChannel: vi.fn(),
  mockRemoveChannel: vi.fn(),
  mockGetRiderLocationForOrder: vi.fn().mockResolvedValue(null),
  mapMounts: 0,
  mapProps: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/lib/supabase', () => ({
  supabase: { channel: mocks.mockChannel, removeChannel: mocks.mockRemoveChannel },
}));

vi.mock('@/lib/distance', () => ({
  calculateETA: vi.fn().mockReturnValue(15),
}));

vi.mock('@/app/actions/trackActions', () => ({
  getRiderLocationForOrder: mocks.mockGetRiderLocationForOrder,
}));

vi.mock('@/components/LiveRiderMap', async () => {
  const React = await import('react');
  return {
    default: (props: Record<string, unknown>) => {
      React.useEffect(() => {
        mocks.mapMounts += 1;
      }, []);
      mocks.mapProps.push(props);
      return React.createElement('div', { 'data-testid': 'live-rider-map' });
    },
  };
});

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLProps<HTMLDivElement>) => <div {...props}>{children}</div>,
    button: ({ children, ...props }: React.HTMLProps<HTMLButtonElement>) => <button {...props}>{children}</button>,
    span: ({ children, ...props }: React.HTMLProps<HTMLSpanElement>) => <span {...props}>{children}</span>,
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe('OrderTracker — map tap-to-load gate (cost fix)', () => {
  beforeEach(() => {
    mocks.mockChannel.mockReturnValue({ on: vi.fn().mockReturnThis(), subscribe: vi.fn() });
    mocks.mapMounts = 0;
    mocks.mapProps.length = 0;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('GATE-1: does not mount the live map before the customer taps', () => {
    render(
      <OrderTracker
        orderId="order-1"
        initialStatus="preparing"
        orderLat={24.8}
        orderLng={85.02}
        disableInternalPolling
      />
    );

    expect(screen.queryByTestId('live-rider-map')).toBeNull();
    expect(mocks.mapMounts).toBe(0);
  });
});
```

The `LiveRiderMap` mock records each **mount** (a mount = one billable Maps script load) and each props snapshot — that is how the tests observe the ideal billing behavior through the public interface.

- [ ] **Step 2: Run GATE-1 and verify it fails**

Run: `npx vitest run src/tests/unit/components/OrderTracker.mapGate.test.tsx`
Expected: FAIL — `live-rider-map` is found (current code renders it unconditionally).

- [ ] **Step 3: Implement the latch and the render condition**

In `src/components/OrderTracker.tsx`, immediately after line 143 (`const [recenterCount, setRecenterCount] = useState(0);`), add:

```tsx
const [mapRevealed, setMapRevealed] = useState(false);
```

Change line 385 from `{canRenderMap && (` to:

```tsx
{canRenderMap && mapRevealed && (
```

(Leave the `LiveRiderMap` props at `:387-394` untouched.)

- [ ] **Step 4: Run GATE-1 and verify it passes**

Run: `npx vitest run src/tests/unit/components/OrderTracker.mapGate.test.tsx`
Expected: PASS.

- [ ] **Step 5: Add GATE-2 (tap reveals map) and verify it fails**

Append inside the same `describe`:

```tsx
it('GATE-2: tapping Show Live Map reveals the map exactly once and removes the button', () => {
  render(
    <OrderTracker
      orderId="order-1"
      initialStatus="preparing"
      orderLat={24.8}
      orderLng={85.02}
      disableInternalPolling
    />
  );

  fireEvent.click(screen.getByTestId('show-map-button'));

  expect(screen.getByTestId('live-rider-map')).toBeInTheDocument();
  expect(screen.queryByTestId('show-map-button')).toBeNull();
  expect(mocks.mapMounts).toBe(1);
});
```

Run: `npx vitest run src/tests/unit/components/OrderTracker.mapGate.test.tsx`
Expected: FAIL — `show-map-button` not found.

- [ ] **Step 6: Implement the gate button**

In `src/components/OrderTracker.tsx`, insert this block **immediately before** the LiveRiderMap block (between the closing `)}` of the Cancel button at `:384` and the map block at `:385`):

```tsx
{canRenderMap && !mapRevealed && (
  <button
    type="button"
    data-testid="show-map-button"
    aria-label="Show live map"
    onClick={() => setMapRevealed(true)}
    className="pointer-events-auto absolute top-40 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 min-h-[44px] px-5 py-3 bg-white/95 border border-slate-200 text-slate-700 rounded-2xl shadow-lg hover:bg-white active:scale-95 transition-all font-black uppercase tracking-wider text-xs font-mono"
  >
    <Map size={16} />
    Show Live Map
  </button>
)}
```

Positioning follows the house pattern for background-layer controls (chips at `top-24`, recenter at `top-24 right-4`, cancel at `top-56 left-4`): `top-40` centered clears the waiting chip vertically and stays above the expanded bottom sheet on mobile and desktop viewports — important because the sheet can cover the viewport center, and both Playwright `click()` and real taps require an unobstructed target (clickability of this layer is proven by the smoke spec clicking `floating-cancel-button`). Styling mirrors the recenter button (white, `rounded-2xl`, `shadow-lg`) and the cancel button's `font-mono uppercase tracking-wider`. `Map` is already imported at line 6. The text "Show Live Map" is restaurant-neutral (TEMPLATE-DRIFT safe).

- [ ] **Step 7: Run the gate tests and verify both pass**

Run: `npx vitest run src/tests/unit/components/OrderTracker.mapGate.test.tsx`
Expected: PASS (GATE-1, GATE-2).

Do NOT commit yet — Tasks 1-2 leave three existing tests red by design; commit after Task 2.

---

### Task 2: Repair the three existing tests that assert the old unconditional render

**Files:**
- Modify: `src/tests/unit/components/OrderTracker.realtime.test.tsx`
- Modify: `src/tests/unit/components/adversarial-bug064-tracker.test.tsx`
- Modify: `src/tests/unit/components/OrderTracker.vc3-malformed-ts.test.tsx`

- [ ] **Step 1: Fix `OrderTracker.realtime.test.tsx`**

Line 2, add `fireEvent`:

```tsx
import { render, screen, fireEvent } from '@testing-library/react';
```

In the test "renders the rider dot and live status from the server-action poll prop", insert before line 66:

```tsx
fireEvent.click(screen.getByTestId('show-map-button'));
```

so lines 66-67 become:

```tsx
fireEvent.click(screen.getByTestId('show-map-button'));
expect(await screen.findByTestId('live-rider-map')).toBeTruthy();
expect(screen.getByText('Live Sync: Active')).toBeTruthy();
```

- [ ] **Step 2: Fix `adversarial-bug064-tracker.test.tsx`**

Line 2, add `fireEvent`:

```tsx
import { render, screen, act, fireEvent } from '@testing-library/react';
```

In the test "ignores a malformed serverNow and still reports the true age", insert between the `await act(...)` block (line 78 `});`) and line 79:

```tsx
fireEvent.click(screen.getByTestId('show-map-button'));
```

- [ ] **Step 3: Fix `OrderTracker.vc3-malformed-ts.test.tsx`**

Line 2, add `fireEvent`:

```tsx
import { render, screen, act, fireEvent } from '@testing-library/react';
```

Find the unique assertion (line 166):

```tsx
expect(screen.getByTestId('mock-live-rider-map')).toBeDefined();
```

and insert immediately before it:

```tsx
fireEvent.click(screen.getByTestId('show-map-button'));
```

- [ ] **Step 4: Run the full OrderTracker unit surface and verify green**

Run:

```
npx vitest run src/tests/unit/OrderTracker.test.tsx src/tests/unit/components/OrderTracker.mapGate.test.tsx src/tests/unit/components/OrderTracker.realtime.test.tsx src/tests/unit/components/OrderTracker.etaProp.test.tsx src/tests/unit/components/OrderTracker.refundAmount.test.tsx src/tests/unit/components/OrderTracker.serverNow.test.tsx src/tests/unit/components/OrderTracker.vc3-malformed-ts.test.tsx src/tests/unit/components/OrderTracker.vc7-serverNow-guard.test.tsx src/tests/unit/components/adversarial-bug064-tracker.test.tsx src/tests/unit/components/LiveRiderMap.test.tsx src/tests/unit/app/track-order-page-layout.test.tsx
```

Expected: ALL PASS. (`vc7` and the main `OrderTracker.test.tsx` mock the map but never assert its presence — they should already pass; if any fails, repair it the same way: tap the gate button before the map assertion.)

- [ ] **Step 5: Commit (approval-gated)**

```
git add src/components/OrderTracker.tsx src/tests/unit/components/OrderTracker.mapGate.test.tsx src/tests/unit/components/OrderTracker.realtime.test.tsx src/tests/unit/components/adversarial-bug064-tracker.test.tsx src/tests/unit/components/OrderTracker.vc3-malformed-ts.test.tsx
git commit -m "fix(cost): gate tracker map behind Show Live Map tap — stop per-open Maps billing"
```

---

### Task 3: Hide the recenter button until reveal (RED→GREEN)

**Files:**
- Modify: `src/tests/unit/components/OrderTracker.mapGate.test.tsx`
- Modify: `src/components/OrderTracker.tsx:397`

- [ ] **Step 1: Add GATE-3 and verify it fails**

Append to the gate `describe`:

```tsx
it('GATE-3: hides the recenter button until the map is revealed', () => {
  render(
    <OrderTracker
      orderId="order-1"
      initialStatus="out_for_delivery"
      orderLat={24.8}
      orderLng={85.02}
      riderLocationProp={{ lat: 24.801, lng: 85.021 }}
      disableInternalPolling
    />
  );

  expect(screen.queryByTitle('Recenter Map')).toBeNull();
  fireEvent.click(screen.getByTestId('show-map-button'));
  expect(screen.getByTitle('Recenter Map')).toBeInTheDocument();
});
```

Run: `npx vitest run src/tests/unit/components/OrderTracker.mapGate.test.tsx`
Expected: FAIL — the recenter button is currently visible pre-tap (`riderLocation && canRenderMap` at `:397`).

- [ ] **Step 2: Implement**

At `OrderTracker.tsx:397`, change `{riderLocation && canRenderMap && (` to:

```tsx
{riderLocation && canRenderMap && mapRevealed && (
```

- [ ] **Step 3: Run and verify pass**

Run: `npx vitest run src/tests/unit/components/OrderTracker.mapGate.test.tsx`
Expected: PASS (GATE-1, GATE-2, GATE-3).

- [ ] **Step 4: Commit (approval-gated)**

```
git add src/components/OrderTracker.tsx src/tests/unit/components/OrderTracker.mapGate.test.tsx
git commit -m "fix(cost): hide tracker recenter button until map revealed"
```

---

### Task 4: Regression locks for the invariants the gate must not break (EXPECTED PASS)

These lock existing behavior that the gate must preserve. They are written **after** the implementation and are expected to pass immediately; a failure means the gate implementation is wrong — fix it before proceeding.

**Files:**
- Modify: `src/tests/unit/components/OrderTracker.mapGate.test.tsx`

- [ ] **Step 1: Add GATE-4 through GATE-8**

Append to the gate `describe`:

```tsx
it('GATE-4: forwards order coords, route polyline, and rider fix to the map after reveal', () => {
  render(
    <OrderTracker
      orderId="order-1"
      initialStatus="out_for_delivery"
      orderLat={24.8}
      orderLng={85.02}
      routePolyline="poly_abc"
      riderLocationProp={{ lat: 24.801, lng: 85.021 }}
      disableInternalPolling
    />
  );

  fireEvent.click(screen.getByTestId('show-map-button'));

  expect(
    mocks.mapProps.some(
      (p) =>
        p.orderLat === 24.8 &&
        p.orderLng === 85.02 &&
        p.routePolyline === 'poly_abc' &&
        p.riderLat === 24.801 &&
        p.riderLng === 85.021 &&
        p.recenterSignal === 0
    )
  ).toBe(true);
});

it('GATE-5: keeps the map mounted across prop changes after reveal (no re-bill)', () => {
  const { rerender } = render(
    <OrderTracker
      orderId="order-1"
      initialStatus="out_for_delivery"
      orderLat={24.8}
      orderLng={85.02}
      disableInternalPolling
    />
  );
  fireEvent.click(screen.getByTestId('show-map-button'));
  expect(mocks.mapMounts).toBe(1);

  rerender(
    <OrderTracker
      orderId="order-1"
      initialStatus="out_for_delivery"
      orderLat={24.8}
      orderLng={85.02}
      riderLocationProp={{ lat: 24.79, lng: 85.01 }}
      disableInternalPolling
    />
  );

  expect(screen.getByTestId('live-rider-map')).toBeInTheDocument();
  expect(mocks.mapMounts).toBe(1);
});

it('GATE-6: cancelled order shows no gate button and no map', () => {
  render(
    <OrderTracker
      orderId="order-1"
      initialStatus="cancelled"
      orderLat={24.8}
      orderLng={85.02}
      disableInternalPolling
    />
  );

  expect(screen.getByText('ORDER CANCELLED')).toBeInTheDocument();
  expect(screen.queryByTestId('show-map-button')).toBeNull();
  expect(screen.queryByTestId('live-rider-map')).toBeNull();
  expect(mocks.mapMounts).toBe(0);
});

it('GATE-7: floating Cancel Order stays reachable before the map is revealed', () => {
  render(
    <OrderTracker
      orderId="order-1"
      initialStatus="preparing"
      orderLat={24.8}
      orderLng={85.02}
      onCancel={vi.fn()}
      disableInternalPolling
    />
  );

  expect(screen.getByTestId('show-map-button')).toBeInTheDocument();
  expect(screen.getByTestId('floating-cancel-button')).toBeInTheDocument();
});

it('GATE-8: waiting chip still communicates rider status before reveal', () => {
  render(
    <OrderTracker
      orderId="order-1"
      initialStatus="out_for_delivery"
      orderLat={24.8}
      orderLng={85.02}
      disableInternalPolling
    />
  );

  expect(screen.getByText(/Waiting for rider location/i)).toBeInTheDocument();
  expect(screen.queryByTestId('live-rider-map')).toBeNull();
});
```

- [ ] **Step 2: Run and verify all eight pass**

Run: `npx vitest run src/tests/unit/components/OrderTracker.mapGate.test.tsx`
Expected: PASS (GATE-1 … GATE-8).

- [ ] **Step 3: Commit (approval-gated)**

```
git add src/tests/unit/components/OrderTracker.mapGate.test.tsx
git commit -m "test(cost): lock tracker map gate invariants"
```

---

### Task 5: New E2E spec — real-world network verification

The unit layer proves the gate logic with mocks; this spec proves the actual billing behavior in a real browser: **zero requests to maps.googleapis.com until the tap, exactly one script fetch after it**. The loader injects the script even with an empty key (`googleMapsLoader.ts:6-14`), so this works in a keyless e2e environment.

**Files:**
- Create: `src/tests/e2e/tracker-map-gate.spec.ts`

- [ ] **Step 1: Write the spec**

Seed pattern, session minting, and cleanup are copied from `p2-tracker-session.spec.ts` (same env vars: `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY`/`SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`).

```ts
import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { SignJWT } from 'jose';
import { hkdfSync } from 'node:crypto';
import bcrypt from 'bcryptjs';

/**
 * Cost gate (Maps billing): the tracking page must not fetch the Maps JS API
 * until the customer taps "Show Live Map". Every untapped open is a saved
 * billable Dynamic Maps load.
 */

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const jwtSecret = process.env.JWT_SECRET || '';
const supabase = createClient(supabaseUrl, supabaseKey);
const TAG = `ZZ-MAPGATE-${Date.now().toString().slice(-8)}`;

const customerPhone = `96${Date.now().toString().slice(-8)}`;
const riderPhone = `97${Date.now().toString().slice(-8)}`;

async function customerSession(phone: string, orderIds: string[]): Promise<string> {
  const encoder = new TextEncoder();
  const secret = new Uint8Array(
    hkdfSync(
      'sha256',
      encoder.encode(jwtSecret),
      encoder.encode('go4bite-jwt-v2'),
      encoder.encode('go4bite:customer'),
      32
    )
  );
  return new SignJWT({ phone, orderIds, role: 'customer', phone_verified: false })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('go4bite')
    .setAudience('go4bite:customer')
    .setExpirationTime('7d')
    .sign(secret);
}

async function setCustomerSession(page: Page, phone: string, ids: string[]): Promise<void> {
  await page.context().addCookies([
    {
      name: 'customer_session',
      value: await customerSession(phone, ids),
      url: 'http://localhost:3000',
    },
  ]);
}

test.describe('Tracker map tap-to-load gate', () => {
  let riderId = '';
  let orderId = '';

  test.beforeAll(async () => {
    const { data: rider, error: riderError } = await supabase
      .from('riders')
      .insert({
        name: `${TAG}-RIDER`,
        phone: riderPhone,
        username: TAG.toLowerCase(),
        password_hash: await bcrypt.hash('test123', 10),
        is_active: true,
        is_online: true,
        total_settled: 0,
      })
      .select('id')
      .single();
    if (riderError || !rider) throw new Error(`seed rider: ${riderError?.message}`);
    riderId = rider.id as string;

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .insert({
        customer_name: `${TAG}-CUSTOMER`,
        customer_phone: customerPhone,
        delivery_address: `${TAG}-ADDRESS`,
        rider_phone: riderPhone,
        payment_method: 'cod',
        total_amount: 100,
        items: [{ name: 'Gate Item', price: 100, quantity: 1, price_at_order: 100 }],
        order_status: 'out_for_delivery',
        pickup_otp_verified_at: new Date().toISOString(),
        rider_id: riderId,
        lat: 24.7975,
        lng: 85.01,
      })
      .select('id')
      .single();
    if (orderError || !order) throw new Error(`seed order: ${orderError?.message}`);
    orderId = order.id as string;

    const { error: locationError } = await supabase.from('rider_locations').insert({
      rider_id: riderId,
      lat: 24.7976,
      lng: 85.0101,
      location: { lat: 24.7976, lng: 85.0101 },
    });
    if (locationError) throw new Error(`seed location: ${locationError.message}`);
  });

  test.afterAll(async () => {
    await supabase.from('rider_locations').delete().eq('rider_id', riderId);
    await supabase.from('orders').delete().eq('id', orderId);
    await supabase.from('riders').delete().eq('id', riderId);
  });

  test('tracker open makes zero Maps requests until the customer taps', async ({ page }) => {
    const mapsRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('maps.googleapis.com')) mapsRequests.push(req.url());
    });

    await setCustomerSession(page, customerPhone, [orderId]);
    await page.goto(`/track/order/${orderId}`);

    await expect(page.getByTestId('order-status-heading')).toHaveText(/out for delivery/i, {
      timeout: 20000,
    });
    await expect(page.getByTestId('show-map-button')).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('live-rider-map')).toHaveCount(0);
    expect(mapsRequests).toHaveLength(0);
  });

  test('tapping Show Live Map fetches the Maps script exactly once', async ({ page }) => {
    const mapsRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('maps.googleapis.com')) mapsRequests.push(req.url());
    });

    await setCustomerSession(page, customerPhone, [orderId]);
    await page.goto(`/track/order/${orderId}`);

    await expect(page.getByTestId('show-map-button')).toBeVisible({ timeout: 20000 });
    await page.getByTestId('show-map-button').click();

    await expect(page.getByTestId('live-rider-map')).toBeVisible({ timeout: 20000 });
    expect(mapsRequests.length).toBeGreaterThanOrEqual(1);
    const scriptFetches = mapsRequests.filter((u) => u.includes('/maps/api/js'));
    expect(scriptFetches).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run the spec (needs the e2e dev environment + dev server per `playwright.config.ts`)**

Run: `npx playwright test src/tests/e2e/tracker-map-gate.spec.ts --workers=1`
Expected: PASS (2 tests). If the run cannot reach the dev server or Supabase, the environment is missing e2e env vars — same requirements as `p2-tracker-session.spec.ts`; do not weaken the assertions to make it pass.

- [ ] **Step 3: Commit (approval-gated)**

```
git add src/tests/e2e/tracker-map-gate.spec.ts
git commit -m "test(e2e): tracker map loads zero Maps requests until tap"
```

---

### Task 6: Update the two existing E2E specs that assert the map

**Files:**
- Modify: `src/tests/e2e/p2-tracker-session.spec.ts:129`
- Modify: `src/tests/e2e/w2-w5-manual-verification.spec.ts:280`

- [ ] **Step 1: `p2-tracker-session.spec.ts`** — in the test "the order-scoped customer session still gets tracking", insert the tap before the map assertion so lines 128-129 become:

```ts
    await expect(page.getByText(`${TAG}-SECRET-ADDRESS`)).toBeVisible();
    await page.getByTestId('show-map-button').click();
    await expect(page.getByTestId('live-rider-map')).toBeVisible({ timeout: 20000 });
```

(The first test "anonymous UUID sees no PII and no rider location" asserts `toHaveCount(0)` at `:118` — unaffected.)

- [ ] **Step 2: `w2-w5-manual-verification.spec.ts`** — in the test "W3 regression: non-Rapido OFD keeps map + Call Rider", insert the tap so the block becomes:

```ts
    await expect(page.getByTestId('rapido-delivery-card')).toHaveCount(0);
    await page.getByTestId('show-map-button').click();
    await expect(page.getByTestId('live-rider-map')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('text=Call Rider')).toBeVisible({ timeout: 20000 });
```

- [ ] **Step 3: Run both specs**

Run: `npx playwright test src/tests/e2e/p2-tracker-session.spec.ts src/tests/e2e/w2-w5-manual-verification.spec.ts --workers=1`
Expected: PASS.

- [ ] **Step 4: Commit (approval-gated)**

```
git add src/tests/e2e/p2-tracker-session.spec.ts src/tests/e2e/w2-w5-manual-verification.spec.ts
git commit -m "test(e2e): tap the map gate in p2/w2-w5 tracker specs"
```

---

### Task 7: Full verification and acceptance

- [ ] **Step 1: Tier 2 verification**

```
npm run lint
npm run verify:static
npx vitest run src/tests/unit/OrderTracker.test.tsx src/tests/unit/components/OrderTracker.mapGate.test.tsx src/tests/unit/components/OrderTracker.realtime.test.tsx src/tests/unit/components/OrderTracker.etaProp.test.tsx src/tests/unit/components/OrderTracker.refundAmount.test.tsx src/tests/unit/components/OrderTracker.serverNow.test.tsx src/tests/unit/components/OrderTracker.vc3-malformed-ts.test.tsx src/tests/unit/components/OrderTracker.vc7-serverNow-guard.test.tsx src/tests/unit/components/adversarial-bug064-tracker.test.tsx src/tests/unit/components/LiveRiderMap.test.tsx src/tests/unit/app/track-order-page-layout.test.tsx
npm run build
```

Expected: all green. `verify:static` must pass — the button label "Show Live Map" is restaurant-neutral, no env/brand drift.

- [ ] **Step 2: Targeted E2E (full-suite specs touched by this change)**

```
npx playwright test src/tests/e2e/tracker-map-gate.spec.ts src/tests/e2e/p2-tracker-session.spec.ts src/tests/e2e/w2-w5-manual-verification.spec.ts --workers=1
```

Expected: PASS. The smoke PR gate (`npm run test:e2e:smoke`) is untouched by this change (none of its 6 specs assert the tracker map); run it optionally for milestone confidence.

### Acceptance criteria

**Unit (mocked ideal behavior):**
- GATE-1/2: zero map mounts before tap, exactly one after.
- GATE-3: recenter control appears only with the map.
- GATE-4: revealed map receives `orderLat/orderLng/routePolyline/riderLat/riderLng/recenterSignal` unchanged.
- GATE-5: no remount across prop changes after reveal (each remount = one re-bill).
- GATE-6: cancelled orders render neither gate nor map.
- GATE-7: the floating Cancel Order button is reachable pre-tap.
- GATE-8: status chips still communicate pre-tap.
- The three pre-existing map-presence tests pass with the tap inserted.

**E2E (real-world network behavior):**
- Tracker open with a live order: 0 requests to `maps.googleapis.com`, gate button visible, map absent.
- After tap: map visible, exactly 1 `/maps/api/js` fetch.
- p2 + w2-w5 tracker specs green.

**Manual protocol (dev or production, real API key, phone + DevTools):**
1. Place a COD order; tracker opens → "Show Live Map" button over the map area; Network tab: zero `maps.googleapis.com` requests.
2. Tap → one `maps/api/js` request; map with destination pin (and rider dot when a fix exists).
3. Keep the page open through a status change (e.g. preparing → out_for_delivery) → no second script request; the map stays put.
4. Navigate away and back → the button is back; a fresh tap fires exactly one new script request (fresh mount = one new billable load, by design — do not "fix" this with sessionStorage).
5. Pre-tap, the floating Cancel Order button is present and opens the cancel confirm panel.

**Production metric (the actual cost acceptance):**
- GCP console → Maps JavaScript API usage: daily loads ≈ (returning-customer checkouts) + (tracker tap-throughs) — expect ≤2× orders/day instead of the current 3-4× orders/day.
- At 900 orders/day: ≤54k loads/month < 70k India free cap → $0 marginal Maps spend (vs $80-137/month today at 4-5 loads/order, $2.10/1k overage).
