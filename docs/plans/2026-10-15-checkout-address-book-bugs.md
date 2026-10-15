# Checkout Address-Book Bug Log & Real-World Verification Record

- Date: 2026-10-15
- Scope: commits `fc08dad`, `c94d47d`, `c6f97ce` (checkout saved-address cards / 1-tap chips)
- Files: `src/components/AddressPicker.tsx`, `src/components/CheckoutForm.tsx`,
  `src/lib/addressBook.ts`, and their tests (`src/tests/unit/components/AddressPicker.test.tsx`,
  `src/tests/unit/components/CheckoutForm.addressBook.test.tsx`, `tests/checkout-address-book.spec.ts`)
- Purpose: Cross-verification record with real-world browser criteria. 7 findings: 5 fixed/resolved, 2 declined by design.

## Status summary

| # | Title | Severity | Status |
|---|-------|----------|--------|
| 1 | Regression test did not cover the fix | High (verification) | FIXED & VERIFIED |
| 2 | Card fee badge contradicts active offers | Medium | FIXED & VERIFIED (Option A: base fee badge) |
| 3 | Accessibility regression on address cards | Low/Medium | FIXED & VERIFIED (label htmlFor, aria-describedby, focus ring, keyboard) |
| 4 | Selecting saved address skips radius/delivery guard | Medium | RESOLVED & VERIFIED (Server quote gate + unit test) |
| 5 | Save button enabled with empty address | Low | FIXED & VERIFIED (canSave guard on address.trim()) |
| 6 | "1-tap save chips" name overstates behavior | Trivial | DECLINED (not a code bug; copy is honest) |
| 7 | `readAddressBook` does not enforce cap on read | Trivial | DECLINED (by design; write-side cap enforced) |

---

## 1. Regression test did not cover the fix — FIXED & VERIFIED

Commit `c6f97ce` changed one line in `handleSaveAddress`:
`setSavedAddresses(prev => [...prev.filter(a => a.id !== entry.id), entry].slice(-5))`
became
`setSavedAddresses(readAddressBook())`.

The bug the fix addresses: `upsertAddress` dedupes by exact coords and returns a
new `id`, so the stale same-coords entry survived the `.filter` and rendered a
duplicate card. Re-reading canonical storage fixes it.

FIX & VERIFICATION:
- Unit test added in `src/tests/unit/components/CheckoutForm.addressBook.test.tsx`:
  `saving twice at the same pin renders exactly one card (state syncs with the book)`.
- Real-browser Playwright test in `tests/checkout-address-book.spec.ts` (`V1: saving twice at the same pin updates label and renders exactly one card surviving reload`).
- Verified: saving same physical pin with two labels ("Home" then "Gym") yields exactly one card in the UI and exactly one entry in `resto_addresses_v1` in localStorage, surviving full page reload.

## 5. Save button enabled with empty address — FIXED & VERIFIED

`AddressPicker` save button was `disabled={saving || !label.trim()}`
(`AddressPicker.tsx:203`), omitting the address check. With a detected pin but empty
address textarea, Save was clickable, then `upsertAddress` returned null and the user
received "Could not save this address."

FIX & VERIFICATION:
- `src/components/CheckoutForm.tsx:1095`:
  `canSave={locationConfirmed && Boolean(formData.lat && formData.lng) && Boolean(formData.address.trim())}`
- Hides the save affordance until an address is typed into the textarea.
- Unit test added in `src/tests/unit/components/CheckoutForm.addressBook.test.tsx` (`save callout is not offered when address textarea is blank (V2)`).
- Playwright E2E test in `tests/checkout-address-book.spec.ts` (`V2: save affordance is hidden when address text is empty and appears once typed`).
- Verified: empty textarea hides save control entirely; typing address reveals save control and saves cleanly without errors.

---

## 2. Card fee badge contradicts active offers — FIXED & VERIFIED (P1)

`AddressPicker.tsx:78,135-139` computed the badge from raw slab fee
(`calculateDeliveryFee(a.distanceKm)`), ignoring active offers. With a
free-delivery offer live, the card previously showed "₹45 delivery" while Order Summary
showed "Free".

IMPLEMENTATION:
- Implemented Decision Option A: Explicitly labeled the badge as `₹{fee} base fee` in `AddressPicker.tsx:138`.
- Decouples address cards from cart calculations while making it clear to the customer that the card reflects the base slab rate before promotions are applied in the summary.
- Updated `src/tests/unit/components/AddressPicker.test.tsx` to assert `₹46 base fee`.
- Added unit test in `src/tests/unit/components/CheckoutForm.addressBook.test.tsx` (`saved address card explicitly displays base fee (V3)`).
- Playwright E2E test in `tests/checkout-address-book.spec.ts` (`V3: address card badge explicitly labels base fee to avoid conflict with offers`).

## 3. Accessibility regression on address cards — FIXED & VERIFIED (P2)

`fc08dad` had replaced `<label htmlFor>` with an unlabelled card `div`, leaving
`id="address-radio-${a.id}"` orphaned without a linked label and lacking keyboard controls.

