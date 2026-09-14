# Delivery ToDP Implementation — Task Index (Goal Workflow Entry Point)

> **GOAL COMPLETE WHEN:** Task 5's verification criteria all hold — drill report exists with 8/8 scenarios PASS, final `lint && build && test` green, all commits present in `git log`, both ⚠️ consent gates quoted. Until then: execute the next incomplete task in order (0→5). On a failed criterion: STOP, report, do not improvise.

> **Master plan (full context):** `../2026-09-14-delivery-todp-implementation.md` — read once for background, then work ONLY from the task files below to keep context small.

**Goal:** Turn the single-restaurant system into a reusable onboarding template: close the remaining ~40% of the delivery spec. Success = a new restaurant needs ONLY env changes + APK rename to go live.

**Execution order (strict):** Task 0 → 1 → 2 → 3 → 4 → 5. Each task file is self-contained: objective, exact files, TDD steps with code, verification criteria, evidence checklist.

| # | Task file | Scope | Commit |
|---|-----------|-------|--------|
| 0 | `task-0-setup.md` | git init + verified green baseline + plan commit | `chore: green baseline...` + `docs: ...plan` |
| 1 | `task-1-license-enforcement.md` | grace login block, licenseActions.ts, checkout lock, createOrder gate, LicenseLock links, retire /api/license ⚠️ | `feat(license): ...` |
| 2 | `task-2-template-drift.md` | electron tooltip, Goodrest strings, online-pay gating + COD default, .env.example neutralization, clone checklist | `chore(template): ...` |
| 3 | `task-3-pricing-env.md` | 7 pricing constants from env, defaults preserved | `feat(pricing): ...` |
| 4 | `task-4-cleanup.md` | 9 hero PNGs ⚠️ + doc domain placeholders | `chore(cleanup): ...` |
| 5 | `task-5-acceptance-drill.md` | 8-scenario drill + report + final gate | `docs(drill): ...` |

## Global rules (apply to every task)

1. **Verification before completion** — a task is done only when its Verification criteria ALL hold AND the evidence is recorded. "I think it works" = not done.
2. **One commit per phase** — 8 commits total (2 in Task 0, 1 each after).
3. **⚠️ CONSENT gates** — Tasks 1 (route deletion) and 4 (9 PNGs) require explicit user confirmation quoted in the evidence before `git rm`. No consent = task PARTIAL, move on.
4. **Zero regressions** — baseline is 92 test files / 1154 tests; every task's full-suite run must stay green.
5. **§10 anti-scope (binding)** — no signup, no auto-billing, no custom domains, no per-restaurant features.
6. **Locked decisions** — COD never gated on Razorpay; fail-open ONLY on central-unreachable (missing row = fail-closed); `goodrest_cart_v2` storage key stays.
7. **Context hygiene** — after completing a task, start the next one from ITS file only; do not carry the full master plan in context.

## Open item (user input pending)

- Landing-page URL → fills `<DEPLOY-DOMAIN>` placeholders (Task 2.4 `.env.example`, Task 4.2 docs). Blocks nothing else.
