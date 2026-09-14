# TASK 2: Template drift removal

> **Goal workflow task file.** Execute independently. Source plan: `../2026-09-14-delivery-todp-implementation.md` (context/reference only — this file is self-contained).

**Objective:** Make the codebase clone-safe: env-driven electron tooltip, no hardcoded "Goodrest" in customer-visible strings, conditional online-pay button + COD default + badge removal, neutral `.env.example` (+ `ELECTRON_SERVER_URL`, `NEXT_PUBLIC_PLATFORM_WHATSAPP`, E2E_MODE warning), clone checklist in DEPLOY-CHECKLIST, cart-key spec lines marked outdated.

**Prerequisite:** Task 1 complete (licenseActions exists — home/checkout pages already import from it; task file assumes Phase 1 landed).

**Verification criteria (ALL must hold to mark this task complete):**
1. `rg -in "goodrest|gaya" .env.example` → no matches.
2. `rg -n "ELECTRON_SERVER_URL" .env.example` → 1+ match; `rg -n "NEXT_PUBLIC_PLATFORM_WHATSAPP" .env.example` → 1+ match; `rg -n "E2E_MODE" .env.example` shows the WARNING comment above it.
3. `rg -n "Goodrest" src/components/CheckoutForm.tsx src/app/actions/orderActions.ts electron/main.js` → no matches.
4. `rg -n "NEXT_PUBLIC_RESTO_NAME" electron/main.js` → matches the tooltip line (~:234 area).
5. `rg -n "Test Only" src/components/CheckoutForm.tsx` → no matches (badge gone).
6. `rg -n "paymentMethod: 'cod'" src/components/CheckoutForm.tsx` → 1 match (default flipped; line ~124).
7. Online-pay button gated: `rg -n "ONLINE_PAY_ENABLED" src/components/CheckoutForm.tsx` → 2+ matches (const + conditional render).
8. `rg -n "OUTDATED \(2026-09-14\)" docs/superpowers/specs/2026-09-12-multi-restaurant-template-design.md docs/superpowers/goals/goal-01-identity.md` → 2 matches.
9. `rg -n "Per-Restaurant Clone Checklist" docs/DEPLOY-CHECKLIST.md` → 1 match.
10. Full gate green: `npm run lint && npm run build && npx vitest run src/tests/unit` — zero regressions.
11. `git status` clean; exactly ONE new commit ("chore(template): ...").

**Evidence to record:**
- Outputs of all `rg` commands above
- Lint/build/test summary lines
- `git log --oneline -3`

---
## Phase 2: Template drift removal

### Task 2.1: Electron tooltip from env

**Files:**
- Modify: `electron/main.js:234`

(Line :104 tray label is ALREADY env-driven â€” do not touch. Only :234 is hardcoded.)

- [ ] **Step 1: Fix the hardcoded tooltip**

In `electron/main.js`, near the top of the tooltip-building function (before line 234), add:

```js
const restoName = process.env.NEXT_PUBLIC_RESTO_NAME || 'Restaurant';
```

Replace line 234's two strings:

```js
// BEFORE:
// tooltip: `Goodrest â€” ${count} pending orders`
// label: 'Goodrest Owner Dashboard'

// AFTER:
tooltip: `${restoName} â€” ${count} pending orders`,
label: `${restoName} Owner Dashboard`,
```

(If `restoName` is already computed elsewhere in scope, reuse it instead of redeclaring.)

- [ ] **Step 2: Verify**

Run: `npm run build`
Expected: passes (electron/main.js is not part of the Next build; this is a syntax sanity check).

Manual (optional, requires electron env): launch electron with `NEXT_PUBLIC_RESTO_NAME=TestResto` â€” tooltip shows "TestResto â€” N pending orders".

### Task 2.2: Stale "Goodrest" strings â†’ `restaurant.name`

**Files:**
- Modify: `src/components/CheckoutForm.tsx:112-113` (`staleBundleMessage`)
- Modify: `src/app/actions/orderActions.ts:113` (server error message)

- [ ] **Step 1: CheckoutForm**

In `src/components/CheckoutForm.tsx`, `staleBundleMessage()` at :112-113 currently returns a string containing `'A newer version of Goodrest is available'`. Replace the hardcoded name:

```ts
const staleBundleMessage = () =>
  `A newer version of ${restaurant.name} is available. Please refresh the page to update, then place your order again.`;
```

(Keep the surrounding punctuation/behavior identical; only substitute the name token. If the `restaurant` config import is missing in this file, add it â€” resolve the path with `rg --files src | rg "config/restaurant"` â€” do not guess.)

- [ ] **Step 2: orderActions server message**

In `src/app/actions/orderActions.ts` at :113, the validation/rejection message also hardcodes `Goodrest`. Add import at top (server file â€” path from `src/app/actions/`):

```ts
import { restaurant } from '../../../config/restaurant';
```

and replace the hardcoded `Goodrest` in that message with `${restaurant.name}`.

If the import path fails (`config/restaurant` not found at that location), run `rg --files src | rg "config/restaurant"` and use the correct relative path â€” do not guess further.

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

