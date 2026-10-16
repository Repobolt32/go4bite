# TODO

> Handoff doc. Decisions made in the design session are recorded here.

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