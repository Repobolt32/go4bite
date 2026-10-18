# TODO

> Handoff doc. Decisions made in the design session are recorded here.

---

## DONE 2026-10-18: Checkout shows a single "GST" line (screen only)

**Status:** IMPLEMENTED + VERIFIED (branch `feat/billing-followups`) — lint 0 errors, 34 targeted tests pass, build green. Not committed.

**Why:** The checkout "Bill Details" currently lists a heavy tax breakdown
(`Taxable Value` + `CGST 2.5%` + `SGST 2.5%`). The owner wants the checkout to
look lighter, while the **printed paper bill keeps the full statutory split**.
Totals never change (GST is inclusive), so there is no pricing impact.

**Where it lives today:**
- Screen rows: `src/components/BillDetails.tsx:38-47` (Taxable Value, CGST, SGST, notice).
- Paper bill (leave alone): `electron/printer/bill.js:52-58`.
- Both read the same math: `src/lib/billMath.ts` (TS) and
  `electron/printer/billMath.js` (kept byte-identical by a parity test,
  `src/tests/unit/lib/billMath.test.ts:77`).

### Decisions (defaults — flip any before implementing)
1. **Merge** `CGST` + `SGST` into ONE screen line: `GST (Govt. Taxes)` = `m.taxTotal`.
2. **Drop `Taxable Value`** from the checkout screen only (matches the reference
   screenshot; less clutter). Paper bill keeps it.
3. **Keep** the `Prices include GST` microcopy on screen.
4. **Paper bill UNCHANGED** (still `Taxable Value` + `CGST` + `SGST` split).
5. Admin toggle label reworded (see file 3).

### Scope
- IN: checkout screen tax lines + admin toggle wording + screen tests.
- OUT: pricing math, DB/migrations, server actions, printer/`bill.js`.
- OUT: the two severe bugs below (tracked separately, not fixed here).

### Changes

**1. `src/components/BillDetails.tsx`**
- Delete the `Taxable Value` row (`:38`).
- Replace the `CGST`/`SGST` pair (`:39-44`) with a single:
  `{taxEnabled && m.taxTotal > 0 && <Row label="GST (Govt. Taxes)" value={rupee(m.taxTotal)} />}`
- Keep the `Prices include GST` line (`:47`).
- Remove the now-unused `const rate = gstRate > 0 ? gstRate : 5;` (`:25`) — `gstRate`
  is still passed to `computeBillMath`, so the prop stays.
- Resulting rows: `Sub Total` · [`Discount`] · `GST (Govt. Taxes)` · [`Delivery Fee`]
  · [`Round off`] · `Prices include GST` · `GRAND TOTAL`.

**2. Tests — screen assertions only**
- `src/tests/unit/components/BillDetails.test.tsx`
  - test 1 (`479/0/20/499`, rate 5): remove `Taxable Value` + `CGST 2.5%` + `SGST 2.5%`
    assertions; assert `GST (Govt. Taxes)` and `₹22.81`.
  - test 2 (`taxEnabled=false`): replace the `queryByText` checks with: no
    `GST (Govt. Taxes)`; keep `Sub Total`/`GRAND TOTAL` present.
  - test 3 (`399/-49/20/370`): drop the `₹350.00 // Taxable Value` assertion; assert
    `GST (Govt. Taxes)` and `₹16.67`.
- `src/tests/unit/components/CheckoutForm.tax.test.tsx`
  - VC-3 (on) `:117-126`: remove `Taxable Value` + `CGST` + `SGST`; assert
    `GST (Govt. Taxes)` + `₹22.81`; keep `Prices include GST`.
  - VC-3 (off) `:142-145`: assert no `GST (Govt. Taxes)`; keep `Prices include GST` null.
- **No change** to `src/tests/unit/printer/electronPrint.test.ts` (paper split stays).

**3. `src/components/admin/RestaurantInfoForm.tsx:288`**
- Reword label `Show GST breakup on bills (CGST 2.5% + SGST 2.5%)` → `Show GST on bills`.
  (The `tax_enabled` behavior is unchanged; checkout no longer shows the split.)

