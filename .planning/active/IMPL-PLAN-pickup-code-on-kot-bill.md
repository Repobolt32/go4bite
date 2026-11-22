# Pickup Code on KOT + Bill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Print the order's pickup code on the KOT and the bill at accept-time so the counter staff and rider have the code on paper at handover, instead of the owner reading it off the dashboard.

**Architecture:** `getOrderForPrint` (server action) decrypts the active pickup code (only while the order is `preparing`/`ready` and the code row is open) and attaches it to the existing `PrintDTO`. The Electron printers (`kot.js`, `bill.js`) print it as a prominent centered/double-height line when present. No IPC, migration, or new-table changes — the DTO passes through `preload.js`/`main.js` untouched.

**Tech Stack:** Next.js Server Actions, Supabase (`order_pickup_codes`), Electron thermal printers (node-thermal-printer), Vitest.

**Industry grounding (verified):** Zomato prints `scan_text` as QR/barcode on KOT + bill at accept; rider scans/verifies at pickup; restaurant never clicks "dispatch" — the rider's verification is the dispatch event (go4bite already matches this protocol via `verify_pickup_code`). Swiggy prints the pickup OTP on the bill; rider types it to confirm pickup. This plan adopts the same paper-flow pattern with the existing 6-digit code.

**Commits:** Project `AGENTS.md` forbids committing without explicit user approval — run the commit steps only after the user approves.

**Verification tier:** Tier 2 (behavior change) — lint + targeted vitest + `npm run build` (Task 4).

---

## File Structure

| File | Action | Purpose |
|------|--------|---------|
| `src/types/print.ts` | Modify | Add `pickupCode?: string` to `PrintDTO` |
| `src/app/actions/printActions.ts` | Modify | Attach decrypted active pickup code to the DTO |
| `electron/printer/kot.js` | Modify | Print code block before cut when present |
| `electron/printer/bill.js` | Modify | Print code block between payment line and footer when present |
| `src/tests/unit/actions/printActions.test.ts` | Modify | Mock `@/lib/pickupOtp`; 5 new tests for code attach/omit/failure |
| `src/tests/unit/printer/electronPrint.test.ts` | Modify | 4 new tests: KOT + bill, code present + absent |

Key existing facts (do not re-derive):
- `mintPickupCode` runs in `acceptOrder` (src/app/actions/ownerActions.ts:149), so the code exists from accept. Codes are stable per order; `closed_at` is set on dispatch (`verify_pickup_code`) and cancel (`closePickupCode`).
- `decryptPickupOtp(sealed: string | null | undefined): string | null` — src/lib/pickupOtp.ts:87.
- Owner-panel gating precedent: `getOrderPickupCode` returns the code only for `preparing`/`ready` (src/app/actions/ownerActions.ts:1714).
- Print chain: OwnerDashboardClient → src/lib/printing/client.ts:25 → `getOrderForPrint` → `window.electronAPI.printReceipt(kind, dto)` (electron/preload.js:12) → ipcMain (electron/main.js:337) → printReceipt.js:100 → `buildKOT`/`buildBill(printer, dto, width)`. DTO crosses IPC with no field filtering.
- KOT button only shows for `confirmed`/`preparing` orders (never `ready`+), so post-dispatch KOT prints are impossible; the bill can be reprinted any time, hence the closed-code omission logic matters mostly for the bill.
- PrintDTO already assigns `undefined` to optional fields elsewhere (`taxAmount: ... : undefined`), so `pickupCode: pickupCode,` with `undefined` follows the existing pattern.

---

### Task 1: Attach the active pickup code to the print DTO

**Files:**
- Modify: `src/types/print.ts`
- Modify: `src/app/actions/printActions.ts`
- Test: `src/tests/unit/actions/printActions.test.ts`

- [ ] **Step 1: Write the failing tests**

In `src/tests/unit/actions/printActions.test.ts`:

Add a hoisted mock + module mock after the existing `credsMocks` block (near line 5):

```ts
const otpMocks = vi.hoisted(() => ({ decryptPickupOtp: vi.fn() }));
vi.mock('@/lib/pickupOtp', () => ({ decryptPickupOtp: otpMocks.decryptPickupOtp }));
```

Replace `mockTables` (lines 42-53) with a version that supports an `order_pickup_codes` row (third arg, default `null` keeps all existing tests green):

```ts
function mockTables(
  order: Partial<typeof orderRow> | null,
  profile: typeof profileRow | null,
  codeRow: { code_enc: string; closed_at: string | null } | null = null,
) {
  db.from.mockImplementation((table: string) => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({
          data:
            table === 'orders'
              ? (order ?? null)
              : table === 'order_pickup_codes'
                ? codeRow
                : profile,
          error: null,
        }),
      }),
    }),
  }));
}
```

Add `otpMocks.decryptPickupOtp.mockReset().mockReturnValue('482913');` to the `beforeEach` block (after the `db.from.mockReset()` line).

Add these tests inside the existing `describe('getOrderForPrint', ...)`:

```ts
  it('attaches the active pickup code for a preparing order', async () => {
    mockTables(orderRow, profileRow, { code_enc: 'enc', closed_at: null });
    const res = await getOrderForPrint(ORDER_ID);
    expect(res.success).toBe(true);
    expect(res.data?.pickupCode).toBe('482913');
    expect(otpMocks.decryptPickupOtp).toHaveBeenCalledWith('enc');
  });

  it('omits the code when it is closed (dispatched or cancelled)', async () => {
    mockTables(orderRow, profileRow, { code_enc: 'enc', closed_at: '2026-10-09T07:05:00.000Z' });
    const res = await getOrderForPrint(ORDER_ID);
    expect(res.success).toBe(true);
    expect(res.data?.pickupCode).toBeUndefined();
    expect(otpMocks.decryptPickupOtp).not.toHaveBeenCalled();
  });

  it('omits the code when no code row exists (pre-accept KOT print)', async () => {
    mockTables(orderRow, profileRow, null);
    const res = await getOrderForPrint(ORDER_ID);
    expect(res.success).toBe(true);
    expect(res.data?.pickupCode).toBeUndefined();
  });

  it('omits the code for post-dispatch orders even if a row lingers', async () => {
    mockTables({ ...orderRow, order_status: 'out_for_delivery' }, profileRow, {
      code_enc: 'enc',
      closed_at: null,
    });
    const res = await getOrderForPrint(ORDER_ID);
    expect(res.success).toBe(true);
    expect(res.data?.pickupCode).toBeUndefined();
    expect(otpMocks.decryptPickupOtp).not.toHaveBeenCalled();
  });

  it('still prints when the pickup code read fails', async () => {
    db.from.mockImplementation((table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            table === 'orders'
              ? { data: orderRow, error: null }
              : table === 'order_pickup_codes'
                ? { data: null, error: { message: 'boom' } }
                : { data: profileRow, error: null },
        }),
      }),
    }));
    const res = await getOrderForPrint(ORDER_ID);
    expect(res.success).toBe(true);
    expect(res.data?.pickupCode).toBeUndefined();
  });
```

- [ ] **Step 2: Run tests to verify the new ones fail**

Run: `npx vitest run src/tests/unit/actions/printActions.test.ts`
Expected: FAIL — exactly one new test fails: "attaches the active pickup code for a preparing order" (`pickupCode` is `undefined`). The other new tests pass trivially pre-implementation (code already `undefined`); they exist to lock in the omit/failure semantics. Existing tests still PASS.

- [ ] **Step 3: Implement**

In `src/types/print.ts`, add the field to `PrintDTO` after `paymentStatus` (line 35):

```ts
  paymentStatus: string; // 'paid' | 'pending' | 'failed' | 'requires_refund' | 'refunded'
  pickupCode?: string; // active handover code; omitted when none/closed
```

In `src/app/actions/printActions.ts`:

Add the import after line 8 (`import { logger } ...`):

```ts
import { decryptPickupOtp } from '@/lib/pickupOtp';
```

After the `const items = parseItems(order.items);` / `itemsSubtotal` lines (line 71), insert:

```ts
    let pickupCode: string | undefined;
    if (order.order_status === 'preparing' || order.order_status === 'ready') {
      try {
        const { data: codeRow, error: codeErr } = await supabaseAdmin
          .from('order_pickup_codes')
          .select('code_enc, closed_at')
          .eq('order_id', orderId)
          .maybeSingle();
        if (codeErr) throw new Error(codeErr.message);
        if (codeRow && !codeRow.closed_at) {
          const code = decryptPickupOtp(codeRow.code_enc);
          if (!code) logger.warn('[getOrderForPrint] pickup code undecryptable for order', orderId);
          pickupCode = code ?? undefined;
        }
      } catch (err) {
        logger.warn('[getOrderForPrint] pickup code load failed — printing without it:', err);
      }
    }
```

In the `dto` object, add after `paymentStatus:` (line 87):

```ts
      paymentStatus: order.payment_status ?? 'pending',
      pickupCode,
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/tests/unit/actions/printActions.test.ts`
Expected: PASS — all tests (6 existing + 5 new).

- [ ] **Step 5: Commit (only with user approval)**

```bash
git add src/types/print.ts src/app/actions/printActions.ts src/tests/unit/actions/printActions.test.ts
git commit -m "feat: attach active pickup code to KOT/bill print DTO"
```

---

### Task 2: Print the code on the KOT

**Files:**
- Modify: `electron/printer/kot.js`
- Test: `src/tests/unit/printer/electronPrint.test.ts`

- [ ] **Step 1: Write the failing tests**

Add to `src/tests/unit/printer/electronPrint.test.ts` after the `describe('buildKOT', ...)` block (line 115):

