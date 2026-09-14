# Goal 1 — Env-Driven Restaurant Identity

**Wave:** 1 (no dependencies — run in parallel with Goals 2, 3, 4, 6)

## Objective

Replace every hardcoded `Goodrest` / `Gaya` / `70+ years` customer-facing string with values read from `NEXT_PUBLIC_RESTO_*` env vars via a single typed module `config/restaurant.ts`, so the same codebase brands any restaurant with zero code changes. App must work with generic defaults when no vars are set.

## Execute

Follow **Task 1 (lines 26–235)** of `docs/superpowers/plans/2026-09-12-multi-restaurant-template.md` step by step, including its TDD steps (failing test → implementation → passing test). Do not skip steps. Full spec context: `docs/superpowers/specs/2026-09-12-multi-restaurant-template-design.md`.

## Constraints

- TypeScript strict, no `any`.
- Server Actions keep `{ success, data?, error? }` shape.
- Placeholders only — never commit real credentials.
- Hero image stays hardcoded (`/hero-dish-isolated-pure.png`). Payment logic untouched.
- Touch ONLY the files listed in Task 1's **Files** block. If another file must change, stop and report instead.

## Verification criteria (all must pass — show command output as evidence)

1. `npm run test -- src/tests/unit/config/restaurant.test.ts` → **2 tests PASS** (defaults + env override).
2. `npm run lint` → exit 0.
3. `npm run build` → succeeds.
4. `npm run test` (full unit suite) → all PASS, zero failures.
5. Hardcoded-string sweep — run and show empty output:
   ```powershell
   Select-String -Pattern "Goodrest|GOODREST|Gaya's finest|Serving Gaya" src/app/layout.tsx, src/components/Header.tsx, src/components/Hero.tsx, src/components/CheckoutForm.tsx, src/components/OrderTracker.tsx, src/components/MenuSkeleton.tsx, src/app/admin/settlements/page.tsx, src/app/admin/login/page.tsx, src/hooks/useCart.ts
   ```
   (No matches expected. Pre-existing component tests that snapshot old strings must be updated to config-derived values, per Task 1 Step 6.)
6. `git log --oneline -1` shows `feat: env-driven restaurant identity via config/restaurant.ts`, and `git status --porcelain` is clean.

## Success criteria

- `config/restaurant.ts` exists at repo root with fields `name, tagline, phone, city, yearsTagline, heroImage`.
- Setting `NEXT_PUBLIC_RESTO_NAME=Sharma Biryani` + `NEXT_PUBLIC_RESTO_CITY=Patna` rebrands logo, metadata, hero copy, checkout, tracker footer, admin login/settlements; unsetting them yields generic branding with no city/heritage claims.
~~- Cart storage key derives from restaurant name (no cross-restaurant cart leakage on one origin).~~ **OUTDATED (2026-09-14):** fixed key `goodrest_cart_v2` is a deliberate decision — per-origin storage + per-clone deploys make name-derivation unnecessary; ~10 tests pin this key. No code change.
