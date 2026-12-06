# UI / money fixes — exploration report (2026-12-06)

Scope: four issues raised for later planning. **No code changed.** This file is the
working TODO / evidence record; the actual fix plan happens after the accounting
decision in §3.

Verification legend — every checkable claim is tagged:
- `[V]` re-verified this session by reading the file (line numbers current).
- `[E]` from an earlier read this session, **not** re-opened for this file; treat as
  strong but re-confirm before acting.

Priority order (my honest ranking, not the order asked):
1. §3 Penalties — real money defect, needs schema decision first.
2. §4 Tracking text — real contrast failure, but "all black" is the wrong fix.
3. §1 Checkout address — worthwhile; the "forces Detect" premise is wrong.
4. §2 Admin buttons — mostly cosmetic; demoting Override is likely a regression.

---

## 1. Checkout saved-address UX

### What the code already does `[V]`
- Saved cards render at the top of checkout, as selectable rows:
  `src/components/CheckoutForm.tsx:1116-1130` (comment literally says
  "Zomato/Swiggy-style Saved Address Cards at top"), `<AddressPicker view="cards-only" …>`
  at `:1117-1118`, `onSelect={handleSelectAddress}` at `:1121`.
- `handleSelectAddress` (`CheckoutForm.tsx:673-682`) already sets the address,
  lat/lng, delivery fee, `locationConfirmed`, and `showMap` — **no GPS call**. So
  clicking a saved row already selects its location. `setShowMap(true)` at `:678`.
- `AddressPicker` rows: `src/components/AddressPicker.tsx` — `view` prop `:28`,
  `isSelected` `:77`, row click `onClick={() => onSelect(a)}` `:82`, radio
  `id/data-testid="address-radio-${a.id}"` `:110-111`, `checked={isSelected}` `:113`,
  `onChange` `:114` and `:117`, "Selected" badge `:100-102`.
- Address book: `src/lib/addressBook.ts` — key `resto_addresses_v1` `:1`,
  `readAddressBook` `:28`, `upsertAddress` `:52`, `savedAt` `:70`,
  `findAddressByCoords` `:85-86`.

### The actual gaps (why it *feels* like Detect is mandatory)
1. **Nothing is selected by default without a cache.** The mount hydration
   (`CheckoutForm.tsx:307-369`) only auto-selects when `readCustomerCache()` returns a
   cached lat/lng **and** `findAddressByCoords()` matches a saved entry
   (`:343-348`). No cache, or a cache that matches no saved row → every card
   unchecked. Submit is then blocked by `locationConfirmed`
   (`CheckoutForm.tsx:891`, `:965`), so Detect becomes the only visible way forward.
   Note: the *cache* path already sets `locationConfirmed=true` at `:339` and
   `setShowMap(true)` at `:332` — i.e. returning cached customers aren't forced to
   Detect. It's specifically the no-cache / no-match case that dead-ends.
2. **No "Other location" entry.** `setShowMap(true)` fires only in three places:
   cache hydration (`:332`), saved-card select (`:678`), and inside `detectLocation`
   (`:575`, `:600`, `:627`, function `:519-636`). There is no standalone
   "open map → drop a pin" control. To place a custom pin you must hit Detect first,
   then drag.
3. Detect Location is the dominant CTA: `CheckoutForm.tsx:1156-1163`
   (label at `:1162`). Inline map only renders once `showMap` is true:
   `:1173-1189`.

### Proposed direction (for the later plan)
- Default-select: cached match → else most recent saved `savedAt` → else none.
- Add an explicit **"Other location →"** row that opens the map picker; keep GPS
  inside that picker instead of as a competing primary CTA.
- Keep `locationConfirmed` semantics: saved row = confirmed; custom pin = confirmed
  only after a deliberate pin drop/fix.

### Risks / coupling
- **Billable Maps load** — the map already loads on cache hydration (`:332`), so the
  cost exists today for returning customers. The new cost to gate is loading the map
  for "Other location" on demand; do not auto-open the map on plain auto-select.
