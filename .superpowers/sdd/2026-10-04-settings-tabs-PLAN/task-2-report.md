# Task 2 Report — DB types (restaurant_profile)

**Branch:** new  
**Base:** 5daebb8  
**Task brief:** `.superpowers/sdd/2026-10-04-settings-tabs-PLAN/task-2-brief.md`

## What changed

Added `restaurant_profile` entry to `public.Tables` in `src/types/database.types.ts`, mirroring `restaurant_payment_settings` nesting/Relationships shape exactly. Covers the 10 text columns (`name`, `email`, `phone`, `address`, `city`, `state`, `pincode`, `gstin`, `fssai_license`, `iso_license`) + `restaurant_id UUID PK FK → restaurants.id` + `updated_at TIMESTAMPTZ NOT NULL`, per `supabase/migrations/20261004020000_restaurant_profile.sql`.

- `Row`: `restaurant_id: string` (required), 10 optional business/tax fields `string | null`, `updated_at: string` (NOT NULL).
- `Insert`: `restaurant_id: string` (required), optional fields `?: string | null`, `updated_at?: string`.
- `Update`: all fields optional `?: string | null` / `?: string` (restaurant_id optional per update convention).
- `Relationships`: single FK `{ foreignKeyName: "restaurant_profile_restaurant_id_fkey", columns: ["restaurant_id"], isOneToOne: true, referencedRelation: "restaurants", referencedColumns: ["id"] }` — mirrors `restaurant_payment_settings` (isOneToOne true, PK → restaurants).

No other files touched.

## Files touched

- `src/types/database.types.ts` (modified, +52 lines, inserted `restaurant_profile` block between `restaurant_payment_settings` and `restaurant_settings`)

Untouched per scope guard: `src/app/actions/*`, `src/components/admin/*`, `supabase/migrations/*`, `src/app/admin/settings/page.tsx`.

## Verification commands run and output

### 1. `npm run lint`

```
> Resto@0.1.0 lint
> eslint

/home/ubuntu/go4bite-new/src/tests/unit/actions/menuImportActions.test.ts
  23:43  warning  Expected an assignment or function call and instead saw an expression  @typescript-eslint/no-unused-expressions
/home/ubuntu/go4bite-new/src/tests/unit/actions/onboardingActions.test.ts
  53:43  warning  Expected an assignment or function call and instead saw an expression  @typescript-eslint/no-unused-expressions
/home/ubuntu/go4bite-new/src/tests/unit/components/MapPinPicker.test.tsx
  2:26  warning  'fireEvent' is defined but never used. Allowed unused vars must match /^_/u  @typescript-eslint/no-unused-vars
/home/ubuntu/go4bite-new/src/tests/unit/lib/setupGate.test.ts
  8:43  warning  Expected an assignment or function call and instead saw an expression  @typescript-eslint/no-unused-expressions
/home/ubuntu/go4bite-new/src/tests/unit/scripts/clone-lib.test.mjs
  2:50  warning  'renameElectronPackage' is defined but never used. Allowed unused vars must match /^_/u  @typescript-eslint/no-unused-vars

✖ 5 problems (0 errors, 5 warnings)
```

Result: **0 errors, 5 pre-existing warnings, 0 warnings in touched file** — gate passes.

### 2. `npx tsc --noEmit`

```
EXIT:0
```

Result: clean, no output.

### 3. `npm run build` (type gate, per §1.7 lint does NOT typecheck)

```
> Resto@0.1.0 build
> next build

▲ Next.js 16.3.7 (Turbopack)
✓ Compiled successfully in 14.1s
  Running TypeScript ...
  Finished TypeScript in 17.0s ...
✓ Generating static pages using 1 worker (18/18) in 894ms
...
Route (app)
┌ ○ /
├ ƒ /admin/settings
...
○  (Static)   prerendered as static content
ƒ  (Dynamic)  server-rendered on demand
```

Result: **exit 0, Compiled successfully, TypeScript finished, 18/18 static pages**.

### 4. Forbidden-literal scan

```
grep -n "919876543210\|Gaya\|goorest" src/types/database.types.ts
→ no forbidden literals
grep -n "restaurant_profile" src/types/database.types.ts
→ 722:      restaurant_profile: {
→ 767:            foreignKeyName: "restaurant_profile_restaurant_id_fkey"
```

## Self-review notes

- **Strict TS:** No `any` introduced; all fields typed `string` / `string | null` with `?` optionality matching Supabase generator conventions. Verified via `npx tsc --noEmit` (exit 0) and `npm run build` (TypeScript pass).
- **Style mirror:** Nesting `Row`/`Insert`/`Update`/`Relationships` matches `restaurant_payment_settings` at `src/types/database.types.ts:690` verbatim (same 4-key nesting, same Relationships array object shape with `foreignKeyName`, `columns`, `isOneToOne`, `referencedRelation`, `referencedColumns`). Columns ordered alphabetically to match supabase generator's alphabetical output (as seen in payment_settings), which also matches the generator pattern any downstream tooling expects.
- **PK semantics:** `isOneToOne: true` correct because `restaurant_id` is `PRIMARY KEY` (one profile per restaurant), same as payment_settings PK shape.
- **Template neutrality:** No restaurant-specific values (names, coordinates, URLs, package IDs) introduced — only column names and FK metadata. Migration remains renderer-neutral per AGENTS.md.
- **Scope guard:** Diff touches only `src/types/database.types.ts`; does not modify `PaymentsSettingsForm`, `ChangePasswordForm`, or `paymentSettingsActions`.
- **No subagents dispatched** per task constraint; self-reviewed only.

## Commit

- `feat(db): restaurant_profile DB types (service-role table)` on branch `new` (parent 5daebb8) — committed after verification, not pushed.
