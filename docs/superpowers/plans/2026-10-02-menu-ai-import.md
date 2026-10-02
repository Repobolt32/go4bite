# Menu Photo → AI Auto-Menu — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Inside `/setup`, upload/paste photos of a menu → Gemini reads them → editable draft (dishes + prices + categories) → explicit "Use this menu" saves it into the provisioning payload. Never auto-save.

**Architecture:** Client compresses photos → server action (setup-gated, rate-limited) sends base64 parts to the Gemini `generateContent` REST API with a strict JSON response schema → pure parser normalizes to `MenuDraftItem[]` → review table in the form → stored as `input.menuDraft`, consumed by `provisionRestaurant` (already implemented in onboarding-pipeline plan, Task 3).

**Tech Stack:** Next.js server actions, Gemini REST (no SDK), Canvas API for client-side compression, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-02-five-minute-onboarding.md` — decision **D7** (Gemini, human-gated, ≤4 photos, sample-menu fallback).
**Depends on:** `docs/superpowers/plans/2026-10-02-onboarding-pipeline.md` (Tasks 2-4: `MenuDraftItem`, `OnboardingInput.menuDraft`, `OnboardingForm`).

## Global Constraints

- Server actions return `{ success, data?, error? }`; strict TS, no `any`.
- Never auto-save: the AI result only ever lands in form state until "Use this menu".
- No API key on the client: `GEMINI_API_KEY` is server-only (no `NEXT_PUBLIC_` prefix).
- Every task ends green: `npm run build && npm run test && npm run lint`.
- Commit style: `type(scope): summary`.

---

## Task → Verification Criteria Map

VCs are defined in spec §9 (`docs/superpowers/specs/2026-10-02-five-minute-onboarding.md`).
Full gates VC-21…VC-24 run at the end of every task; VC-1/VC-2 (setup gate, action
contract) come from the onboarding-pipeline plan this plan depends on.

| Task | VCs verified |
|------|--------------|
| 1 | VC-13 |
| 2 | VC-14 (runs behind the VC-1 gate; rate-limit + no-persist proven here) |
| 3 | VC-15 (+ `input.menuDraft` consumed by pipeline Task 3 / VC-8) |
| 4 | VC-16 (live — needs `GEMINI_API_KEY`; record evidence in the plan) |

---

### Task 1: Gemini client + response parser (pure core)

**Files:**
- Create: `src/lib/menuAi.ts`
- Test: `src/tests/unit/lib/menuAi.test.ts`

**Interfaces:**
- Consumes: `MenuDraftItem` from `@/types/onboarding` (onboarding-pipeline Task 2).
- Produces (later tasks use exactly these):
  - `buildMenuPrompt(): string`
  - `parseGeminiMenu(text: string): MenuDraftItem[]` (pure, throws on invalid JSON)
  - `normalizeGeminiItems(raw: unknown): MenuDraftItem[]` (pure, defensive)
  - `extractMenuFromPhotos(opts: { apiKey: string; model?: string; images: { mimeType: string; base64: string }[] }): Promise<MenuDraftItem[]>`

- [ ] **Step 1: Write the failing tests**

`src/tests/unit/lib/menuAi.test.ts`:

```ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import { buildMenuPrompt, parseGeminiMenu, normalizeGeminiItems, extractMenuFromPhotos } from '@/lib/menuAi';

describe('buildMenuPrompt', () => {
  it('demands strict JSON with price/category/veg fields', () => {
    const p = buildMenuPrompt();
    expect(p).toContain('JSON');
    expect(p).toContain('price');
    expect(p).toContain('category');
    expect(p).toContain('isVeg');
    expect(p).toContain('do not invent');
  });
});

describe('parseGeminiMenu', () => {
  it('parses a valid payload', () => {
    const items = parseGeminiMenu(JSON.stringify({
      items: [{ name: 'Paneer Tikka', price: 220, category: 'Starters', isVeg: true }],
    }));
    expect(items).toEqual([{ name: 'Paneer Tikka', price: 220, category: 'Starters', isVeg: true, description: undefined }]);
  });
  it('throws on non-JSON', () => expect(() => parseGeminiMenu('not json')).toThrow());
});