- **E2E coupling** — ~15 specs click `button:has-text("Detect Location")`:
  `cod-cancel-window.spec.ts:70`, `cod-happy-path.spec.ts:124`,
  `delivery-code.spec.ts:128`, `double-click-repro.spec.ts:71,129`,
  `e2e-payment-edge.spec.ts:104`, `e2e-webhook-integrity.spec.ts:194`,
  `failure-path-sweep-14.spec.ts:75`, `failure-path-sweep.spec.ts:87`,
  `razorpay-upi-payment.spec.ts:142`, `state-ux-repros.spec.ts:135,157,177,209,239`,
  `tracking-link.spec.ts:94` `[V]`. Keeping the "Detect Location" label/role avoids
  churn.
- **Unit tests** `[E]`: `CheckoutForm.addressBook.test.tsx`,
  `CheckoutForm.journeys.test.tsx`, `CheckoutForm.cacheHydrate.test.tsx` assert
  selection / hydration behavior.

---

## 2. Admin order card — wide Override / action buttons

### Current structure `[V]` — `src/components/owner/OrderCard.tsx`
- Out-for-delivery row: `:439-474`.
  - `Bill` compact: `:441-449` (`px-4`, not `flex-1`).
  - **Override**: `:451-460`, `flex-1 px-6 py-2.5`, amber. Rendered **only when
    `onConfirmDeliveryOverride && !!order.rider_id`** (`:451`).
  - **Delivered**: `:461-472`, `flex-1 px-6 py-2.5`, green, and
    `disabled={!!order.rider_id || updating}` (`:463`).
- `ready` row: `:412-438`; `Manual dispatch` also `flex-1` (`:424-436`);
  `Food Ready` `flex-1` at `:405-409`.

### Correction to my earlier take
The two buttons are **not** both live at full width. Because of the opposing
conditions (`Override` only with a rider; `Delivered` disabled when a rider exists),
the row almost always has **one enabled primary + one disabled/greyed** control:
- rider-assigned order → **Override is the only enabled action**;
- non-rider order → Override hidden, Delivered is the primary.

Therefore shrinking Override into a tiny kebab would make the *only working action*
on rider orders tiny — a regression, not an improvement. `Delivered` already renders
at `opacity-40` when disabled (`:469`).

### Proposed direction
- Leave the live control comfortably tappable. If less visual weight is wanted,
  restyle the **disabled** control (it already de-emphasises via `opacity-40`) and
  keep accessible names unchanged.
- Preserve `aria`/accessible names: E2E depends on them `[V]` —
  `owner-delivery-override.spec.ts:99,135` (`getByRole('button', { name: 'Override' })`);
  `acceptance-payout.spec.ts:181,194`, `admin-manual-dispatch-delivery.spec.ts:153`,
  `batch-posthoc-merge.spec.ts:430`, `delivery-code.spec.ts:214,232`,
  `rider-gps-refresh.spec.ts:87` (`name: 'Delivered', exact: true`).

Priority: low. Cosmetic; do not spend a planning cycle on it before §3.

---

## 3. Rider penalties vs unsettled money — the real defect

### Where a penalty originates `[V]`
- Admin Cancelled Orders queue renders the return control with force-close and a
  penalty capped at the refundable amount:
  `src/components/admin/CancelledOrdersClient.tsx:361-374` — `ReturnControl` with
  `canForceClose`, `maxPenalty={Number(order.cancellation_refund_amount ?? 0)}`.
- `ReturnControl` seeds the penalty input from `maxPenalty`
  (`src/components/owner/ReturnControl.tsx:31-33`) and offers `deductFoodCost`
  (`:37`).
- Server writes penalty fields in `src/app/actions/ownerActions.ts`:
  hand-back/confirm path `:1816-1857` (penalty computed `:1849-1852`, `penalty_count`
  bump `:1857`); force-close path `:1915-1949` (`penalty_amount` `:1938`,
  `penalty_reason` `:1939`, `penalty_count` `:1949`).
