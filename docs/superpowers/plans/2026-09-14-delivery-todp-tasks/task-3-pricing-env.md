# TASK 3: Env-driven pricing constants

> **Goal workflow task file.** Execute independently. Source plan: `../2026-09-14-delivery-todp-implementation.md` (context/reference only — this file is self-contained).

**Objective:** Move all 7 pricing constants in `src/lib/pricing.ts` from hardcoded to env-backed (`envInt()` helper), keeping export names/shapes identical, current values as defaults, `logger.warn` on invalid env values.

**Prerequisite:** Task 0 complete (green baseline). Independent of Tasks 1-2 in content, but execute in order to keep one-commit-per-phase history.

**Verification criteria (ALL must hold to mark this task complete):**
1. `src/tests/unit/lib/pricing.test.ts` includes the 3 new env tests (defaults-when-unset, env-overrides, invalid→default+warn) and all pass.
2. Export names unchanged — `rg -n "DELIVERY_FEE_SLABS|AFTER_5KM_BASE|AFTER_5KM_PER_KM|DEAD_MILES_PER_KM|BONUS_6_ORDERS|BONUS_10_ORDERS" src/lib/pricing.ts` shows all 6 exports with `envInt(...)` wrappers.
3. `rg -n "envInt" src/lib/pricing.ts` → helper defined + used.
4. `rg -n ":30|:35|:45" src/lib/pricing.ts` → defaults 30/35/45 still present as envInt fallbacks (current pricing preserved).
5. Full suite green: `npx vitest run src/tests/unit` — zero regressions (pricing is used by order totals; any importer breakage shows here).
6. `npm run lint && npm run build` green.
7. `git status` clean; exactly ONE new commit ("feat(pricing): ...").

**Evidence to record:**
- pricing.test.ts vitest summary
- Full unit suite summary
- Lint/build exit lines
- `git log --oneline -3`

---
## Phase 3: Env-driven pricing constants

### Task 3.1: `pricing.ts` constants from env

**Files:**
- Modify: `src/lib/pricing.ts:2-17`
- Test: `src/tests/unit/lib/pricing.test.ts` (extend; create if missing)

Export names and shapes stay EXACTLY the same (importers must not change). Invalid/unset env â†’ current hardcoded default; invalid values â†’ default + `logger.warn`.

- [ ] **Step 1: Write the failing tests**

In `src/tests/unit/lib/pricing.test.ts`, add:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { logger } from '@/lib/logger';
import * as pricing from '@/lib/pricing';

const ORIGINAL_ENV = { ...process.env };

describe('pricing env configuration', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('falls back to current defaults when env is unset', async () => {
    delete process.env.DELIVERY_FEE_UPTO_2KM;
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.DELIVERY_FEE_SLABS).toEqual({ UPTO_2KM: 30, UPTO_3KM: 35, UPTO_5KM: 45 });
    expect(mod.AFTER_5KM_BASE).toBe(15);
    expect(mod.AFTER_5KM_PER_KM).toBe(7);
    expect(mod.DEAD_MILES_PER_KM).toBe(2);
    expect(mod.BONUS_6_ORDERS).toBe(100);
    expect(mod.BONUS_10_ORDERS).toBe(200);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reads overrides from env', async () => {
    process.env.DELIVERY_FEE_UPTO_2KM = '40';
    process.env.BONUS_6_ORDERS = '150';
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.DELIVERY_FEE_SLABS.UPTO_2KM).toBe(40);
    expect(mod.BONUS_6_ORDERS).toBe(150);
  });

  it('warns and uses default for invalid env values', async () => {
    process.env.AFTER_5KM_BASE = 'not-a-number';
    vi.resetModules();
    const mod = await import('@/lib/pricing');
    expect(mod.AFTER_5KM_BASE).toBe(15);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('AFTER_5KM_BASE'),
    );
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/tests/unit/lib/pricing.test.ts`
Expected: FAIL â€” env override case fails (values are hardcoded); possibly the logger-warn case too.

- [ ] **Step 3: Implement**

In `src/lib/pricing.ts`, replace lines 2-17 with:

```ts
import { logger } from '@/lib/logger';

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed < 0) {
    logger.warn(
      `[pricing] invalid ${name}="${raw}", falling back to default ${fallback}`,
    );
    return fallback;
  }
  return parsed;
}

export const DELIVERY_FEE_SLABS = {
  UPTO_2KM: envInt('DELIVERY_FEE_UPTO_2KM', 30),
  UPTO_3KM: envInt('DELIVERY_FEE_UPTO_3KM', 35),
  UPTO_5KM: envInt('DELIVERY_FEE_UPTO_5KM', 45),
} as const;
export const AFTER_5KM_BASE = envInt('AFTER_5KM_BASE', 15);
export const AFTER_5KM_PER_KM = envInt('AFTER_5KM_PER_KM', 7);
export const DEAD_MILES_PER_KM = envInt('DEAD_MILES_PER_KM', 2);
export const BONUS_6_ORDERS = envInt('BONUS_6_ORDERS', 100);
export const BONUS_10_ORDERS = envInt('BONUS_10_ORDERS', 200);
```

Keep everything below line 17 (fee/bonus calculation functions) untouched. If `logger` was already imported in this file, do not duplicate the import.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/tests/unit/lib/pricing.test.ts`
Expected: PASS.

- [ ] **Step 5: Full regression â€” pricing is used by order totals**

Run: `npx vitest run src/tests/unit`
Expected: all green (export names/shapes unchanged â†’ no importer churn).

### Phase 3 commit

- [ ] **Step 3.2: Full gate + commit**

Run: `npm run lint && npm run build && npm run test`
Expected: all pass.

```powershell
git add -A
git commit -m "feat(pricing): source fee/bonus constants from env with current defaults"
```

---


