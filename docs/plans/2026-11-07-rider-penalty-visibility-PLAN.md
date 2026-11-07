# Rider Penalty Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Commit policy for this repo:** `AGENTS.md` forbids committing unless the user explicitly asks. Every "Commit" step below is therefore **approval-gated** — do not run `git commit` until the user says so.

**Goal:** Make an imposed food-return penalty visible to the rider — a dashboard alert plus a per-order "Deductions" card in Earnings, with a week net that matches the settlement math.

**Architecture:** Extend the existing rider-authenticated reads (`getRiderEarningHistory` and `getRiderDashboardData`) with penalty rows and a settlement-consistent week preview. Render them in `EarningsView` (new card) and `rider/dashboard/page.tsx` (dismissible banner). No tables, migrations, API routes, or new dependencies.

**Tech Stack:** Next.js App Router server actions (`'use server'`), Supabase PostgREST via `supabaseAdmin`, React client components, Vitest + Testing Library, Tailwind with the existing rider dark palette (`#252525`, `#363636`, `#9C9C9C`, `#E23744`, `#3AB757`).

**Out of scope (explicit):**
- Push notifications at penalty-confirm/settle time.
- Admin-side changes (penalty entry, settlement).
- History-tab penalty badges (`getRider24HHistory` still returns delivered orders only).
- Fixing the plan-vs-code conflict where `docs/plans/2026-10-26-phase3-return-money-sla-PLAN.md` says the return leg is forfeited on a penalized return, while `computeSettlementEarnings` pays it for `status='returned'`. This plan mirrors the **current code** so rider-facing numbers match the settlement.

---

## Verified context (read before starting)

Live DB facts for the motivating order (`44136412-8a8d-44db-8b3c-51af82522ad4`), current week Mon 2026-11-02 → Sun 2026-11-08 IST:

| Component | Amount | Source |
|---|---|---|
| Delivered earnings (3 orders) | ₹69 + ₹49 + ₹49 = **₹167** | `orders.rider_earning`, `delivered_at` in week |
| Stage-3 cancelled outbound leg | **₹49** | `orders` (`cancelled`, `cancellation_stage=3`, `updated_at` in week) |
| Return leg (paid by settlement) | **₹49** | `order_returns.status='returned'` |
| Penalty | **₹410** | `order_returns.penalty_amount` |
| **Week net** | **−₹145** | `computeSettlementEarnings` math |

Settlement row already exists (`total_amount=69`, `settled_at=2026-11-06T12:25:51Z`) and predates the penalty. A re-settle converges to −₹145. The UI must explain this, not hide it.

Existing patterns to copy:
- Auth + week math: `getRiderEarningHistory` at `src/app/actions/riderActions.server.ts:1125`.
- Settlement math: `computeSettlementEarnings` at `src/app/actions/settlementActions.ts:57`.
- Penalty columns/types: `order_returns` in `src/types/database.types.ts:629`.
- Rider card styling: `src/components/rider/EarningsView.tsx:71`.
- Provider test mocking: `src/tests/unit/actions/riderActions.test.ts:1761`, `src/components/rider/EarningsView.test.tsx:24`, `src/app/rider/dashboard/page.test.tsx:5`.

**Known bug this plan fixes:** `src/app/rider/dashboard/page.tsx:491` renders `<EarningsView>` without `sessionToken`, so `getRiderEarningHistory` short-circuits (`riderActions.server.ts:1126`) and the Earnings tab is permanently empty in production. Task 4 passes the token.

---

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `src/app/actions/riderActions.server.ts` | Modify | Add penalty/return types + week helpers; extend `getRiderEarningHistory`; extend `getRiderDashboardData`. |
| `src/tests/unit/actions/riderActions.test.ts` | Modify | Update the one existing `getRiderEarningHistory` mock queue; add penalty/preview tests. |
| `src/components/rider/EarningsView.tsx` | Modify | Accept `sessionToken`; render the Deductions card and the settlement penalty note. |
| `src/components/rider/EarningsView.test.tsx` | Modify | Add deduction-card, hide-when-clean, and token-forwarding tests. |
| `src/app/rider/dashboard/page.tsx` | Modify | State + banner + dismissal; pass `sessionToken` to `EarningsView`. |
| `src/app/rider/dashboard/page.test.tsx` | Modify | Hoist `defaultStats`; add banner show/dismiss tests. |

---

### Task 1: Server data — penalty rows + settlement-consistent week preview

**Files:**
- Modify: `src/app/actions/riderActions.server.ts` (imports; add helpers near `getRiderEarningHistory`; replace the function body at lines 1125-1202)
- Test: `src/tests/unit/actions/riderActions.test.ts` (the `getRiderEarningHistory` describe at line 1761)

- [ ] **Step 1: Update the existing test's mock queue and add the failing penalty test**

