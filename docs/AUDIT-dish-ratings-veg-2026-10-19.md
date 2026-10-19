# Audit & Fix Plan — Verified Dish Ratings + Veg/Non-Veg Feature

**Date:** 2026-10-19
**Scope:** Two recently added features:
1. Verified Customer Dish Ratings (`dish_ratings`)
2. Veg / Non-Veg marks + "Veg only" menu filter (`is_veg`)

**Method:** Read source, migrations, auth/session flow, and the real (non-mocked) wiring.
Unit tests were reviewed but treated as *evidence of intent only* — they mock `supabaseAdmin`
and the migration tests only regex-match SQL text, so passing tests prove nothing about runtime
DB behavior or server endpoints.

**Verdict:** The **Veg feature is genuinely implemented** end-to-end (not test-only). The
**Ratings feature is implemented but is missing one required integrity check** and several
hardening/robustness items. Details below.

---

## 1. Confirmed findings

Legend: ✅ = personally verified in source during this audit; 🔎 = found by a sub-audit and
spot-checked (file:line cited). Severity is this auditor's, adjusted where a sub-audit overstated.

### Ratings

| # | Finding | Severity | Evidence | Exploit / impact |
|---|---------|----------|----------|------------------|
| R1 ✅ | **`submitDishRatings` never verifies the dish belongs to the order.** Validates `menuItemId` is a UUID but never checks `order.items` containment. | **HIGH** | `src/app/actions/ratingActions.ts:29-67` | With any one *delivered* order of your own, call `submitDishRatings(orderId, [{ menuItemId: <any public menu id>, rating: 1 }])`. Dish IDs are public via `getMenuData()` (`src/app/actions/menuActions.ts:22`, `select('*')`). Pollutes averages/reviews once threshold is met. Violates "rate only the dishes you ordered". |
| R2 ✅ | **No rate limit on `submitDishRatings` / `getOrderRatings`.** `rateLimit` is imported but only used by `getDishRatingSummary`. | **MEDIUM-HIGH** | `ratingActions.ts:20-108` (no call) vs `:114-116` | Unthrottled rating spam / order-rating read enumeration with a valid session. Note the limiter itself is in-memory per-instance (`src/lib/rateLimit.ts:35-46`) — accepted BUG-003, not global. |
| R3 🔎 | **Unbounded table scans in the two aggregate readers.** Both `select()` the entire `dish_ratings` table with no `.limit()`/`.range()`/`GROUP BY`. | **MEDIUM** | `ratingActions.ts:123` (`getDishRatingSummary`), `:154-155` (`getDishRatingBreakdown`) | (a) PostgREST/Supabase caps rows (default ~1000) → **silent truncation → wrong averages** once ratings exceed the cap. (b) Pulls all rows into Node heap for JS aggregation. (c) `getDishRatingBreakdown` has no rate limit at all. |
| R4 🔎 | **No cap on `ratings[]` array length.** Only checks `length === 0`. | **MEDIUM** | `ratingActions.ts:26-37` | One call can upsert thousands of rows (max dishes per order is ≤20 per `validation.ts`). Also allows duplicate `menuItemId` entries in one payload. |
| R5 ✅ | **No DB `CHECK` on `rating_display_threshold`** — server-only 1–50 guard. | **LOW-MEDIUM** | `supabase/migrations/20261018000400_add_rating_threshold.sql:3`; guard `settingsActions.ts:50-57` | A `0`/negative written via `psql`/service-role bypasses the guard; `getDishRatingSummary` (`ratingActions.ts:120-121`) does not clamp → `0` shows every 1-review dish. |
| R6 ✅ | **`dish_ratings` inherits `SELECT` grant to `anon`/`authenticated`** and is never revoked. | **MEDIUM (hardening)** | `20261018000300_create_dish_ratings.sql:19-23` (no REVOKE); `ALTER DEFAULT PRIVILEGES` in `20260918000002_fix_role_grants.sql:9-10` | RLS policy is `TO service_role` only, so anon is denied *today*. But unlike `orders`/`riders`, this table has no explicit `REVOKE` — one `DISABLE RLS`/future view away from leaking. No `anon` integration probe covers `dish_ratings`. |
| R7 🔎 | **`submitDishRatings` revalidates the wrong paths.** Only `revalidatePath('/track/order/<id>')`. | **LOW** | `ratingActions.ts:74` | New ratings don't refresh the menu star badges (`/`) or the admin ratings page until remount/navigation. |
| R8 🔎 | **`useDishRatings` fetches once per mount, never refreshes.** | **LOW** | `src/hooks/useDishRatings.ts:9-15` | Star badges stale until hard refresh even after `updateAppSettings` revalidates `/`. |
| R9 🔎 | **`comment` stored raw** (`trim()` only) while other user strings go through `sanitizeString`. | **LOW (defense-in-depth)** | `ratingActions.ts:62`; contrast `orderActions.ts:35,349-350` | Safe today because React JSX auto-escapes (`DishRatingsPanel.tsx:72`); any future `innerHTML`/API consumer inherits a stored payload. No test asserts escaping. |
| R10 🔎 | **Client/server comment-length mismatch:** client `maxLength={200}`, server allows 500. | **NIT** | `DishRatingPrompt.tsx:82` vs `ratingActions.ts:34` | A direct call can store 201–500 chars; admin panel renders without truncation → layout overflow. |
| R11 ✅ | **`dish_ratings` has no `restaurant_id`** (multi-tenant door). | **LOW** | `20261018000300_create_dish_ratings.sql:3-10` | Clone-per-restaurant is fine now; violates the AGENTS.md "keep multi-tenant doors open" intent. `menu_items` also lacks it (pre-existing). |
| R12 🔎 | **Unique index `(order_id, menu_item_id)` is NULL-distinct** → idempotency does not hold for `ON DELETE SET NULL` rows. | **LOW (theoretical)** | `20261018000300_*.sql:6,13-14`; `ratingActions.ts:67` | *A sub-audit called this HIGH — corrected here:* the app always sends a UUID, and re-rating a deleted dish fails on FK, so there is **no path through the app** to create duplicate NULL rows. Only direct DB writes are affected. |
| R13 🔎 | **Editing a rating is unreachable in the UI.** Server supports update (upsert), but `done=true` is set whenever any rating exists, replacing the form with "Thanks for rating!". | **LOW (UX/spec gap)** | `DishRatingPrompt.tsx:19-32,59-60` | Spec says customers can change 4★→5★; only the API allows it, not the app. |
| R14 ✅ | **`getOrderTrackingData` / `getOrderById` are session-free and return full PII + ordered `items`.** | **MEDIUM** | `trackActions.ts:203-260`, `:110-131` | "Bearer-capability" by design (documented `:103-109`) — but the order UUID (leaked URL, proxy log, screenshot) is the only barrier, and `getOrderById` has **no rate limit at all**. Item IDs revealed here also feed R1. |

