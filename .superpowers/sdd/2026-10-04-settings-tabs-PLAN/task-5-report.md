# Task 5 Report — RestaurantInfoForm (Information form)

**Commit:** pending `feat(admin): RestaurantInfoForm — owner-kept business identity card` on top of `b94bebc`
**Base:** `b94bebc`
**Date:** 2026-10-04
**Status:** PASS

## Summary

Created `src/components/admin/RestaurantInfoForm.tsx` as a `'use client'` owner-kept business identity card matching the PaymentsSettingsForm/ChangePasswordForm patterns. Loads via `getRestaurantProfile()` with cancelled flag, saves via `saveRestaurantProfile()` with all 10 fields, surfaces server error authoritatively, pushes toast and re-fetches on success, renders error/success blocks identical to ChangePasswordForm. Layout is max-w-3xl rounded-2xl card with md two-column grid, required ★ markers, optional suffix normal-case, heading `Basic information`, description, and `Save information` button.

## What Changed

- Created `src/components/admin/RestaurantInfoForm.tsx` (222 lines):
  - `'use client'`, `useState` per field (10 fields + loading/submitting/error/success), `useEffect` load via `getRestaurantProfile()` with `cancelled` flag, `loading` flag, `useToast().push` on success.
  - Card `max-w-3xl space-y-4 bg-white p-6 rounded-2xl border border-slate-200`.
  - Heading `Basic information` + description "This information is kept for the owner's records only and is not used anywhere else in the app." (scope guard §0).
  - Grid `grid grid-cols-1 md:grid-cols-2 gap-6`: left Business details (name★, email★, phone★, address★, city★, state★, pincode★), right Tax & licences (gstin★, fssai_license (optional), iso_license (optional)).
  - Labels `block text-xs font-bold uppercase text-slate-500`, inputs `w-full mt-1 p-3 border border-slate-200 rounded-xl text-slate-900` (gstin/fssai mono), optional suffix `<span className="normal-case font-medium">(optional)</span>` matching PaymentsSettingsForm.tsx:200.
  - Error `role="alert" class="text-sm text-red-600 bg-red-50 border border-red-100 p-3 rounded-xl"`, success `role="status" class="text-sm text-green-700 bg-green-50 border border-green-100 p-3 rounded-xl"` matching ChangePasswordForm.tsx:51-60.
  - Submit button `w-full py-3 bg-store-accent text-white rounded-2xl font-black disabled:opacity-50` label `Save information`, disabled when `submitting || loading`.
  - On submit: clears error/success, calls `saveRestaurantProfile` with all 10 fields (server authoritative — surfaces `res.error` in red block, no clear on failure), on success pushes toast + sets green block + re-fetches via `getRestaurantProfile()` so hard reload shows persisted values.
  - No PAN field, no extra gateways, no forbidden literals.

## Files Touched

| File | Action |
|------|--------|
| `src/components/admin/RestaurantInfoForm.tsx` | created |

No modifications to `PaymentsSettingsForm.tsx`, `ChangePasswordForm.tsx`, `restaurantProfileActions.ts`, `page.tsx`, or migrations.

## Verification Commands & Output

### Lint — 0 errors

Command: `npm run lint`

Output:
```
> Resto@0.1.0 lint
> eslint

/home/ubuntu/go4bite-new/src/tests/unit/actions/menuImportActions.test.ts
  23:43  warning  Expected an assignment or function call and instead saw an expression  @typescript-eslint/no-unused-expressions
...
✖ 5 problems (0 errors, 5 warnings)
```

0 errors. All 5 warnings pre-existing, none attributable to `RestaurantInfoForm.tsx`.

### Build — pass (type gate)

Command: `npm run build`

Output:
```
> Resto@0.1.0 build
> next build
▲ Next.js 16.3.7 (Turbopack)
✓ Compiled successfully in 1769ms
  Running TypeScript ...
  Finished TypeScript in 6.8s ...
✓ Generating static pages using 1 worker (18/18) in 740ms
...
Route (app)
...
ƒ /admin/settings
...
```

Build exit 0. `RestaurantInfoForm.tsx` type-clean (typed profile data via explicit object type, no `any`).

### Forbidden literals / PAN check

- `rg -n "PAN|pan" src/components/admin/RestaurantInfoForm.tsx` — no matches (PAN deliberately absent).
- `rg -n "919876543210|98765 43210|Gaya|goodrest-claude" src/components/admin/RestaurantInfoForm.tsx` — no matches.
- `rg -n "restaurant_profile" src/components/admin/RestaurantInfoForm.tsx` — only via imported action, not table literal.

## Concerns / Follow-ups

- No supabase db push run per brief (form only). RLS/persistence verified by server action tests in Task 3.
- Page wiring (`src/app/admin/settings/page.tsx` tab restructure) deferred to Task 4/9 slice; this form is import-ready and not yet rendered.