### Value reference (rate 5%, inclusive)
| taxable | taxTotal (merged GST) |
|---------|-----------------------|
| 479     | ₹22.81                |
| 350     | ₹16.67                |

### Verification (AGENTS.md Tier 2)
- `npm run lint`
- `npx vitest run src/tests/unit/components/BillDetails.test.tsx src/tests/unit/components/CheckoutForm.tax.test.tsx src/tests/unit/printer/electronPrint.test.ts src/tests/unit/lib/billMath.test.ts`
- `npm run build`

### Rollback
Revert the 3 code files + 2 test files. No data or migration impact.

### Open bugs (NOT in this plan — found 2026-10-18, awaiting a go-ahead)
1. **Paper bill can print "Paid Online" for an unpaid online order.** Label is driven
   only by `payment_method` (`electron/printer/bill.js:69`); the print gate only blocks
   cancelled orders and never reads `payment_status` (`src/app/actions/printActions.ts:38,43`).
   Online orders start `payment_status: 'pending'` (`orderActions.ts:374`).
   Fix idea: gate the label on `payment_status === 'paid'` → "Paid Online" / "Payment Pending" / "Pay on Delivery".
2. **Checkout can silently hide GST while the paper bill shows it.**
   `getPublicCheckoutConfig` returns `taxEnabled:false` on rate-limit, DB error, missing
   tenant, or exception (`src/app/actions/restaurantProfileActions.ts:230-253`), so the
   screen drops tax lines even when `tax_enabled` is true server-side.
   Fix idea: distinguish "config unavailable" from "taxes off".

---

## DONE 2026-10-18: Never print "Paid Online" for an unpaid online order

**Status:** IMPLEMENTED + VERIFIED (branch `feat/billing-followups`) — lint 0 errors, 34 targeted tests pass, build green. Not committed.
**Severity:** HIGH — a false "paid" receipt can release food without payment.

**Why:** The payment line on the printed bill is chosen from `payment_method` alone
(`electron/printer/bill.js:69`), and `getOrderForPrint` never reads `payment_status`
(`src/app/actions/printActions.ts:38,43`). Online orders start `payment_status: 'pending'`
(`orderActions.ts:374`) and only flip to `'paid'` after Razorpay webhook/signature confirm
(`orderActions.ts:693,735`). So the bill can print **"Paid Online"** for an online order
that is still pending, failed, or never captured.

### Decision — payment line rule (display only)
| payment method | payment_status | printed line |
|----------------|----------------|--------------|
| `cod`          | any            | `Pay on Delivery` |
| `online` (or other) | `paid`    | `Paid Online` |
| `online` (or other) | anything else (pending/failed/requires_refund/refunded/…) | `Payment Pending` |

- Default = **accurate label** (do NOT hard-block printing; the kitchen/delivery may still
  need a slip, e.g. for a COD-converted order). Owner may later prefer to block printing
  until paid — out of scope.
- Simplicity: any non-`paid` online state prints `Payment Pending`. (A distinct `Refunded`
  label is a possible later refinement.)
- No DB/migration change: `orders.payment_status` already exists.

### Changes

**1. `src/types/print.ts`** — add to `PrintDTO` (after `paymentMethod`, `:32`):
```ts
  paymentStatus: string; // 'paid' | 'pending' | 'failed' | 'requires_refund' | 'refunded'
```

**2. `src/app/actions/printActions.ts`**
- Add `payment_status` to the `orders` select (`:38`).
- Add to the DTO literal (after `paymentMethod`, `:84`):
  `paymentStatus: order.payment_status ?? 'pending',`

**3. `electron/printer/bill.js`** — replace the ternary at `:69` with a helper:
```js
function paymentLine(dto) {
  if (dto.paymentMethod === 'cod') return 'Pay on Delivery';
  return dto.paymentStatus === 'paid' ? 'Paid Online' : 'Payment Pending';
}
// ...
  printer.println(paymentLine(dto));
```

### Tests
- `src/tests/unit/printer/electronPrint.test.ts`
  - Add `paymentStatus: 'paid'` to the `dto` fixture (`:50`).
  - Update the `it` at `:124`: keep `cod → Pay on Delivery`; keep `online + paid → Paid Online`;
    **add** `online + pending → 'Payment Pending'` and assert it is **not** `Paid Online`.