describe('normalizeGeminiItems', () => {
  it('drops rows without a name or with a non-positive price', () => {
    const out = normalizeGeminiItems({ items: [
      { name: 'Dal Makhani', price: 240, category: 'Main Course', isVeg: true },
      { name: '', price: 100, category: 'X', isVeg: true },
      { name: 'No Price', price: 'free', category: 'X', isVeg: true },
    ] });
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe('Dal Makhani');
  });
  it('coerces numeric strings and defaults category/isVeg', () => {
    const out = normalizeGeminiItems({ items: [{ name: 'Chaas', price: '40', category: '', isVeg: undefined }] });
    expect(out[0]).toMatchObject({ price: 40, category: 'Other', isVeg: true });
  });
  it('returns [] for garbage input', () => {
    expect(normalizeGeminiItems(null)).toEqual([]);
    expect(normalizeGeminiItems({ items: 'nope' })).toEqual([]);
  });
  it('caps at 500 items', () => {
    const items = Array.from({ length: 600 }, (_, i) => ({ name: `Item ${i}`, price: 10, category: 'C', isVeg: true }));
    expect(normalizeGeminiItems({ items })).toHaveLength(500);
  });
});

describe('extractMenuFromPhotos', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts inline_data parts + parses the candidate text', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ items: [{ name: 'Idli', price: 90, category: 'Starters', isVeg: true }] }) }] } }] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const out = await extractMenuFromPhotos({
      apiKey: 'k', images: [{ mimeType: 'image/jpeg', base64: 'AAA' }, { mimeType: 'image/png', base64: 'BBB' }],
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('gemini-2.5-flash-lite');
    expect(url).toContain('key=k');
    const body = JSON.parse(init.body);
    const parts = body.contents[0].parts;
    expect(parts.filter((p: { inline_data?: unknown }) => p.inline_data).length).toBe(2);
    expect(out[0].name).toBe('Idli');
  });

  it('throws on non-OK response with status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 429, text: async () => 'rate limited' }));
    await expect(extractMenuFromPhotos({ apiKey: 'k', images: [{ mimeType: 'image/jpeg', base64: 'A' }] }))
      .rejects.toThrow(/429/);
  });

  it('returns [] when the model returns no candidates', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ candidates: [] }) }));
    expect(await extractMenuFromPhotos({ apiKey: 'k', images: [{ mimeType: 'image/jpeg', base64: 'A' }] })).toEqual([]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/tests/unit/lib/menuAi.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement `src/lib/menuAi.ts`**

```ts
import type { MenuDraftItem } from '@/types/onboarding';

export const GEMINI_MODEL = process.env.GEMINI_MENU_MODEL || 'gemini-2.5-flash-lite';
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_ITEMS = 500;

export function buildMenuPrompt(): string {
  return [
    'You are reading a photo of a restaurant menu. Extract every dish as JSON.',
    'Return ONLY JSON matching: {"items":[{"name":string,"price":number,"category":string,"isVeg":boolean,"description":string}]}',
    'Rules: price is a positive number (strip currency symbols); category is a short menu section',
    '(starters/main course/beverages/desserts style — invent a sensible one if unclear, never empty);',
    'isVeg is true for vegetarian dishes and false when meat/fish/egg is present; description is one short line or "".',
    'Multi-page/multi-photo menus are merged into one list. Do not invent dishes not shown.',
  ].join(' ');
}

export function parseGeminiMenu(text: string): MenuDraftItem[] {
  const raw: unknown = JSON.parse(text);
  return normalizeGeminiItems(raw);
}

export function normalizeGeminiItems(raw: unknown): MenuDraftItem[] {
  if (!raw || typeof raw !== 'object') return [];
  const items = (raw as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const out: MenuDraftItem[] = [];
  for (const row of items) {
    if (out.length >= MAX_ITEMS) break;
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    if (!name) continue;
    const price = typeof r.price === 'number' ? r.price : Number(String(r.price ?? '').replace(/[^\d.]/g, ''));
    if (!Number.isFinite(price) || price <= 0) continue;
    out.push({
      name,
      price: Math.round(price),
      category: typeof r.category === 'string' && r.category.trim() ? r.category.trim() : 'Other',
      isVeg: typeof r.isVeg === 'boolean' ? r.isVeg : true,
      description: typeof r.description === 'string' && r.description.trim() ? r.description.trim() : undefined,
    });
  }
  return out;
}

export async function extractMenuFromPhotos(opts: {
  apiKey: string;
  model?: string;
  images: { mimeType: string; base64: string }[];
}): Promise<MenuDraftItem[]> {
  const model = opts.model || GEMINI_MODEL;
  const parts: unknown[] = [{ text: buildMenuPrompt() }, ...opts.images.map(img => ({
    inline_data: { mime_type: img.mimeType, data: img.base64 },
  }))];

  const res = await fetch(`${API_BASE}/${model}:generateContent?key=${encodeURIComponent(opts.apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            items: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  name: { type: 'STRING' },
                  price: { type: 'NUMBER' },
                  category: { type: 'STRING' },
                  isVeg: { type: 'BOOLEAN' },
                  description: { type: 'STRING' },
                },
                required: ['name', 'price', 'category', 'isVeg'],
              },
            },
          },
          required: ['items'],
        },
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Gemini request failed (${res.status}): ${body.slice(0, 200)}`);
  }
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) return [];
  try {
    return parseGeminiMenu(text);
  } catch {
    return [];
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/tests/unit/lib/menuAi.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/menuAi.ts src/tests/unit/lib/menuAi.test.ts
git commit -m "feat(menu-ai): Gemini client + defensive menu parser"
```