In `src/tests/unit/actions/riderActions.test.ts`, inside `describe('getRiderEarningHistory', ...)`, replace the two existing helpers + test prologue with the three-chain setup. The function will issue three Supabase reads in this order: delivered orders → weekly returns → cancelled stage-3 orders.

```ts
    const nowIso = new Date().toISOString();
    // delivered orders: select -> eq -> eq -> gte -> order(promise)
    const historyChain = (data: unknown) => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            gte: () => ({
              order: () => Promise.resolve({ data, error: null }),
            }),
          }),
        }),
      }),
    });
    // weekly returns: select -> eq -> in -> gte -> order(promise)
    const returnsChain = (data: unknown) => ({
      select: () => ({
        eq: () => ({
          in: () => ({
            gte: () => ({
              order: () => Promise.resolve({ data, error: null }),
            }),
          }),
        }),
      }),
    });
    // cancelled stage-3 orders: select -> eq -> eq -> not -> gte(promise)
    const cancelledChain = (data: unknown) => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            not: () => ({
              gte: () => Promise.resolve({ data, error: null }),
            }),
          }),
        }),
      }),
    });

    it('returns daily earnings with no bonus column', async () => {
      mockRiderExists();
      mocks.mockFrom
        .mockReturnValueOnce(historyChain([
          { rider_earning: 50, distance_km: 2.0, delivered_at: nowIso, batch_id: 'batch-xyz' },
          { rider_earning: 50, distance_km: 2.0, delivered_at: nowIso, batch_id: 'batch-xyz' },
          { rider_earning: 40, distance_km: 3.0, delivered_at: nowIso, batch_id: null },
        ]))
        .mockReturnValueOnce(returnsChain([]))
        .mockReturnValueOnce(cancelledChain([]));

      const result = await getRiderEarningHistory(VALID_RIDER_ID, 'valid_token');
      const day = result.weekly.find((d) => d.deliveries === 3);

      expect(result.weekTotal.deliveries).toBe(3);
      expect(result.weekTotal.earnings).toBe(140);
      expect(result.weekTotal.total).toBe(140);
      expect(result.weekTotal).not.toHaveProperty('bonus');
      expect(day).toEqual(expect.objectContaining({ deliveries: 3, total: 140 }));
      expect(day).not.toHaveProperty('bonus');
      expect(day).not.toHaveProperty('deliveryFees');
      expect(day).not.toHaveProperty('pickupPay');
    });

    it('returns penalty rows and a settlement-consistent week preview', async () => {
      mockRiderExists();
      mocks.mockFrom
        .mockReturnValueOnce(historyChain([
          { rider_earning: 50, distance_km: 2.0, delivered_at: nowIso, batch_id: null },
          { rider_earning: 50, distance_km: 2.0, delivered_at: nowIso, batch_id: null },
          { rider_earning: 40, distance_km: 3.0, delivered_at: nowIso, batch_id: null },
        ]))
        .mockReturnValueOnce(returnsChain([
          {
            order_id: VALID_ORDER_ID,
            status: 'returned',
            return_leg_earning: 49,
            penalty_amount: 410,
            penalty_reason: '410',
            confirmed_at: nowIso,
            orders: { friendly_id: 'A12' },
          },
          {
            order_id: '99999999-8888-7777-6666-555555555555',
            status: 'returned',
            return_leg_earning: 49,
            penalty_amount: 0,
            penalty_reason: null,
            confirmed_at: nowIso,
            orders: [{ friendly_id: null }],
          },
        ]))
        .mockReturnValueOnce(cancelledChain([{ rider_earning: 49 }]));

      const result = await getRiderEarningHistory(VALID_RIDER_ID, 'valid_token');

      expect(result.penalties).toEqual([
        { orderId: VALID_ORDER_ID, friendlyId: 'A12', amount: 410, reason: '410', confirmedAt: nowIso },
      ]);
      expect(result.weekPreview).toEqual({
        deliveredEarnings: 140,
        cancelledLegEarnings: 49,
        returnLegEarnings: 98,
        penaltyTotal: 410,
        netTotal: -123,
      });
    });

    it('returns zeroed penalty data on an invalid session', async () => {
      const result = await getRiderEarningHistory('not-a-uuid');
      expect(result.penalties).toEqual([]);
      expect(result.weekPreview).toEqual({
        deliveredEarnings: 0,
        cancelledLegEarnings: 0,
        returnLegEarnings: 0,
        penaltyTotal: 0,
        netTotal: 0,
      });
    });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/tests/unit/actions/riderActions.test.ts -t "getRiderEarningHistory"`
Expected: existing default-queue test PASSES; `returns penalty rows...` FAILS with `result.penalties` undefined; `returns zeroed penalty data...` FAILS with `result.penalties` undefined.

- [ ] **Step 3: Add the import, types, and helpers**

At the top of `src/app/actions/riderActions.server.ts`, after the existing imports (line 19), add:

```ts
import { getCurrentWeekRange } from '@/lib/weekRange';
```

Immediately above `export async function getRiderEarningHistory` (line 1125), insert:

```ts
export interface RiderPenaltyRow {
  orderId: string;
  friendlyId: string | null;
  amount: number;
  reason: string | null;
  confirmedAt: string | null;
}

export interface RiderWeekPreview {
  deliveredEarnings: number;
  cancelledLegEarnings: number;
  returnLegEarnings: number;
  penaltyTotal: number;
  netTotal: number;
}

interface RiderReturnWeekRow {
  order_id: string;
  status: string;
  return_leg_earning: number | null;
  penalty_amount: number | null;
  penalty_reason: string | null;
  confirmed_at: string | null;
  orders: { friendly_id: string | null } | { friendly_id: string | null }[] | null;
}

function emptyEarningsResult(): {
  weekly: Array<{ date: string; deliveries: number; total: number }>;
  weekTotal: { deliveries: number; earnings: number; total: number };
  penalties: RiderPenaltyRow[];
  weekPreview: RiderWeekPreview;
} {
  return {
    weekly: [],
    weekTotal: { deliveries: 0, earnings: 0, total: 0 },
    penalties: [],
    weekPreview: {
      deliveredEarnings: 0,
      cancelledLegEarnings: 0,
      returnLegEarnings: 0,
      penaltyTotal: 0,
      netTotal: 0,
    },
  };
}

/** Monday 00:00 IST of the current week, as an ISO instant. */
function currentWeekStartIso(): string {
  const { weekStart } = getCurrentWeekRange();
  return new Date(`${weekStart}T00:00:00+05:30`).toISOString();
}

async function fetchRiderWeekReturns(riderId: string, weekStartIso: string): Promise<RiderReturnWeekRow[]> {
  const { data, error } = await supabaseAdmin
    .from('order_returns')
    .select('order_id, status, return_leg_earning, penalty_amount, penalty_reason, confirmed_at, orders(friendly_id)')
    .eq('rider_id', riderId)
    .in('status', ['returned', 'force_closed'])
    .gte('confirmed_at', weekStartIso)
    .order('confirmed_at', { ascending: false });
  if (error || !data) return [];
  return data as unknown as RiderReturnWeekRow[];
}

function joinedFriendlyId(joined: RiderReturnWeekRow['orders']): string | null {
  if (Array.isArray(joined)) return joined[0]?.friendly_id ?? null;
  return joined?.friendly_id ?? null;
}
```

- [ ] **Step 4: Replace `getRiderEarningHistory` with the extended version**

Replace lines 1125-1202 of `src/app/actions/riderActions.server.ts` with:

```ts
export async function getRiderEarningHistory(riderId: string, sessionToken?: string) {
  if (!isValidUUID(riderId) || !sessionToken) {
    return emptyEarningsResult();
  }

  const session = await verifyRiderToken(sessionToken);
  if (!session.success || session.session?.id !== riderId) {
    return emptyEarningsResult();
  }

  const riderCheck = await verifyRiderExists(riderId, sessionToken);
  if (!riderCheck.success) {
    return emptyEarningsResult();
  }

  const mondayIso = currentWeekStartIso();

  const [ordersRes, returns, cancelledRes] = await Promise.all([
    supabaseAdmin
      .from('orders')
      .select('rider_earning, distance_km, delivered_at, batch_id')
      .eq('rider_id', riderId)
      .eq('order_status', 'delivered')
      .gte('delivered_at', mondayIso)
      .order('delivered_at', { ascending: true }),
    fetchRiderWeekReturns(riderId, mondayIso),
    supabaseAdmin
      .from('orders')
      .select('rider_earning')
      .eq('rider_id', riderId)
      .eq('order_status', 'cancelled')
      .not('cancellation_stage', 'is', null)
      .gte('updated_at', mondayIso),
  ]);

  const orders = ordersRes.data;

  // Group delivered earnings by IST date (unchanged behavior — chart stays delivered-only).
  const dayMap = new Map<string, { deliveries: number; earnings: number }>();

  for (let i = 0; i < 7; i++) {
    const d = new Date(new Date(mondayIso).getTime() + i * 24 * 60 * 60 * 1000);
    const dIndia = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
    const dateKey = dIndia.toISOString().split('T')[0];
    dayMap.set(dateKey, { deliveries: 0, earnings: 0 });
  }

  for (const order of orders || []) {
    if (!order.delivered_at) continue;
    const orderIndia = new Date(new Date(order.delivered_at).getTime() + 5.5 * 60 * 60 * 1000);
    const dateKey = orderIndia.toISOString().split('T')[0];
    const day = dayMap.get(dateKey);
    if (!day) continue;
    day.deliveries += 1;
    day.earnings += order.rider_earning || 0;
  }

  let totalDeliveries = 0;
  let totalEarnings = 0;

  const weekly = Array.from(dayMap.entries()).map(([date, stats]) => {
    totalDeliveries += stats.deliveries;
    totalEarnings += stats.earnings;
    return { date, deliveries: stats.deliveries, total: stats.earnings };
  });

  // Mirror computeSettlementEarnings: return legs pay only on 'returned';
  // penalties subtract on both 'returned' and 'force_closed'.
  const returnLegEarnings = returns.reduce(
    (sum, r) => sum + (r.status === 'returned' ? Number(r.return_leg_earning ?? 0) : 0),
    0,
  );
  const penalties: RiderPenaltyRow[] = returns
    .map((r) => ({
      orderId: r.order_id,
      friendlyId: joinedFriendlyId(r.orders),
      amount: Number(r.penalty_amount ?? 0),
      reason: r.penalty_reason,
      confirmedAt: r.confirmed_at,
    }))
    .filter((p) => p.amount > 0);
  const penaltyTotal = penalties.reduce((sum, p) => sum + p.amount, 0);
  const cancelledLegEarnings = (cancelledRes.data ?? []).reduce(
    (sum, o) => sum + Number(o.rider_earning ?? 0),
    0,
  );

  return {
    weekly,
    weekTotal: { deliveries: totalDeliveries, earnings: totalEarnings, total: totalEarnings },
    penalties,
    weekPreview: {
      deliveredEarnings: totalEarnings,
      cancelledLegEarnings,
      returnLegEarnings,
      penaltyTotal,
      netTotal: totalEarnings + cancelledLegEarnings + returnLegEarnings - penaltyTotal,
    },
  };
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/tests/unit/actions/riderActions.test.ts -t "getRiderEarningHistory"`
Expected: all three tests PASS.