- `src/tests/unit/actions/printActions.test.ts`
  - Add `payment_status: 'paid'` to `orderRow` (`:30`); assert `res.data.paymentStatus === 'paid'`
    in the "returns full DTO" test (`:84`).
  - Add a case: `{ ...orderRow, payment_status: 'pending' }` → `res.data.paymentStatus === 'pending'`.
- `src/tests/unit/components/CheckoutForm.tax.test.tsx`
  - Add `paymentStatus: 'paid'` to the inline DTO at `:203` (keeps the parity test's
    `Paid Online` intent explicit; this test only asserts the GRAND TOTAL line today).

### Not affected
- `kot.js` (KOT has no payment line); `billMath`; totals; migrations; the screen.
- `src/lib/printing/client.ts` just relays the DTO — no change.

### Verification (AGENTS.md Tier 2)
- `npm run lint`
- `npx vitest run src/tests/unit/printer/electronPrint.test.ts src/tests/unit/actions/printActions.test.ts src/tests/unit/components/CheckoutForm.tax.test.tsx src/tests/unit/printing/client.test.ts`
- `npm run build`

### Rollback
Revert `src/types/print.ts`, `src/app/actions/printActions.ts`, `electron/printer/bill.js`,
and the 3 test files. No data or migration impact.

---

## Session audit — 2026-10-16: menu overhaul VERIFIED + adversarial findings (action items)

**Verification (tier 3, ran fresh):** lint 0 errors (25 pre-existing warnings) · **2231/2231 unit tests pass** (12 skipped) · build green (1 pre-existing Turbopack tracing warning). Rider F13 test flaked once under parallel load; passes standalone — pre-existing flake, unrelated.

**All 7 menu-overhaul decisions implemented & committed** (`d9e2978`..`f7be868`). See section below for decision record.

### Housekeeping
- [x] Delete leftover `scripts/_tmp_dbprobe.js` — DONE 2026-10-16
- [ ] Commit or discard uncommitted polish: `src/app/page.tsx` (pb-40), `src/components/FloatingCart.tsx` (bottom-[4.5rem]), `tests/cart-persistence.spec.ts` (E2E flake fixes: escapeRegex + stepper-button regex + scrollIntoView center) — needs owner decision to commit