Wrap the existing online pay button (~:894, currently `disabled={loading || items.length===0 || !formData.lat || !formData.lng || !isRazorpayReady}`) so it renders only when enabled. Keep the button's own `disabled` expression minus `!isRazorpayReady` only if `isRazorpayReady` is no longer referenced elsewhere â€” otherwise leave the disabled expression as-is; the gating requirement is the conditional RENDER:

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

In the COD button block (~:908-924), delete the badge span at :921 (the element rendering `Test Only`). The COD button itself stays, with its existing `disabled={loading || items.length===0 || !formData.lat || !formData.lng}` â€” no Razorpay condition may be added. If COD is rendered second, reorder so COD is the first/primary button.

Change the form default at :124 from `paymentMethod: 'online' as const` to `paymentMethod: 'cod' as const` (COD is the default method per the P1 decision). Then search the file for any other place that sets `paymentMethod` to `'online'` (effects, reset handlers, submit branching):

Run: `rg -n "paymentMethod" src/components/CheckoutForm.tsx`

Every remaining `'online'` assignment must be guarded so it only runs when `ONLINE_PAY_ENABLED` is true â€” when the key is unset, the method must never leave `'cod'`.

- [ ] **Step 4: Verify**

Run: `npx vitest run src/tests/unit`
Expected: green. Update any checkout test asserting the online button's unconditional presence: assert it does NOT render when `NEXT_PUBLIC_RAZORPAY_KEY_ID` is undefined and DOES render when set (`vi.stubEnv('NEXT_PUBLIC_RAZORPAY_KEY_ID', 'rzp_test_x')` + `vi.resetModules()` + dynamic import if the constant is module-level).

Manual: with key unset â†’ only COD button, no badge. With `rzp_test_...` set â†’ both buttons.

### Task 2.4: Neutralize `.env.example` + add `ELECTRON_SERVER_URL` + E2E_MODE warning

**Files:**
- Modify: `.env.example` (55 lines; real brand values at :33-50)

- [ ] **Step 1: Replace brand values with placeholders**

Edit the value side only â€” keys and comments stay:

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

Neutralize EVERY other occurrence of `goodrest`, `Goodrest`, `com.goodrest`, or `goodrest-claude.vercel.app` in the file the same way. Run `rg -in "goodrest|gaya" .env.example` afterwards â€” expected: no matches.

- [ ] **Step 2: Add missing `ELECTRON_SERVER_URL` + optional platform WhatsApp**

In the Electron/desktop section of `.env.example`, add:

```ini
# Owner dashboard desktop shell: URL the Electron app loads (validated at startup)
ELECTRON_SERVER_URL=http://localhost:3000
```

In the license section, add (leave empty by default â€” the lock-screen "Renew / Support" link renders only when set):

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
- [ ] Rename `android/app/src/main/res/values/strings.xml` â†’ `app_name` to "<RESTO-NAME> Rider" BEFORE building the APK (per-APK rename; the repo default stays "Goodrest Rider" â€” do not commit per-restaurant values)
- [ ] Electron builder identity lives in `package.json` â†’ `build.appId` (`com.goodrest.dashboard`) + `build.productName` (`Goodrest Dashboard`): edit per-clone at build time, same rule â€” do not commit per-restaurant values
- [ ] Build + install the APK; confirm the app label and login screen show the restaurant name

### Pricing
- [ ] Set `DELIVERY_FEE_UPTO_2KM/3KM/5KM`, `AFTER_5KM_BASE`, `AFTER_5KM_PER_KM`, `DEAD_MILES_PER_KM`, `BONUS_6_ORDERS`, `BONUS_10_ORDERS` envs (defaults live in `src/lib/pricing.ts`; unset = current standard fees)
- [ ] Subscription is flat â‚¹999/month, manual renewal â€” no trial, no auto-billing. Record the renewal date in the tracker.

### Payments
- [ ] COD test order end-to-end on the live deployment (day-one requirement)
- [ ] If online payments: complete ONE â‚¹1 Razorpay test transaction before enabling online pay for real orders

### License
- [ ] Restaurant row exists in the central license DB with `plan_expiry` + `active`
- [ ] Run the lock/unlock drill (docs/superpowers/drills/) and record the report link

### Tracker columns (operator sheet â€” one row per restaurant)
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

On each of the two lines that specify a name-derived cart storage key, append this exact note (do not delete the original text â€” strike it through):

```markdown
~~<original line text>~~ **OUTDATED (2026-09-14):** fixed key `goodrest_cart_v2` is a deliberate decision â€” per-origin storage + per-clone deploys make name-derivation unnecessary; ~10 tests pin this key. No code change.
```

- [ ] **Step 2: Verify**

Run: `rg -n "OUTDATED \(2026-09-14\)" docs/superpowers/specs/2026-09-12-multi-restaurant-template-design.md docs/superpowers/goals/goal-01-identity.md`
Expected: 2 matches.

Run: `npx vitest run src/tests/unit/hooks` (or the cart test path â€” `rg -l "goodrest_cart_v2" src/tests` to find it)
Expected: cart tests still green, untouched.

### Phase 2 commit

- [ ] **Step 2.7: Full gate + commit**

Run: `npm run lint && npm run build && npm run test`
Expected: all pass.

```powershell
git add -A
git commit -m "chore(template): remove Goodrest drift â€” env-driven electron tooltip, neutral .env.example, clone checklist"
```

---