- Columns: `supabase/migrations/20261026200000_return_penalty_evidence.sql:5-11`
  (`penalty_amount`, `penalty_reason`, `force_close_reason`, `evidence_url`,
  `riders.penalty_count`) `[V]`.

### Where it is supposed to be deducted
- `src/lib/riderPayout.ts:44-75` — `computeSettlementBreakdown`: penalties summed at
  `:62-65`, `netTotal = delivered + cancelled + returnLeg − penaltyTotal` at `:73`.
- Weekly settle: `src/app/actions/settlementActions.ts:169-175` reads returns with
  `penalty_amount` (`:171`) filtered by `confirmed_at` **inside the requested week**
  (`:174-175`); passes totals to the RPC at `:228-237`
  (`p_total_earnings` `:233`, `p_total_amount` `:235`).
- Atomic RPC: `supabase/migrations/20260919000009_settle_rider_week.sql:8-66`;
  computes `v_delta := p_total_amount - v_prev` (`:37`) and applies the delta to
  `riders.total_settled` (`:55-62`) `[V]`.

### Four independent ways a penalty is never collected
1. **Penalty-only weeks are rejected.** `hasSettlementActivity`
   (`riderPayout.ts:77-85`) returns true only for `delivered.length > 0`,
   cancelled legs with non-zero `rider_earning`, or `status='returned'` with
   non-zero `return_leg_earning`. A `force_closed` penalty, or a `returned` row with
   `return_leg_earning=0`, is not "activity" → `settlementActions.ts:189-194` returns
   `"No payable activity found for this rider in the specified week"` (`:192`).
   This is deliberately asserted in
   `src/tests/unit/actions/settlementActions.test.ts:296-333`.
2. **Admin UI refuses negative / zero balances.** `RiderPayoutsPanel.tsx:226-230`
   disables Settle unless `hasPayableActivity` **and** `balance > 0.01`. A penalty
   exceeding the week's earnings can be displayed but never settled.
3. **DB forbids negative settlement totals.** `[V]`
   `supabase/migrations/20260917010000_wave_g_db_integrity.sql`:
   - `:47-51` → `riders.total_settled >= 0`, `riders.total_earnings >= 0`;
   - `:59-65` → `rider_settlements.total_earnings >= 0`, `total_amount >= 0`.
   So even if (1) and (2) passed, `settle_rider_week` would fail the `CHECK` on a
   negative total or negative delta.
   Contradiction: `docs/plans/2026-10-26-phase3-return-money-sla-PLAN.md:23` states
   *"Negative week totals are allowed (carry-forward)"* `[E]` — the schema says the
   opposite.
   The unit test `settlementActions.test.ts:702-760` asserts
   `p_total_earnings: -40, p_total_amount: -40` (`:759-760`) but **mocks the RPC**,
   so it never exercises the real constraint.
4. **No cross-week carry-forward.** `getWeeklyRiderPayouts`
   (`ownerActions.ts:1542`) reads returns with `confirmed_at >= monday` only
   (`:1584-1586`) and balances against that week's settlement row
   (`weekTotalDue` `:1697`, `balance` `:1702`, `hasPayableActivity` `:1718`). A
   penalty confirmed after its week was settled, or in a week with no deliveries,
   disappears from every later payout panel. `riders.total_settled` is written but
   not used to compute any unsettled balance in `src/` outside tests.

### Rider-facing consequence
- `src/components/rider/EarningsView.tsx:255-263` → `payoutBalance = netTotal −
  settledAmount`; `payoutStatus` is `'unsettled'` whenever no settlement row exists —
  even when `payoutBalance` is negative. "Rider owes owner" only renders when a
  settlement row already exists (`:516-520`, label `:543`).