### HIGH — FIXED 2026-10-16 (verified: lint 0 errors, 2249 unit tests pass, build green)
- [x] **One bad `tags` write blanks the ENTIRE customer menu (DoS).** Fixed on both sides: write — `sanitizeTags()` (strings-only, trim/dedupe/cap) + explicit column allow-lists in `addMenuItem`/`updateMenuItem` (no more spread; `id`/`created_at` can't be mass-assigned; name/price/category_id/image_url/is_available validated); read — `menuValidation.ts` now uses `tags: z.array(z.string()).catch([])` so a malformed tags value degrades that one field, plus per-item salvage (one malformed row is dropped, the rest survive) so no single row can blank the menu. Also fixed: `description` was being silently stripped by the schema (never reached MenuItemCard).
- [x] **`reorderCategory` is non-atomic.** Rewritten as a SINGLE atomic upsert that renormalizes all display_orders to 1..n (`onConflict: 'id'`); a failure leaves both rows untouched. Bonus: repairs pre-existing duplicate/tied orders, and returns the canonical orders so the client syncs from server truth.

### MEDIUM — FIXED 2026-10-16
- [x] **Stale-snapshot lost updates via edit modal.** Dish edit now sends a DELTA (only fields actually changed vs the item at modal-open); `tags`/`is_available` are never resent, so a concurrent star/toggle by another admin is no longer silently reverted. No-change edits skip the call entirely.
- [x] **`reconcileCart` pruned hidden dishes.** `useMenu` now fetches all dishes (availability filtered in memory, same visible menu) and exposes `allItemIds`; carts reconcile against ALL ids — out-of-stock dishes stay in the cart (checkout re-validates server-side), only truly deleted dishes are pruned.
- [x] **Hero template-drift.** `alt` now env-driven (`NEXT_PUBLIC_RESTO_HERO_ALT`, default "Signature dish"); `heroImage` env-driven (`NEXT_PUBLIC_RESTO_HERO_IMAGE`); fake "4.3/5 Verified Rating" + fake avatars REMOVED; all hardcoded `#dc1e0a`/rgba reds replaced with the `--color-store-accent` theme token (+ `color-mix` for shades).

### LOW — FIXED 2026-10-16
- [x] Admin menu page no longer crashes on `tags: NULL`/non-array — guarded in `admin/menu/page.tsx` mapping (`Array.isArray` fallback `[]`).
- [x] `reorderCategory` tie no-op — fixed by the renormalizing upsert (ties become 1..n).
- [x] Client/server swap-pair divergence — client now overwrites local orders with the server's canonical response.
- [x] Unicode dup check — `validateCategoryName` NFC-normalizes + strips zero-width chars; comparison via `categoryNamesMatch`; rename local state uses the server-saved (normalized) name.
- [x] `updateMenuItem` mass-assignment — field allow-list (see HIGH #1); tests prove `id`/`created_at` are stripped.
- [x] Schema drift read-side: `useMenu.ts` + `admin/menu/page.tsx` now prefer the `category_id` map over the legacy `category` text column (text is only a fallback when `category_id` is null) — renames always propagate.
- [ ] **Deferred (needs a migration + owner confirmation):** unique index on `categories.name` (kills the create/rename TOCTOU race fully); `restaurant_id` columns on `categories`/`menu_items` (multi-tenant door); dropping `menu_items.category TEXT` from `baseline.sql` (harmless while reads prefer `category_id`).

### Verified safe (no action needed)
- Order pricing is server-side: `createOrder` re-prices every line from the DB (`orderActions.ts:122-164`, F18 `normalizeOrderItems`) — client price tampering already guarded.
- All 7 new admin actions verify admin session; queries parametrized; no XSS sinks (no `dangerouslySetInnerHTML` anywhere); upload blocks SVG + enforces 10MB.
- Live DB probe (E2E project `xflxiilggdxwikndxnwq`): 6 items, all tags arrays, 0 null `category_id`, 2 featured, no dup display_orders, `orders.deleted_at` exists.

---

## Menu self-serve overhaul — DONE 2026-10-16 (decision record; findings above)

**Why:** The customer Home page and admin menu depend on data the admin UI cannot produce. Tests pass because they mock the DB, but it's a logical bug: categories can't be created, and "Highly Ordered" depends on `tags` nothing can set.

### Decisions locked (do not re-litigate)

1. **Highly Ordered = MANUAL, multiple dishes.**
   - Owner hand-picks *any number* of dishes to feature on the Home tab (not a single dish).
   - Store in existing `menu_items.tags` JSONB (allow-listed value, e.g. `'Most Ordered'`). **No migration.**

2. **Categories must be fully editable** — this is what actually completes onboarding (owner receives a seeded menu but today can't touch its categories).
   - Scope: **create + rename + reorder + hide/show + delete**.
   - `display_order`: auto = max+1 on create; reorder via up/down.
   - Validation: trim, ≤60 chars, case-insensitive duplicate check.

3. **Delete = real hard delete (standard, like normal apps).**
   - **Dishes:** safe to hard-delete. `order_items.menu_item_id` is `ON DELETE SET NULL` (`supabase/migrations/00000000000000_baseline.sql:170`) and `orders.items` keeps a `{id, name, price, quantity}` snapshot (`src/app/actions/orderActions.ts:359-364`). Consumers read the snapshot, not a `menu_items` join: `printActions.ts:38`, `trackActions.ts:69`, `reportActions.ts:44,56`. Proof: earlier E2E-dish hard delete left `order_items`=118 / `orders`=80 intact.
     - NOTE: current `deleteMenuItem` (`adminActions.ts:418-437`) is a **soft** delete (`is_available=false`) with a "hide" confirm — change to a real delete.
   - **Categories:** hard delete is fine BUT `menu_items.category_id REFERENCES categories(id) ON DELETE SET NULL` (`baseline.sql:70`) → deleting a category **orphans its dishes as uncategorized** ("Other", `page.tsx:37`, `useMenu.ts:105`). Guard: confirm must show the dish count ("This category has N dishes — they'll become uncategorized") and/or offer to move them first. No undo either way — the existing `confirm()` dialog covers it.

4. **HomeFeed fix (`src/components/HomeFeed.tsx:17-20`):** when no dish is featured, **hide** the "Highly Ordered" section (or relabel). Never fall back to showing everything under that heading (current lie: `feed = featured.length > 0 ? featured : items`).

5. **Remove the fake chicken hack** (`src/components/MenuItemCard.tsx:22-23`): hardcoded "120+ orders this week" shown only for chicken-named items.

6. **Hero: restore at the TOP of the Home page, like earlier.**
   - `src/components/Hero.tsx` is currently **dead code — never imported/rendered anywhere** (only match is its own definition, `Hero.tsx:8`). That's why the floating-dish Framer Motion "never comes".
   - Mount `<Hero />` at the top of the Home tab in `src/app/page.tsx`, above `HomeFeed` (only when `activeTab === 'home'`).
   - Use `restaurant.heroImage` (`config/restaurant.ts:12`) instead of the hardcoded `/hero-dish-isolated-pure.png` at `Hero.tsx:154`.
   - Asset exists: `public/hero-dish-isolated-pure.png`.

7. **Onboarding: no change to `onboardingActions.ts`.** It already seeds categories + items from the provided menu (`onboardingActions.ts:83-115`, only when the menu is empty). Owner editability is delivered by decisions 2–3.

### Key facts for next session (verified this session)
- Homepage "Highly Ordered": `HomeFeed.tsx:17-20`. Same tag logic also in `MostOrderedStrip.tsx:20` and `MenuItemCard.tsx:21`.
- Nothing writes `tags`: dish form has only name/price/category/image; `MenuManagementClient.tsx:93` sends `tags: selectedItem?.tags || []`.
- No category write action exists: only `getCategories` (read-only, `adminActions.ts:401`). Category creation happens only in onboarding/seeds/manual DB.
- Existing unbuilt plan (create-only categories + compact toolbar): `docs/plans/2026-10-14-menu-toolbar-category-creation-PLAN.md` — superseded by the scope above.
- `categories`: `id, name, display_order, is_active, created_at` — no unique constraint on name (`baseline.sql:7-13`); app-level dup check needed.
- Customer menu already filters `is_active=true` (`useMenu.ts:29`).

### Files likely touched (to confirm during next-session exploration)
- `src/app/actions/adminActions.ts` — `createCategory`, `updateCategory`, `reorderCategory`, `toggleCategoryActive`, `deleteCategory`; `toggleMenuItemFeatured`; make `deleteMenuItem` a real delete.
- `src/components/admin/CategoryFormModal.tsx` (new) + `MenuManagementClient.tsx` + `MenuItemFormModal.tsx`.
- `src/components/HomeFeed.tsx`, `src/components/MenuItemCard.tsx`.
- `src/app/page.tsx` (mount Hero).
- Tests (both `adminActions.test.ts` and `MenuManagementClient` suites use object-literal `adminActions` mocks that must gain the new action keys).

### Process for next session
brainstorming → spec → user review → `superpowers:writing-plans` → implement. Tiered verify per AGENTS.md.

---

## Menu Management: replace big blocks with extensible cards — IMPLEMENTED 2026-10-16 (`65d81c3`, was marked note-only)

**File:** `src/components/admin/MenuManagementClient.tsx`

**Current state** (lines ~168-214):
- An almost-empty full-width card whose only content is the `Add New Dish` button.
- A big "Delivery Settings" card holding the radius input + `Save Radius` button.

**Wanted:**
- Instead of those two big blocks, make **two simple cards** that do the same thing:
  - Card 1: Add New Dish (opens the dish modal).
  - Card 2: Delivery Radius (input + save).
- Wrap the cards in a **container `div`** so more cards can be dropped in later without touching layout.
- Keep the same behavior — no functional change.

**Constraints:**
- Do NOT implement now — this is a note only.
- No visual/behavior change to the dish modal, price editing, or the actual actions.
- Card container should be a simple responsive grid/flex so adding a card later = one more child element.

_Related: the big "ADD NEW DISH" button + "SAVE RADIUS" block are the two "big things" in the screenshot._