---

### Task 2: `extractMenuDraft` server action

**Files:**
- Create: `src/app/actions/menuImportActions.ts`
- Modify: `.env.example` (append `GEMINI_API_KEY=` block)
- Test: `src/tests/unit/actions/menuImportActions.test.ts`

**Interfaces:**
- Consumes: `extractMenuFromPhotos`, `setupEnvAllowed`, `verifySetupToken` (pipeline Tasks 1-2), `rateLimit`/`getClientIp` (existing `src/lib/rateLimit.ts`, `src/lib/clientIp.ts`).
- Produces: `extractMenuDraft(images: { mimeType: string; base64: string }[], token: string): Promise<{ success: boolean; data?: MenuDraftItem[]; error?: string }>`

- [ ] **Step 1: Write the failing tests**

`src/tests/unit/actions/menuImportActions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const aiMocks = vi.hoisted(() => ({ extract: vi.fn() }));
vi.mock('@/lib/menuAi', () => ({ extractMenuFromPhotos: aiMocks.extract }));
vi.mock('@/lib/rateLimit', () => ({ rateLimit: vi.fn(() => ({ allowed: true })) }));

import { extractMenuDraft } from '@/app/actions/menuImportActions';

const img = { mimeType: 'image/jpeg', base64: 'QUJD' };
let saved: Record<string, string | undefined>;
const KEYS = ['NODE_ENV', 'VERCEL', 'SETUP_TOKEN', 'GEMINI_API_KEY'] as const;

beforeEach(() => {
  vi.clearAllMocks();
  saved = {}; for (const k of KEYS) saved[k] = process.env[k];
  process.env.NODE_ENV = 'development';
  delete process.env.VERCEL;
  process.env.SETUP_TOKEN = 'tok';
  process.env.GEMINI_API_KEY = 'g-key';
});
afterEach(() => { for (const k of KEYS) { saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]); } });

describe('extractMenuDraft', () => {
  it('rejects when setup is disabled', async () => {
    process.env.NODE_ENV = 'production';
    const r = await extractMenuDraft([img], 'tok');
    expect(r.success).toBe(false);
  });
  it('rejects wrong token', async () => {
    const r = await extractMenuDraft([img], 'wrong');
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/token/i);
  });
  it('rejects zero or >4 images', async () => {
    expect((await extractMenuDraft([], 'tok')).success).toBe(false);
    expect((await extractMenuDraft(Array(5).fill(img), 'tok')).success).toBe(false);
  });
  it('rejects an oversized image (base64 > 6_000_000 chars)', async () => {
    const big = { mimeType: 'image/jpeg', base64: 'A'.repeat(6_000_001) };
    const r = await extractMenuDraft([big], 'tok');
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/too large/i);
  });
  it('rejects when GEMINI_API_KEY is missing', async () => {
    delete process.env.GEMINI_API_KEY;
    const r = await extractMenuDraft([img], 'tok');
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/GEMINI_API_KEY/);
  });
  it('returns the parsed draft', async () => {
    aiMocks.extract.mockResolvedValue([{ name: 'Idli', price: 90, category: 'Starters', isVeg: true }]);
    const r = await extractMenuDraft([img, img], 'tok');
    expect(r.success).toBe(true);
    expect(r.data).toHaveLength(1);
    expect(aiMocks.extract).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'g-key' }));
  });
  it('maps extraction failure to a friendly error', async () => {
    aiMocks.extract.mockRejectedValue(new Error('Gemini request failed (429): slow down'));
    const r = await extractMenuDraft([img], 'tok');
    expect(r.success).toBe(false);
    expect(r.error).toContain('429');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/tests/unit/actions/menuImportActions.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement `src/app/actions/menuImportActions.ts`**

```ts
'use server';

