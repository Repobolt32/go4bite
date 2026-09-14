# TASK 0: Setup — git init + verified green baseline

> **Goal workflow task file.** Execute independently. Source plan: `../2026-09-14-delivery-todp-implementation.md` (context/reference only — this file is self-contained).

**Objective:** Initialize git on the green baseline and commit the plan — zero code changes.

**Prerequisite:** None. (First task.)

**Verification criteria (ALL must hold to mark this task complete):**
1. `git log --oneline` shows exactly 2 commits (baseline + plan).
2. `git status` is clean after both commits.
3. `git ls-files | Select-String '\.env$'` → no matches (secrets never committed).
4. `git ls-files | Select-String 'node_modules'` → no matches.
5. Baseline gates verified BEFORE baseline commit: `npm run lint` (0 errors), `npm run build` (passes), `npm run test` (92 files / 1154 tests). If ANY fails: STOP, report — do not commit a red baseline.

**Evidence to record in task completion report:**
- Output of `git log --oneline`
- Output of `git ls-files .env node_modules` (expect empty)
- Test/lint/build summary lines

---
# Delivery ToDP Implementation Plan (Remaining 40%)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the single-restaurant system into a reusable onboarding template: close the remaining ~40% of the delivery spec (delivery-todp.md + onboarding-0-to-1.md Â§1-Â§9) â€” license enforcement (grace + checkout + createOrder), template drift removal, env-driven pricing, cleanup, and the recorded 8-scenario acceptance drill. Success = a new restaurant needs ONLY env changes + APK rename to go live.

**Architecture:** Clone-per-restaurant. License is a central lightweight check (`src/lib/license.ts` already exists: cached 6h, fail-open, 3-day grace). Enforcement gaps are closed at 3 layers: login (authActions), storefront (page + checkout via a new boolean-only server action), and order creation (defense-in-depth inside `createOrder`). Pricing constants move from hardcoded to env-backed with current values as defaults. Template drift (Goodrest strings, brand values in `.env.example`) is removed so the next clone is copy-paste safe.

**Tech Stack:** Next.js App Router (Server Actions), Supabase (per-restaurant + central license DB), Vitest (unit), Electron + Capacitor (owner/rider shells).

**Binding constraints (do not violate):**
- onboarding-0-to-1.md Â§10 anti-scope: NO signup, NO auto-billing, NO custom domains, NO per-restaurant features.
- Pricing: flat â‚¹999/month, no trial, manual renewal.
- COD always works â€” never gated on Razorpay key/SDK readiness.
- Fail-open on license check failure; only `state === 'locked'` rejects orders; `grace` blocks owner login but customers keep ordering.
- Zero regressions: baseline is 92 test files / 1154 tests green, build + lint clean.
- `useCart.ts` storage key `goodrest_cart_v2` is FIXED by prior decision â€” do NOT change (spec line is marked outdated in Task 2.6).
- One commit per phase (git approved in Phase 0).

**Consent legend:** Tasks marked **âš ï¸ CONSENT** delete files â€” the executor must get explicit user confirmation immediately before the delete step, per AGENTS.md.

---

## File Structure (overview of all changes)

| File | Action | Phase |
|---|---|---|
| `.git/` | init repo + baseline commit | 0 |
| `src/app/actions/authActions.ts:58-62` | block `grace` in addition to `locked` | 1 |
| `src/app/actions/licenseActions.ts` | **create** â€” boolean-only public license state | 1 |
| `src/app/checkout/page.tsx` | add lock check + early return | 1 |
| `src/app/actions/orderActions.ts` | locked-rejection gate in `createOrder` | 1 |
| `src/components/LicenseLock.tsx` | customer WhatsApp + optional platform "Renew / Support" link | 1 |
| `src/app/page.tsx:23-30` | switch from `/api/license` fetch to server action | 1 |
| `src/app/api/license/route.ts` | **delete** âš ï¸ CONSENT (state leak; superseded) | 1 |
| `src/tests/unit/actions/licenseActions.test.ts` | **create** | 1 |
| `src/tests/unit/actions/authActions.test.ts` | extend (grace case) | 1 |
| `src/tests/unit/actions/orderActions.test.ts` | extend (locked rejection) | 1 |
| `electron/main.js:234` | tooltip from `NEXT_PUBLIC_RESTO_NAME` | 2 |
| `src/components/CheckoutForm.tsx:112-113` | stale message uses `restaurant.name` | 2 |
| `src/components/CheckoutForm.tsx:894,908-924` | online-pay button conditional on key; COD default; badge removed | 2 |
| `src/app/actions/orderActions.ts:113` | stale message uses `restaurant.name` | 2 |
| `.env.example` | neutral placeholders + `ELECTRON_SERVER_URL` + E2E_MODE warning | 2 |
| `docs/DEPLOY-CHECKLIST.md` | add per-APK rename, pricing envs, â‚¹999 note, license drill, tracker columns | 2 |
| `docs/superpowers/specs/2026-09-12-multi-restaurant-template-design.md:51`, `docs/superpowers/goals/goal-01-identity.md:38` | mark cart-storage-key spec line outdated | 2 |
| `src/lib/pricing.ts:2-17` | 7 constants from env, current defaults | 3 |
| `src/tests/unit/lib/pricing.test.ts` | extend (env cases) | 3 |
| `public/hero-*.png` (9 files) | **delete** âš ï¸ CONSENT (list first) | 4 |
| `docs/VERCEL-DEPLOY-REPORT.md`, `docs/superpowers/goals/goal-02-origins.md` | domain placeholders | 4 |
| `docs/superpowers/drills/<date>-license-drill.md` | **create** â€” recorded 8-scenario drill report | 5 |
| `.env.example` | add `NEXT_PUBLIC_PLATFORM_WHATSAPP` (optional, empty) | 2 |

---

## Phase 0: Setup â€” git init + verified green baseline

**Files:**
- Create: `.git/` (repo root: `E:\desktop\landing-page-restoloop\go4bite-new`)

- [ ] **Step 0.1: Verify git is not initialized and .gitignore covers .env**

Run: `git status`
Expected: "fatal: not a git repository" (or similar).

Run: `Select-String -Path .gitignore -Pattern "^\.env"` 
Expected: a match for `.env` (the file already exists; confirm secrets are excluded). If `.env` is NOT ignored, add `.env` to `.gitignore` BEFORE any `git add`.

- [ ] **Step 0.2: Verify green baseline BEFORE committing**

Run: `npm run lint`
Expected: 0 errors.

Run: `npm run build`
Expected: successful production build.

Run: `npm run test`
Expected: 92 test files passed / 1154 tests passed.

If ANY of these fail: STOP. Do not commit. Report the failure to the user â€” the baseline claim is wrong.

- [ ] **Step 0.3: Initialize repo and commit baseline**

First confirm git identity is configured (fresh machine â€” commits fail without it):

```powershell
git config user.name; if (-not $?) { git config user.name "<your-name>" }
git config user.email; if (-not $?) { git config user.email "<your-email>" }
```

Then:

```powershell
git init
git add -A
git status   # CONFIRM .env and node_modules are NOT staged
git commit -m "chore: green baseline (92 files / 1154 tests) before delivery-todp work"
```

- [ ] **Step 0.4: Commit the plan itself**

```powershell
git add docs/superpowers/plans/2026-09-14-delivery-todp-implementation.md
git commit -m "docs: delivery-todp implementation plan"
```

---