### Veg / Non-Veg

| # | Finding | Severity | Evidence | Impact |
|---|---------|----------|----------|--------|
| V1 🔎 | **Admin dish card shows only the colored square, no inner dot/triangle** (customer card has it). | **LOW (cosmetic)** | `MenuManagementClient.tsx:506-511` vs `MenuItemCard.tsx:60-64` | Visual inconsistency with the FSSAI mark spec. |
| V2 ✅ | **"Veg only" filter is client-side only**; server returns all items. | **INFO** | `src/lib/menuFilter.ts:1-2`; `page.tsx:29` | Acceptable design; just means the filter is not a security boundary (it isn't meant to be). |
| V3 🔎 | **`select('*')` fragility** in menu reads — relies on `*` including `is_veg`. | **LOW** | `menuActions.ts:22`, `useMenu.ts:93`, `admin/menu/page.tsx:10` | A future column allow-list change could silently drop `is_veg` and make every dish render as veg. |
| V4 🔎 | **Home tab has no toggle pill** — the filter applies there but the control lives only on the Menu tab. | **NIT** | `HomeFeed.tsx` (no props) vs `MenuView.tsx:41-49` | Minor UX inconsistency. |

> Not a finding: no hardcoded restaurant names/coordinates/secrets were introduced by either
> feature. `template-drift.test.ts` passes; `seed.sql` sets `is_veg` explicitly per template rules.

---

## 2. What is verified GOOD (do not "fix")

- Veg marks render correctly; `is_veg ?? true` and `filterVegItems(... !== false)` agree, so `null/undefined` safely → **veg**.
- **Cart isolation is real:** `CartView`/`CheckoutSummary`/`useCart` read raw `items`; only `visibleItems` is filtered (`page.tsx:29,66,82,96`).
- Admin create/update genuinely persist `is_veg` with type validation (`adminActions.ts:452,529-531`); form defaults to Veg and edit hydrates saved value (`MenuItemFormModal.tsx:77,83-93`).
- Ratings ownership + `delivered`-only + 1–5 integer + comment ≤500 are enforced (`ratingActions.ts:31-56`).
- No weak/default `JWT_SECRET` (`auth.ts:5-14` throws if missing).
- `orderIds` are **not** forgeable: server-signed HS256; appended only from the DB-generated order UUID (`orderActions.ts:426-441`); cookie is HttpOnly.
- Admin ratings page/action are double-gated by `verifyAdminSession` (`admin/ratings/page.tsx:9`, `ratingActions.ts:151`); nav link exists (`admin/layout.tsx:361`).
- Migration runner includes both rating migrations, guarded by `runnerCoverage.test.ts`.

---

## 3. Fix plan (prioritized)

### P0 — Integrity (blocks calling ratings "trustworthy")
1. **Enforce dish membership.** In `submitDishRatings`, load `orders.items` for `orderId` and reject
   any `menuItemId` not present (also implicitly caps `ratings[]` to items ordered). Return a clear error.
2. **Cap `ratings[]` length** (e.g. `≤ order.items.length` or a hard `≤ 20`).

### P1 — Hardening / correctness
3. **Add rate limiting** to `submitDishRatings` and `getOrderRatings` (and `getOrderById`), mirroring
   `getDishRatingSummary`'s pattern.
4. **New migration:**
   ```sql
   ALTER TABLE public.app_settings
     ADD CONSTRAINT chk_rating_threshold CHECK (rating_display_threshold BETWEEN 1 AND 50);
   REVOKE ALL ON public.dish_ratings FROM PUBLIC, anon, authenticated;
   GRANT ALL ON public.dish_ratings TO service_role;
   ```
5. **Push aggregation to the DB** (or paginate) for `getDishRatingSummary`/`getDishRatingBreakdown`
   to avoid the ~1000-row truncation that produces **wrong averages**.

### P2 — Robustness / UX / ops
6. Add `revalidatePath('/')` (and optionally `/admin/ratings`) after a successful rating submit.
7. Make `useDishRatings` refresh (SWR/revalidate) or accept staleness explicitly.
8. Sanitize `comment` on write (reuse `sanitizeString`) and align client `maxLength` with the 500 server cap.
9. Fix admin veg mark to include the inner dot/triangle (extract a shared `VegMark` component).
10. Add a Home-tab affordance for the "Veg only" toggle, or document that it lives on Menu only.
11. Plan a `restaurant_id` column on `dish_ratings` (and `menu_items`) before multi-tenant.
12. Prefer explicit `select('*, is_veg')` (or a column list) over bare `*` in menu reads.

### Non-blocking clarification
- R11/R12: document the accepted v1 edges (no tenant key; NULL-distinct) in `.planning/` rather than
  changing schema now.

---

## 4. Test coverage gaps (all currently unproven at runtime)

Existing tests are **regex-only** (migrations) or **fully mocked** (`supabaseAdmin` mocked), so none of
the following has real coverage:

| Gap | Should be proven by |
|-----|---------------------|
| Rating a dish **not** in the order is rejected (R1) | unit/integration on `submitDishRatings` with item absent from `orders.items` |
| Rate limiting on `submitDishRatings`/`getOrderRatings` (R2) | denial test (31st call in 60s → "Too many requests") |
| Row-cap / truncation correctness of `getDishRatingSummary` (R3) | integration with >1000 rows |
| Oversized `ratings[]` rejected (R4) | unit |
| Threshold `-1`, `NaN`, `1.5`, `51` rejected; `1`/`50` accepted (R5) | extend `settingsActions.test.ts` (only `0` is tested today) |
| Deleted dish survives in admin breakdown (ON DELETE SET NULL) | live-DB integration: insert rating → delete dish → `getDishRatingBreakdown` |
| `anon` cannot read/insert `dish_ratings` (R6) | add `dish_ratings` to `src/tests/integration/rls/anon.test.ts` |
| "Veg only" actually hides non-veg in the **rendered Home page** (V2) | render `Home`, toggle, assert non-veg card absent |
| UI rating **edit** (4★→5★) (R13) | `DishRatingPrompt` with `getOrderRatings` returning existing rating |
| `sanitizeString`/escaping for `comment` (R9) | render a comment containing `<>` |
| Revalidation after submit (R7) | assert `revalidatePath('/')` called |

Suggested new artifacts:
- `src/tests/unit/actions/submitDishRatings.membership.test.ts`
- `src/tests/unit/actions/ratingRateLimit.test.ts`
- `src/tests/integration/dish-ratings.integration.test.ts` (live DB: truncation, delete-survival, RLS)
- `src/tests/unit/app/home-veg-filter.test.tsx`

---

## 5. Suggested execution order

1. P0 membership + cap (R1, R4) + tests.
2. P1 migration (R5, R6) + rate limits (R2) + DB aggregation (R3) + tests.
3. P2 cleanups (R7–R10, V1, V3).
4. Document accepted v1 edges (R11, R12, R14) in `.planning/`.

> Note: `src/lib/razorpay.ts` and auth code require approval per AGENTS.md — this plan does **not**
> modify `src/lib/auth.ts`; R14 is documented, not changed.