IMPLEMENTATION:
- In `AddressPicker.tsx`:
  - Restored `<label htmlFor={`address-radio-${a.id}`} className="text-sm font-extrabold text-gray-900 truncate cursor-pointer">{a.label}</label>`.
  - Added `aria-describedby={`address-desc-${a.id}`}` on radio pointing to `<p id={`address-desc-${a.id}`}>`.
  - Added keyboard Enter handler `onKeyDown={(e) => { if (e.key === 'Enter') onSelect(a); }}` on the radio (Space natively handled).
  - Added visible focus ring: `has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary has-[:focus-visible]:border-primary` on the card container and `focus-visible:ring-2 focus-visible:ring-primary` on the radio.
  - Kept remove button as sibling outside `<label>` to avoid any `nested-interactive` W3C/Axe violation.
- Unit test added in `src/tests/unit/components/AddressPicker.test.tsx` (`supports keyboard navigation via Enter key on radio and properly associates label with radio`).
- Playwright E2E test in `tests/checkout-address-book.spec.ts` (`V4: address cards are keyboard operable with proper label htmlFor association`).

## 4. Selecting saved address skips radius/delivery guard — RESOLVED & VERIFIED (P3)

Inquiry: Selecting a saved address does not re-invoke client-side radius logic on select to keep the zero-API-cost-on-select invariant (`VC-1`).

RESOLUTION:
- SVR source of truth: `quoteOrder` is executed prior to order placement on both COD and Online paths.
- Server enforces `max_delivery_radius` and `delivery_enabled` via `computeOrderPricing` (`orderActions.ts:221-225`).
- If a stale or out-of-range saved address is selected, `quoteOrder` rejects the attempt with `"Delivery address is outside our service area."` (or triggers the `PriceChangedModal` if fee drifted), preventing silent order placement.
- Added unit test in `src/tests/unit/components/CheckoutForm.addressBook.test.tsx` (`out-of-range saved address fails server quote on COD and does not create order (V5)`).

---

## 6. "1-tap save chips" naming — DECLINED

Chips call `onLabelChange` (`AddressPicker.tsx:171`) to set the nickname; the
user still clicks Save. UI copy is honest ("Save address as:" / "Save Address"). No code change needed.

## 7. `readAddressBook` does not enforce cap on read — DECLINED

`readAddressBook` (`addressBook.ts:28`) validates but never truncates;
`upsertAddress` slices on write (`:74`), and `src/tests/unit/lib/addressBook.test.ts:48`
proves the cap. Adding a read-side slice is redundant defensive code. No code change needed.

---

## Real-World Verification Criteria (Observable in Real Browser)

### V1 — Saved-address book stays consistent with storage (PASS)
- Playwright test: `tests/checkout-address-book.spec.ts` -> `V1: saving twice at the same pin updates label and renders exactly one card surviving reload`.
- Observable: Exactly 1 card rendered, `resto_addresses_v1` has 1 entry with updated label "Gym", survives full page reload.

### V2 — No dead-end save (PASS)
- Playwright test: `tests/checkout-address-book.spec.ts` -> `V2: save affordance is hidden when address text is empty and appears once typed`.
- Observable: Save callout hidden when textarea is empty; appears when address is entered; saves without error.

### V3 — No conflicting delivery price on one screen (PASS)
- Playwright test: `tests/checkout-address-book.spec.ts` -> `V3: address card badge explicitly labels base fee to avoid conflict with offers`.
- Observable: Address card displays "₹... base fee", eliminating contradiction with Order Summary promotions.

### V4 — Address cards are operable without a mouse (PASS)
- Playwright test: `tests/checkout-address-book.spec.ts` -> `V4: address cards are keyboard operable with proper label htmlFor association`.
- Observable: Radio buttons receive focus, selectable with keyboard Space and Enter, `<label htmlFor>` linked properly, visible focus indicators.

### V5 — Out-of-range saved address never orders at a stale fee (PASS)
- Unit test: `src/tests/unit/components/CheckoutForm.addressBook.test.tsx` -> `out-of-range saved address fails server quote on COD and does not create order (V5)`.
- Observable: Server quote rejects with "Delivery address is outside our service area.", `createOrder` is never invoked, order is never placed at stale fee.

### V6 — Cross-cutting resilience (PASS)
- Playwright test: `tests/checkout-address-book.spec.ts` -> `V6: corrupt localStorage addresses entry does not crash checkout page`.
- Observable: Malformed JSON in `resto_addresses_v1` is handled gracefully without page crash.

---

## Test Suites Run & Evidence

| Suite | Command | Result |
|-------|---------|--------|
| Targeted Unit Tests | `npx vitest run src/tests/unit/components/AddressPicker.test.tsx src/tests/unit/components/CheckoutForm.addressBook.test.tsx` | 16/16 PASSED |
| ESLint | `npm run lint` | 0 errors |
| Production Build | `npm run build` | SUCCESS |
| Real-World E2E Suite | `npx playwright test tests/checkout-address-book.spec.ts` | 21/21 PASSED |
| E2E Smoke Suite | `npm run test:e2e:smoke` | 31/31 PASSED |