- [ ] **Step 6: Lint the touched files**

Run: `npm run lint`
Expected: exit 0.

- [ ] **Step 7: Commit (approval-gated)**

```bash
git add src/app/actions/riderActions.server.ts src/tests/unit/actions/riderActions.test.ts
git commit -m "feat(rider): expose penalty rows and week preview in earning history"
```

---

### Task 2: Dashboard aggregate — current-week penalty notice

**Files:**
- Modify: `src/app/actions/riderActions.server.ts:859-880` (`getRiderDashboardData`)

No new test file: this aggregate has no existing unit coverage, its DB inputs are already exercised by Task 1, and the UI contract is covered in Task 4. Do not add a brittle six-queue mock test for it.

- [ ] **Step 1: Extend the return type and parallel fetch**

Replace `getRiderDashboardData` (lines 859-880) with:

```ts
export async function getRiderDashboardData(sessionToken: string, riderId: string): Promise<{
  success: boolean;
  stats?: Awaited<ReturnType<typeof computeRiderStats>>;
  activeOrders?: Record<string, unknown>[];
  pendingReturns?: { returnId: string; orderId: string; createdAt: string | null }[];
  penaltyNotice?: { count: number; total: number } | null;
  authExpired?: boolean;
  error?: string;
}> {
  if (!isValidUUID(riderId) || !sessionToken) {
    return { success: false, authExpired: true };
  }
  const session = await verifyRiderToken(sessionToken);
  if (!session.success || session.session?.id !== riderId) {
    return { success: false, authExpired: true };
  }
  const [stats, activeOrders, pendingReturns, returnRows] = await Promise.all([
    computeRiderStats(riderId),
    fetchActiveOrders(riderId),
    fetchPendingReturns(riderId),
    fetchRiderWeekReturns(riderId, currentWeekStartIso()),
  ]);
  const penalized = returnRows.filter((r) => Number(r.penalty_amount ?? 0) > 0);
  const penaltyNotice = penalized.length > 0
    ? {
        count: penalized.length,
        total: penalized.reduce((sum, r) => sum + Number(r.penalty_amount ?? 0), 0),
      }
    : null;
  return { success: true, authExpired: false, stats, activeOrders, pendingReturns, penaltyNotice };
}
```

- [ ] **Step 2: Verify compile + existing rider-action tests**

Run: `npm run lint`
Expected: exit 0.

Run: `npx vitest run src/tests/unit/actions/riderActions.test.ts`
Expected: all tests PASS (no behavioral change to existing paths; the new 4th query only runs after token verification).

- [ ] **Step 3: Commit (approval-gated)**

```bash
git add src/app/actions/riderActions.server.ts
git commit -m "feat(rider): include current-week penalty notice in dashboard aggregate"
```

---

### Task 3: Earnings tab — "Deductions" card

**Files:**
- Modify: `src/components/rider/EarningsView.tsx` (props/imports/state/effect; card after line 82; settlement badge at lines 160-200)
- Test: `src/components/rider/EarningsView.test.tsx`

- [ ] **Step 1: Write the failing UI tests**