```ts
describe('buildKOT pickup code', () => {
  it('prints the pickup code prominently before the cut', () => {
    const p = makePrinterStub();
    buildKOT(p, { ...dto, pickupCode: '482913' });
    expect(p.calls).toContain('println:PICKUP CODE: 482913');
    const code = p.calls.indexOf('println:PICKUP CODE: 482913');
    expect(p.calls.indexOf('bold:true')).toBeLessThan(code);
    expect(p.calls.indexOf('doubleHeight')).toBeLessThan(code);
    expect(p.calls.indexOf('cut')).toBeGreaterThan(code);
    expect(p.calls.filter((c) => c === 'drawLine').length).toBe(2);
  });

  it('prints no code line when the order has no active code', () => {
    const p = makePrinterStub();
    buildKOT(p, dto);
    expect(p.calls.some((c) => c.includes('PICKUP CODE'))).toBe(false);
    expect(p.calls.some((c) => c === 'bold:true')).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/printer/electronPrint.test.ts`
Expected: FAIL — first new test ("prints the pickup code prominently before the cut") fails (`PICKUP CODE` line absent).

- [ ] **Step 3: Implement**

In `electron/printer/kot.js`, insert the code block between the final `drawLine()` (line 16) and `cut()` (line 17):

```js
  printer.drawLine();
  if (dto.pickupCode) {
    printer.alignCenter();
    printer.bold(true);
    printer.setTextDoubleHeight();
    printer.println(`PICKUP CODE: ${dto.pickupCode}`);
    printer.setTextNormal();
    printer.bold(false);
  }
  printer.cut();
```

(No alignment restore needed: `cut()` follows immediately; the next ticket's builder always sets its own alignment.)

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/tests/unit/printer/electronPrint.test.ts`
Expected: PASS — all KOT + bill + width tests (the width-32 KOT test uses `dto` without a code and stays green).

- [ ] **Step 5: Commit (only with user approval)**

```bash
git add electron/printer/kot.js src/tests/unit/printer/electronPrint.test.ts
git commit -m "feat: print pickup code on KOT"
```

---

### Task 3: Print the code on the bill

**Files:**
- Modify: `electron/printer/bill.js`
- Test: `src/tests/unit/printer/electronPrint.test.ts`

- [ ] **Step 1: Write the failing tests**

Add after the Task-2 describe block in `src/tests/unit/printer/electronPrint.test.ts`:

```ts
describe('buildBill pickup code', () => {
  it('prints the pickup code between the payment line and the footer', () => {
    const p = makePrinterStub();
    buildBill(p, { ...dto, pickupCode: '482913' });
    expect(p.calls).toContain('println:PICKUP CODE: 482913');
    const pay = p.calls.indexOf('println:Paid Online');
    const code = p.calls.indexOf('println:PICKUP CODE: 482913');
    const backLeft = p.calls.indexOf('alignLeft', code);
    const footer = p.calls.findIndex((c) => c.includes('Thanks & Visit Again'));
    expect(pay).toBeGreaterThan(-1);
    expect(code).toBeGreaterThan(pay);
    expect(backLeft).toBeGreaterThan(code);
    expect(footer).toBeGreaterThan(backLeft);
    expect(p.calls).toContain('cut');
  });

  it('prints no code line when the order has no active code', () => {
    const p = makePrinterStub();
    buildBill(p, dto);
    expect(p.calls.some((c) => c.includes('PICKUP CODE'))).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/printer/electronPrint.test.ts`
Expected: FAIL — first new test fails (`PICKUP CODE` line absent).

- [ ] **Step 3: Implement**

In `electron/printer/bill.js`, insert between `printer.println(paymentLine(dto));` (line 86) and the `billFooter` line (87):

```js
  printer.println(paymentLine(dto));
  if (dto.pickupCode) {
    printer.drawLine();
    printer.alignCenter();
    printer.bold(true);
    printer.setTextDoubleHeight();
    printer.println(`PICKUP CODE: ${dto.pickupCode}`);
    printer.setTextNormal();
    printer.bold(false);
    printer.alignLeft();
  }
  printer.println(r.billFooter || 'Thanks & Visit Again !!!');
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/tests/unit/printer/electronPrint.test.ts`
Expected: PASS — all printer tests.

- [ ] **Step 5: Commit (only with user approval)**

```bash
git add electron/printer/bill.js src/tests/unit/printer/electronPrint.test.ts
git commit -m "feat: print pickup code on bill"
```

---

### Task 4: Tier-2 verification

- [ ] **Step 1: Lint + types**

Run: `npm run lint`
Expected: exit 0.

- [ ] **Step 2: Targeted unit tests**

Run: `npx vitest run src/tests/unit/actions/printActions.test.ts src/tests/unit/printer/electronPrint.test.ts`
Expected: all PASS.

- [ ] **Step 3: Production build**

Run: `npm run build`
Expected: exit 0.

- [ ] **Step 4: Manual smoke (owner desktop app, optional but recommended)**

Accept a test order → print KOT → confirm code prints centered/double-height before cut → print bill → confirm code sits between payment line and footer → enter the printed code in the rider app → order dispatches. Also confirm: reprint bill after dispatch shows NO code.

---

## Out of scope (explicitly)

- QR/barcode rendering of the code (Zomato-style scan) — future upgrade; digits are the fallback path anyway.
- Minting codes on pre-accept prints — print stays read-only; the dashboard panel already lazily mints for legacy orders.
- Any change to dispatch/OTP verification logic — protocol already matches Swiggy/Zomato and stays untouched.