- Dashboard banner `src/app/rider/dashboard/page.tsx:510-531` `[E]` tells the rider
  "Deducted from your payout" — a promise the pipeline above does not keep.

### Options for the later plan
- **A. Carry-forward with explicit application tracking (recommended).** Mark
  penalties that have been absorbed into a settlement; include all unapplied
  penalties in the next settlement regardless of `confirmed_at` week. Requires a DB
  decision on negative totals vs floor-at-zero plus an outstanding-debt field.
- **B. Running per-rider balance / ledger.** Outstanding = all-time earnings +
  return legs − settlements − unapplied penalties. More faithful to "weekly or
  whatever", but needs a real ledger or careful recompute; `riders.total_earnings`
  currently counts only delivered orders, so it cannot be used as-is.

Either option must resolve the `CHECK` constraints (`wave_g_db_integrity.sql:47-51`,
`:59-65`) deliberately — the schema currently only supports option B's
never-write-negatives form.

### Test surface to update
`settlementActions.test.ts` (`:87-108` breakdown, `:296-333` penalty-only reject,
`:702-760` negative), `riderPayout.test.ts`, `riderOwnerSettlementParity.test.ts`,
`EarningsView.test.tsx`, `rider/dashboard/page.test.tsx` `[E]`.

---

## 4. Grey text in the customer rider-tracking sheet

### Grey inventory
- `src/components/OrderTracker.tsx` `[V]`:
  - `text-slate-400`: `:426`, `:452`, `:457`, `:462`, `:467`, `:502`, `:512`,
    `:568`, `:580`, `:600`, `:624`, `:626`, `:747`, `:864`, `:913`.
  - Step tracker: pending icon `text-slate-300` `:694`; label `isActive →
    text-primary`, completed → `text-slate-800`, else `text-slate-300` `:711`;
    description `isActive → text-slate-600`, completed → `text-slate-400`, pending →
    `text-slate-200` `:720`.
  - Footer `text-slate-300` `:951`.
- `src/app/track/order/[id]/page.tsx` `[V]`: `text-gray-400` at `:260` (Back to
  List), `:331` (Subtotal), `:335` (Delivery Fee), `:346` (GST row);
  `text-gray-300` at `:358` (Payment label).
- `src/components/TrackerSheet.tsx` `[V]`: drag handle `bg-slate-200` `:126`,
  chevron `text-slate-400` `:127`.

### Honest assessment
The complaint is legitimate **for the faintest classes only**: `text-slate-200`
(~1.2:1 on white), `text-slate-300` (~1.5:1), and `text-gray-300` are effectively
unreadable and fail WCAG. Approximate ratios; verify with a contrast tool during
implementation.

But "make all text black" is the wrong prescription: most `text-slate-400` usage is
deliberate hierarchy (current vs completed vs pending step, tiny uppercase labels).
Flattening every string to black removes the step-state signal and turns small-caps
labels into noise.

### Proposed direction
- Raise only the sub-`400` greys (`slate-200/300`, `gray-300`) to a readable floor
  (~`slate-600`/`700`, ≥4.5:1).
- Preserve state distinction via icon fill / weight / the step-tracker dots — not via
  faint text.
- Leave the sheet handle/chevron as non-text UI (not a readability issue).

---

## What I would explicitly *not* do
- Don't implement penalty "deduction" before choosing the accounting model; it will
  fail the DB `CHECK` (`wave_g_db_integrity.sql:47-51`, `:59-65`).
- Don't demote the admin Override control — on rider orders it is the only enabled
  action (`OrderCard.tsx:451`, `:463`).
- Don't flatten the tracker text to pure black — fix contrast, keep hierarchy.
- Don't change the "Detect Location" label without migrating the ~15 E2E clicks
  listed in §1.

## Suggested planning sequence
1. §3 — decide schema/accounting model, then settlement + UI + tests.
2. §4 — contrast fix (cheap, isolated).
3. §1 — default-select + "Other location" map picker.
4. §2 — only if still wanted after the rest.