In `src/components/rider/EarningsView.test.tsx`, add this fixture after `populatedResult` (line 71):

```ts
const penaltyResult = {
  ...populatedResult,
  penalties: [
    {
      orderId: '11111111-2222-3333-4444-555555555555',
      friendlyId: 'A12',
      amount: 410,
      reason: '410',
      confirmedAt: '2026-05-28T12:00:00.000Z',
    },
    {
      orderId: '99999999-8888-7777-6666-555555555555',
      friendlyId: null,
      amount: 30,
      reason: 'Food not handed back',
      confirmedAt: '2026-05-29T09:00:00.000Z',
    },
  ],
  weekPreview: {
    deliveredEarnings: 1600,
    cancelledLegEarnings: 49,
    returnLegEarnings: 49,
    penaltyTotal: 440,
    netTotal: 1258,
  },
};
```

Add these tests before the closing `});` of the describe block:

```tsx
  // ─── Penalty Deductions ──────────────────────────────────────────
  it('renders the deductions card with order, amount and net week', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue(penaltyResult);

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.getByTestId('penalty-deductions')).toBeInTheDocument();
    expect(screen.getByText('Order #A12')).toBeInTheDocument();
    expect(screen.getByText('Order #99999999')).toBeInTheDocument();
    expect(screen.getByText('−₹410')).toBeInTheDocument();
    expect(screen.getByText('−₹30')).toBeInTheDocument();
    // Numeric-only reasons are replaced with human copy.
    expect(screen.getByText(/Food return penalty/)).toBeInTheDocument();
    // Non-numeric reasons are shown verbatim.
    expect(screen.getByText(/Food not handed back/)).toBeInTheDocument();
    // Net line: 1600 + 49 + 49 − 440 = 1258
    expect(screen.getByText('Net this week')).toBeInTheDocument();
    expect(screen.getByText('₹1,258')).toBeInTheDocument();
  });

  it('hides the deductions card when the week has no penalties', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue(populatedResult);

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(screen.queryByTestId('penalty-deductions')).not.toBeInTheDocument();
  });

  it('shows the penalty note on an existing settlement badge', async () => {
    mocks.getRiderEarningHistory.mockResolvedValue(penaltyResult);
    mocks.getRiderWeekSettlementStatus.mockResolvedValue({
      success: true,
      data: { settled_at: '2026-05-28T10:00:00.000Z', total_amount: 69, notes: null },
    });

    await act(async () => {
      render(<EarningsView {...defaultProps} />);
    });

    expect(
      screen.getByText(/nets ₹1,258 after ₹440 in penalties/),
    ).toBeInTheDocument();
  });

  it('forwards the session token to the earnings action', async () => {
    await act(async () => {
      render(<EarningsView {...defaultProps} sessionToken="tok-1" />);
    });

    expect(mocks.getRiderEarningHistory).toHaveBeenCalledWith(defaultProps.riderId, 'tok-1');
  });
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/components/rider/EarningsView.test.tsx`
Expected: the four new tests FAIL (`penalty-deductions` not found, token not forwarded); existing tests PASS.

- [ ] **Step 3: Add types, helpers, props, and state**

In `src/components/rider/EarningsView.tsx`:

Replace the import line 10 region by adding the friendly-id helper:

```tsx
import { formatFriendlyId } from '@/lib/formatFriendlyId';
```

After `interface WeekTotal` (line 22), add:

```tsx
interface PenaltyRow {
  orderId: string;
  friendlyId: string | null;
  amount: number;
  reason: string | null;
  confirmedAt: string | null;
}

interface WeekPreview {
  deliveredEarnings: number;
  cancelledLegEarnings: number;
  returnLegEarnings: number;
  penaltyTotal: number;
  netTotal: number;
}
```

Replace `EarningsViewProps` (lines 24-30) with:

```tsx
interface EarningsViewProps {
  riderId: string;
  sessionToken?: string;
  todayEarnings: number;
  todayDeliveries: number;
  todayDistanceKm: number;
}
```

After `formatDate` (line 41), add:

```tsx
function formatPenaltyDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function penaltyLabel(reason: string | null): string {
  const trimmed = (reason ?? '').trim();
  if (!trimmed || /^\d+(\.\d+)?$/.test(trimmed)) return 'Food return penalty';
  return trimmed;
}
```

Change the component signature (lines 43-45) to include `sessionToken`:

```tsx
export default function EarningsView({
  riderId, sessionToken, todayEarnings, todayDeliveries, todayDistanceKm,
}: EarningsViewProps) {
```

Add state after `settlement` (line 50):

```tsx
  const [penalties, setPenalties] = useState<PenaltyRow[]>([]);
  const [weekPreview, setWeekPreview] = useState<WeekPreview | null>(null);
```

Replace the effect body (lines 54-66) with:

```tsx
  useEffect(() => {
    getRiderEarningHistory(riderId, sessionToken).then(async (result) => {
      setWeekly(result.weekly);
      setWeekTotal(result.weekTotal);
      setPenalties(result.penalties ?? []);
      setWeekPreview(result.weekPreview ?? null);
      setLoading(false);

      const { weekStart } = getCurrentWeekRange();
      const status = await getRiderWeekSettlementStatus(riderId, weekStart);
      if (status.success && status.data) {
        setSettlement(status.data);
      }
    });
  }, [riderId, sessionToken]);
```

- [ ] **Step 4: Render the Deductions card**

Insert immediately after the Today Summary Card closing `</div>` (line 82), before the Next payout block:

```tsx
      {/* Penalty Deductions (food-return penalties this week) */}
      {!loading && penalties.length > 0 && (
        <div
          data-testid="penalty-deductions"
          className="bg-[#252525] border border-[#E23744]/40 rounded-2xl p-5 border-l-4 border-l-[#E23744]"
        >
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-[#E23744]/10 rounded-xl flex items-center justify-center">
              <AlertCircle size={20} className="text-[#E23744]" />
            </div>
            <span className="text-xs font-medium text-[#9C9C9C] normal-case tracking-wide">
              Deductions
            </span>
          </div>

          <div className="space-y-2">
            {penalties.map((p) => (
              <div key={p.orderId} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate">
                    Order {formatFriendlyId(p.friendlyId, p.orderId)}
                  </p>
                  <p className="text-[10px] text-[#9C9C9C] font-medium mt-0.5">
                    {penaltyLabel(p.reason)}
                    {p.confirmedAt ? ` · ${formatPenaltyDate(p.confirmedAt)}` : ''}
                  </p>
                </div>
                <span className="text-sm font-bold text-[#E23744] shrink-0">
                  −{formatCurrency(p.amount)}
                </span>
              </div>
            ))}
          </div>

          {weekPreview && (
            <div className="mt-3 pt-3 border-t border-[#363636]/40 space-y-1 text-xs font-medium">
              <div className="flex justify-between">
                <span className="text-[#9C9C9C]">Week earnings</span>
                <span className="text-white">
                  {formatCurrency(weekPreview.deliveredEarnings + weekPreview.cancelledLegEarnings)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#9C9C9C]">Return legs</span>
                <span className="text-white">{formatCurrency(weekPreview.returnLegEarnings)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#E23744]">Penalties</span>
                <span className="text-[#E23744]">−{formatCurrency(weekPreview.penaltyTotal)}</span>
              </div>
              <div className="flex justify-between font-bold pt-1">
                <span className="text-white">Net this week</span>
                <span className={weekPreview.netTotal < 0 ? 'text-[#E23744]' : 'text-[#3AB757]'}>
                  {formatCurrency(weekPreview.netTotal)}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
```

- [ ] **Step 5: Add the penalty note to the settlement badge**

Inside the Week Settled Badge block (lines 160-200), in **both** branches (partial and settled), add this directly after the existing `{settlement.notes && (...)}` block:

```tsx
                  {weekPreview && weekPreview.penaltyTotal > 0 && (
                    <p className="text-[10px] text-[#E23744] font-medium mt-1">
                      This week nets {formatCurrency(weekPreview.netTotal)} after{' '}
                      {formatCurrency(weekPreview.penaltyTotal)} in penalties.
                    </p>
                  )}
```

- [ ] **Step 6: Run the EarningsView tests**

Run: `npx vitest run src/components/rider/EarningsView.test.tsx`
Expected: all tests PASS — the four new ones plus the pre-existing 16.

- [ ] **Step 7: Lint**

Run: `npm run lint`
Expected: exit 0.

- [ ] **Step 8: Commit (approval-gated)**

```bash
git add src/components/rider/EarningsView.tsx src/components/rider/EarningsView.test.tsx
git commit -m "feat(rider): show penalty deductions card in earnings"
```

---

### Task 4: Dashboard — penalty banner + pass the session token

**Files:**
- Modify: `src/app/rider/dashboard/page.tsx` (icons import line 21; state near line 93; `refreshData` near line 217; header/banner near line 468; `EarningsView` render line 491)
- Test: `src/app/rider/dashboard/page.test.tsx` (hoist `defaultStats`; add two tests)

- [ ] **Step 1: Hoist `defaultStats` and write the failing banner tests**

In `src/app/rider/dashboard/page.test.tsx`, after `const riderSession = {...}` (line 108), add:

```tsx
const defaultStats = {
  totalDeliveries: 50,
  totalEarnings: 30000,
  todayDeliveries: 5,
  todayEarnings: 500,
  todayDistanceKm: 12.5,
  todayNightlyBonus: 0,
  todayDeliveryFees: 400,
  todayPickupPay: 100,
  nextBonusMilestone: 6,
  deliveriesUntilBonus: 1,
  bonusProgress: 5 / 6,
  bonusLabel: '₹100 bonus in 1 more deliveries',
};
```