import { headers } from 'next/headers';
import { setupEnvAllowed, verifySetupToken } from '@/lib/setupGate';
import { extractMenuFromPhotos } from '@/lib/menuAi';
import { rateLimit } from '@/lib/rateLimit';
import { getClientIp } from '@/lib/clientIp';
import { logger } from '@/lib/logger';
import type { MenuDraftItem } from '@/types/onboarding';

const MAX_IMAGES = 4;
const MAX_BASE64_CHARS = 6_000_000; // ~4.5MB raw; keeps the action under bodySizeLimit (10mb)

export async function extractMenuDraft(
  images: { mimeType: string; base64: string }[],
  token: string
): Promise<{ success: boolean; data?: MenuDraftItem[]; error?: string }> {
  try {
    if (!setupEnvAllowed()) return { success: false, error: 'Setup is not available in this environment.' };
    if (!verifySetupToken(token)) return { success: false, error: 'Invalid setup token.' };

    const clientHeaders = await headers();
    const limit = rateLimit(`menu_ai_${getClientIp(clientHeaders)}`, 10);
    if (!limit.allowed) return { success: false, error: 'Too many menu reads — try again later.' };

    if (!Array.isArray(images) || images.length < 1 || images.length > MAX_IMAGES) {
      return { success: false, error: `Upload between 1 and ${MAX_IMAGES} photos.` };
    }
    for (const img of images) {
      if (!img?.base64 || !img.mimeType?.startsWith('image/')) {
        return { success: false, error: 'Invalid image payload.' };
      }
      if (img.base64.length > MAX_BASE64_CHARS) {
        return { success: false, error: 'Image too large — use photos under 5MB each.' };
      }
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return { success: false, error: 'GEMINI_API_KEY is not set on this machine.' };

    const items = await extractMenuFromPhotos({ apiKey, images });
    logger.info('[menu-ai] extracted items', { count: items.length });
    return { success: true, data: items };
  } catch (err) {
    logger.error('[menu-ai] extraction failed', err);
    return { success: false, error: err instanceof Error ? err.message : 'Menu read failed' };
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/tests/unit/actions/menuImportActions.test.ts`
Expected: PASS

- [ ] **Step 5: `.env.example`**

Append:

```
# Menu photo → AI import (/setup step, spec D7). Server-only. Get a key at https://aistudio.google.com/apikey
GEMINI_API_KEY=
# Optional model override (default: gemini-2.5-flash-lite)
GEMINI_MENU_MODEL=
```

- [ ] **Step 6: Full gate + commit**

Run: `npm run build && npm run test && npm run lint` → green.

```bash
git add src/app/actions/menuImportActions.ts .env.example src/tests/unit/actions/menuImportActions.test.ts
git commit -m "feat(menu-ai): setup-gated extractMenuDraft server action"
```

---

### Task 3: Photo step + review table in the onboarding form

**Files:**
- Create: `src/components/setup/MenuPhotoStep.tsx` (photo input, compression, call to action)
- Create: `src/components/setup/MenuReviewTable.tsx` (editable draft)
- Modify: `src/components/setup/OnboardingForm.tsx` (add step; pass `menuDraft` — already supported by `OnboardingInput`)
- Test: `src/tests/unit/components/MenuReviewTable.test.tsx`, `src/tests/unit/components/MenuPhotoStep.test.tsx`

**Interfaces:**
- Consumes: `extractMenuDraft` (Task 2), `MenuDraftItem`.
- Produces: `menuDraft: MenuDraftItem[] | undefined` on `OnboardingInput` → `provisionRestaurant` inserts it instead of the sample menu.

- [ ] **Step 1: Write the failing review-table test**

`src/tests/unit/components/MenuReviewTable.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MenuReviewTable from '@/components/setup/MenuReviewTable';

const seed = [
  { name: 'Idli', price: 90, category: 'Starters', isVeg: true },
  { name: 'Masala Dosa', price: 140, category: 'Starters', isVeg: true },
];

describe('MenuReviewTable', () => {
  it('edits a price and reports the change', () => {
    const onChange = vi.fn();
    render(<MenuReviewTable items={seed} onChange={onChange} />);
    const price = screen.getAllByLabelText(/price/i)[0];
    fireEvent.change(price, { target: { value: '95' } });
    expect(onChange).toHaveBeenCalledWith([{ ...seed[0], price: 95 }, seed[1]]);
  });

  it('removes a row', () => {
    const onChange = vi.fn();
    render(<MenuReviewTable items={seed} onChange={onChange} />);
    fireEvent.click(screen.getAllByRole('button', { name: /remove/i })[1]);
    expect(onChange).toHaveBeenCalledWith([seed[0]]);
  });

  it('adds an empty row', () => {
    const onChange = vi.fn();
    render(<MenuReviewTable items={seed} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /add dish/i }));
    expect(onChange).toHaveBeenCalledWith([...seed, { name: '', price: 0, category: 'Other', isVeg: true }]);
  });

  it('blocks "use this menu" while rows are incomplete', () => {
    const onUse = vi.fn();
    render(<MenuReviewTable items={[{ name: '', price: 0, category: 'Other', isVeg: true }]} onChange={vi.fn()} onUse={onUse} />);
    const btn = screen.getByRole('button', { name: /use this menu/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/components/MenuReviewTable.test.tsx`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement `MenuReviewTable`**

Props: `{ items: MenuDraftItem[]; onChange(next: MenuDraftItem[]): void; onUse(): void }`.
Render a table: name (text), price (number, `aria-label="Price"`), category (text with
datalist of existing categories), isVeg (checkbox), remove button (`aria-label`/text "Remove").
"Add dish" button appends `{ name: '', price: 0, category: 'Other', isVeg: true }`.
"Use this menu (N dishes)" button: `disabled` unless every row has `name.trim()` and
`price > 0`; calls `onUse()`. Empty price input shows `value={row.price || ''}` so 0 renders blank.

- [ ] **Step 4: Write the failing photo-step test**

`src/tests/unit/components/MenuPhotoStep.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const draft = vi.fn();
vi.mock('@/app/actions/menuImportActions', () => ({ extractMenuDraft: (...a: unknown[]) => draft(...a) }));

import MenuPhotoStep from '@/components/setup/MenuPhotoStep';

function fileList(names: string[]): FileList {
  const files = names.map(n => new File(['x'], n, { type: 'image/jpeg' }));
  return Object.assign(files, { item: (i: number) => files[i] ?? null }) as unknown as FileList;
}

describe('MenuPhotoStep', () => {
  beforeEach(() => vi.clearAllMocks());

  it('extracts a draft and hands it to onExtract', async () => {
    draft.mockResolvedValue({ success: true, data: [{ name: 'Idli', price: 90, category: 'Starters', isVeg: true }] });
    const onExtract = vi.fn();
    render(<MenuPhotoStep token="tok" onExtract={onExtract} />);
    fireEvent.change(screen.getByLabelText(/menu photos/i), { target: { fileList: fileList(['menu1.jpg']) } });
    fireEvent.click(screen.getByRole('button', { name: /read menu/i }));
    await waitFor(() => expect(onExtract).toHaveBeenCalledWith([{ name: 'Idli', price: 90, category: 'Starters', isVeg: true }]));
  });

  it('shows the action error', async () => {
    draft.mockResolvedValue({ success: false, error: 'GEMINI_API_KEY is not set on this machine.' });
    render(<MenuPhotoStep token="tok" onExtract={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/menu photos/i), { target: { fileList: fileList(['m.jpg']) } });
    fireEvent.click(screen.getByRole('button', { name: /read menu/i }));
    expect(await screen.findByText(/GEMINI_API_KEY/i)).toBeInTheDocument();
  });

  it('rejects more than 4 files client-side', async () => {
    render(<MenuPhotoStep token="tok" onExtract={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/menu photos/i), { target: { fileList: fileList(['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg']) } });
    expect(await screen.findByText(/up to 4/i)).toBeInTheDocument();
    expect(draft).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 5: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/components/MenuPhotoStep.test.tsx`
Expected: FAIL (module not found)

- [ ] **Step 6: Implement `MenuPhotoStep`**

Props: `{ token: string; onExtract(items: MenuDraftItem[]): void }`.
Behavior:
- `<input type="file" accept="image/*" multiple aria-label="Menu photos" />`; >4 files → error "Upload up to 4 photos per read."
- Compress each file client-side before upload: draw to `<canvas>`, longest side ≤1600px,
  `canvas.toDataURL('image/jpeg', 0.8)` → strip prefix → base64, mime `image/jpeg`
  (keeps total under the action's bodySizeLimit; wrap in try/catch → error message on decode failure).
- "Read menu with AI" button (disabled while running, shows spinner text "Reading…") →
  `extractMenuDraft(images, token)` → success → `onExtract(res.data)`; failure → inline error text.
- If `res.data` is empty → show "No dishes recognized — take a clearer photo or add the menu manually below."

Compression helper lives inside this file (module-level async function `compressToBase64(file: File): Promise<{ mimeType: string; base64: string }>`), covered implicitly by the tests (jsdom `File` → the canvas path may be unavailable; guard: if `HTMLCanvasElement.prototype.getContext` is unavailable (jsdom), fall back to raw `FileReader.readAsDataURL` so tests exercise the fallback — note this in code).

- [ ] **Step 7: Wire into `OnboardingForm`**

In `src/components/setup/OnboardingForm.tsx` (onboarding-pipeline Task 4), add a "Menu (optional)" section between the pin and the submit button:

```tsx
const [menuDraft, setMenuDraft] = useState<MenuDraftItem[] | null>(null);

// section JSX:
<MenuPhotoStep token={token} onExtract={setMenuDraft} />
{menuDraft && (
  <MenuReviewTable
    items={menuDraft}
    onChange={setMenuDraft}
    onUse={() => setMenuConfirmed(true)}   // "Use this menu" locks the draft in
  />
)}
<p className="text-xs text-gray-500">
  Skip this step to start with a sample menu — edit it later in the admin dashboard.
</p>
```

Submit payload: `provisionRestaurant({ ...input, menuDraft: menuConfirmed && menuDraft ? menuDraft : undefined }, token)`.
`menuConfirmed` resets when a fresh extraction replaces the draft.

- [ ] **Step 8: Full gate + commit**

Run: `npm run build && npm run test && npm run lint` → green.

```bash
git add src/components/setup src/components/setup/OnboardingForm.tsx src/tests/unit/components
git commit -m "feat(menu-ai): photo step + editable review table in /setup (never auto-saves)"
```

---

### Task 4: End-to-end verification with a real photo

**Files:** none (verification only; fix bugs found in Tasks 1-3 files)

- [ ] **Step 1: Configure**

Set `GEMINI_API_KEY` (from https://aistudio.google.com/apikey) and `SETUP_TOKEN` in `.env`;
`npm run dev`, open `http://localhost:3000/setup`.

- [ ] **Step 2: Manual happy path**

Upload a real menu photo (1 page) → "Read menu with AI" → draft appears with sensible
dishes/prices → edit one price → "Use this menu" → fill the rest of the form → Create →
verify `onboarding/<slug>.json` contains `menuDraft` and the success card shows the item count.
Then query the clone DB: `select count(*) from menu_items` matches the reviewed draft
(provisioning inserted it, sample menu skipped).

- [ ] **Step 3: Manual sad paths**

- No key set → clear `GEMINI_API_KEY is not set` error (not a crash).
- Garbage photo (screenshot of text editor) → either an empty draft with the "no dishes"
  hint or an editable draft the user discards — never a silent save.
- Multi-page: two photos in one read → combined list.
- Confirm **no rows are written** to `menu_items` before Create (draft lives only in form state).

- [ ] **Step 4: Cost sanity**

One read ≈ a few rupees (spec §7). Two or three test reads are expected during setup;
rate limit (10/IP) prevents runaway loops.

- [ ] **Step 5: Commit any fixes**

```bash
git add -A -- src tests  # only the files actually fixed
git commit -m "fix(menu-ai): issues found in live photo verification"
```

---

## Self-review notes

- Spec D7 coverage: Gemini + `GEMINI_API_KEY` → Tasks 1-2; human review before save → Task 3
  (`onUse` gate + disabled button); multi-photo → Task 1 (parts array) + Task 3 (≤4 client-side);
  sample-menu fallback → Task 3 skip note + pipeline Task 3 (`menuDraft` optional).
- No placeholder steps: every code block is complete enough to paste and adapt.
- Type consistency: `MenuDraftItem` (name/price/category/isVeg/description?) identical to
  `src/types/onboarding.ts`; action signature `extractMenuDraft(images, token)` used verbatim
  in the component test.