In `beforeEach`, delete the local `const defaultStats = {...}` block (lines 124-137) and keep the assignments that follow.

Add these tests before the closing `});` of the describe block:

```tsx
  // ─── Penalty Banner ──────────────────────────────────────────────
  it('shows the penalty banner when the dashboard reports a current-week penalty', async () => {
    mocks.getRiderDashboardData.mockResolvedValue({
      success: true,
      stats: defaultStats,
      activeOrders: [],
      authExpired: false,
      penaltyNotice: { count: 1, total: 410 },
    });

    render(<RiderDashboardPage />);

    const banner = await screen.findByTestId('penalty-banner');
    expect(banner).toHaveTextContent('Penalty this week: ₹410');
    expect(banner).toHaveTextContent(/see the Earnings tab/i);
  });

  it('dismisses the penalty banner', async () => {
    mocks.getRiderDashboardData.mockResolvedValue({
      success: true,
      stats: defaultStats,
      activeOrders: [],
      authExpired: false,
      penaltyNotice: { count: 1, total: 410 },
    });

    render(<RiderDashboardPage />);

    await screen.findByTestId('penalty-banner');
    fireEvent.click(screen.getByLabelText('Dismiss penalty notice'));
    expect(screen.queryByTestId('penalty-banner')).not.toBeInTheDocument();
  });

  it('does not show the penalty banner when there is no penalty', async () => {
    render(<RiderDashboardPage />);

    await screen.findByTestId('terminal-view');
    expect(screen.queryByTestId('penalty-banner')).not.toBeInTheDocument();
  });
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/app/rider/dashboard/page.test.tsx`
Expected: the two show/dismiss tests FAIL (no `penalty-banner`); the no-penalty test PASSES.

- [ ] **Step 3: Add state and banner data wiring**

In `src/app/rider/dashboard/page.tsx`:

Change the lucide import (line 21) to:

```tsx
import { Bike, BarChart3, LogOut, RefreshCw, Clock, AlertCircle, X } from 'lucide-react';
```

Add state after `const [sessionError, setSessionError] = useState<string | null>(null);` (line 93):

```tsx
  const [penaltyNotice, setPenaltyNotice] = useState<{ count: number; total: number } | null>(null);
  const [penaltyDismissed, setPenaltyDismissed] = useState(false);
```

In `refreshData`, after `setPendingReturns(res.pendingReturns ?? []);` (line 219), add:

```tsx
      setPenaltyNotice(res.penaltyNotice ?? null);
```

Add a reset effect after the `riderRef` effect (line 101):

```tsx
  useEffect(() => {
    setPenaltyNotice(null);
    setPenaltyDismissed(false);
  }, [rider?.id]);
```

- [ ] **Step 4: Render the banner**

Insert immediately after the Header `</header>` (line 468), before `{/* Tab Content */}`:

```tsx
      {penaltyNotice && penaltyNotice.total > 0 && !penaltyDismissed && (
        <div
          data-testid="penalty-banner"
          role="alert"
          className="mb-6 bg-[#252525] border border-[#E23744]/40 border-l-4 border-l-[#E23744] rounded-2xl p-4 flex items-start gap-3"
        >
          <AlertCircle size={20} className="text-[#E23744] shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-white">
              Penalty this week: ₹{penaltyNotice.total}
            </p>
            <p className="text-xs text-[#9C9C9C] font-medium mt-1">
              Deducted from your payout —{' '}
              <button
                type="button"
                onClick={() => setActiveTab('earnings')}
                className="text-[#3AB757] underline font-bold"
              >
                see the Earnings tab
              </button>
              .
            </p>
          </div>
          <button
            type="button"
            aria-label="Dismiss penalty notice"
            onClick={() => setPenaltyDismissed(true)}
            className="p-1 text-[#9C9C9C] hover:text-white transition-colors"
          >
            <X size={16} />
          </button>
        </div>
      )}
```

- [ ] **Step 5: Pass the token to EarningsView**

Change lines 490-496 to:

```tsx
      ) : activeTab === 'earnings' ? (
        <EarningsView
          riderId={rider.id}
          sessionToken={rider.token}
          todayEarnings={stats?.todayEarnings ?? 0}
          todayDeliveries={stats?.todayDeliveries ?? 0}
          todayDistanceKm={stats?.todayDistanceKm ?? 0}
        />
```

- [ ] **Step 6: Run the dashboard tests**

Run: `npx vitest run src/app/rider/dashboard/page.test.tsx`
Expected: all tests PASS, including the three new banner tests.

- [ ] **Step 7: Lint**

Run: `npm run lint`
Expected: exit 0.

- [ ] **Step 8: Commit (approval-gated)**

```bash
git add src/app/rider/dashboard/page.tsx src/app/rider/dashboard/page.test.tsx
git commit -m "feat(rider): show dismissible penalty banner on dashboard"
```

---

## Verification Criteria (goal session)

Real behavior against the live DB/app is the pass condition. Unit tests are supporting evidence, not the criterion. No new orders or fixtures are needed — the ₹410 penalty already exists.

| # | Criterion | Real-world evidence | Pass condition |
|---|---|---|---|
| 1 | Rider is alerted without opening Earnings | Log in as `9876543210` (aryan singh), land on Terminal | Banner reads `Penalty this week: ₹410`; dismiss hides it for the session; a zero-penalty rider sees no banner |
| 2 | Deduction detail matches the DB, not a mock | Compare Earnings card to `select order_id, penalty_amount, penalty_reason, confirmed_at from order_returns where rider_id='715b7303-...' and confirmed_at >= '<week Monday IST>'` | Exactly one row: fallback `#44136412`, `Food return penalty`, `₹410`, `6 Nov` |
| 3 | Rider-facing net equals settlement math | Recompute with `computeSettlementEarnings` inputs for the same week; then re-settle as owner | Card net = **−₹145** (167 + 49 + 49 − 410); after re-settle `rider_settlements.total_amount = -145`, badge shows the penalty note |
| 4 | Auth is enforced on the new reads | Call `getRiderEarningHistory` with a missing token and with a token for a different rider | Both return zeroed `penalties`/`weekPreview`; no penalty data leaks |
| 5 | No-penalty behavior is unchanged | Open Earnings for a rider with zero penalized returns; compare weekly chart + "This Week" total to pre-change values | No Deductions card, no banner; delivered chart/total identical |
| 6 | Read paths do not mutate money state | Snapshot `order_returns`, `orders`, `rider_settlements`, `riders.total_settled` before and after loading Terminal + Earnings | No row or amount changes from viewing the screens |

### Task 5: Verification

**Files:** none.

- [ ] **Step 1: Tier 1 — lint + targeted unit tests**

Run:

```bash
npm run lint
npx vitest run src/tests/unit/actions/riderActions.test.ts src/components/rider/EarningsView.test.tsx src/app/rider/dashboard/page.test.tsx
```

Expected: lint exit 0; all three suites PASS.

- [ ] **Step 2: Tier 2 — production build**

Run: `npm run build`
Expected: exit 0. This is a server-action signature change; the build catches any client/server boundary break.

- [ ] **Step 3: Manual check against the real penalty (no new order needed)**

1. Start `npm run dev`.
2. Log in as the penalized rider: phone `9876543210`, name `aryan singh` (password is whatever the owner set; if unknown, use `scripts/reset-password.mjs`).
3. On **Terminal**, expect the banner: `Penalty this week: ₹410`, with a working "see the Earnings tab" link.
4. Click **Earnings**. Expect the Deductions card:
   - `Order #44136412` (friendly ID is null in DB, so `formatFriendlyId` falls back to `#44136412`) · `Food return penalty` · `6 Nov` · `−₹410`.
   - Week earnings **₹216** (₹167 delivered + ₹49 cancelled outbound), Return legs **₹49**, Penalties **−₹410**, **Net this week −₹145**.
5. Dismiss the banner; it must hide until the rider reloads/re-logs in.

- [ ] **Step 4: Settlement cross-check (optional, owner account)**

Re-run settlement for this rider's current week in admin → Rider Payouts. Expected `rider_settlements.total_amount = -145` and `riders.total_settled` drops from `1535` to `1321`. The Earnings settlement badge should then show `Settled ... -₹145` plus the penalty note.

---

## Self-review

**Spec coverage:**
- "Rider informed of a penalty in the UI" → dashboard banner (Task 4) + Earnings Deductions card (Task 3).
- "Where the penalty came from (order, date, amount)" → `penalties[]` rows with friendly ID/date/reason (Tasks 1, 3).
- "Does the number match the payout?" → `weekPreview` mirrors `computeSettlementEarnings` (Task 1), surfaced as Net line + settlement note (Task 3).
- "Rider sees it without opening Earnings" → dashboard aggregate + banner (Tasks 2, 4).
- Latent empty-Earnings bug fixed (Task 4, Step 5).

**Type consistency:** `RiderPenaltyRow`, `RiderWeekPreview`, `fetchRiderWeekReturns`, `currentWeekStartIso`, `PenaltyRow`, `WeekPreview`, `penaltyNotice` are named identically across tasks. `getRiderEarningHistory` return adds `penalties` and `weekPreview`; `EarningsView` reads exactly those keys.

**Placeholder scan:** none — every step has concrete code, commands, and expected outcomes.

**Deliberate non-tests:** `getRiderDashboardData` aggregate wiring has no dedicated unit test (none exists today; a six-queue mock would be a brittle meta-test). Its data helper is covered by Task 1 and its UI contract by Task 4.
