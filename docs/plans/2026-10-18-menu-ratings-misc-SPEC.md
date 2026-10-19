# SPEC: Menu, Ratings & Misc (Dish Ratings + Veg/Non-Veg + Payout Date + Printer Connection Setting)

Date: 2026-10-18
Status: APPROVED (requirements locked) — implementation plans written just-in-time per part during execution
Scope: Features 1 + 5 + 6 of the 2026-10-18 feature batch + printer connection setting. All parts are INDEPENDENT of the order state machine (Spec: order-lifecycle-hardening) and independent of each other — safe to build in any order, plans cannot go stale.

## Part A — Per-Dish Ratings (Feature 1)

### What we want (locked — matches Zomato/Swiggy)

1. **Only delivered orders can be rated** (verified-purchase-only; rating
   prompt appears when order status = delivered).
2. **Rate only what was ordered** — the dishes in that order, 1–5 stars each,
   optional short text. No free "rate any dish" flow.
3. **One rating per order item**, uniqueness enforced, idempotent resubmit.
4. **Customer display:** aggregate average per dish only once a config-driven
   threshold is met; badge ("Bestseller"/star + count) rather than thin
   averages.
5. **Owner display:** admin dashboard per-dish average + count + recent text.
6. Measures food only — separate from any delivery/rider rating.

### Acceptance criteria

- Server validates order ownership + delivered status on submission.
- One rating per order-item; dish cards show aggregate past threshold; admin
  dashboard shows breakdown.

### Edge cases

- Multiple quantities of one dish → still one rating per item line.
- Dish deleted/renamed → ratings survive via dish ID with display fallback.
- v1 moderation: stars-only vs stars+text — decide during planning (simplest:
  stars + optional text, no moderation, report button later).

## Part B — Veg / Non-Veg Flag + Filter (Feature 6)

### What we want (locked — per-dish flag, NOT a category system)

Industry finding: Zomato/Swiggy mark **each dish** with the FSSAI symbol
(green circle-in-square = veg, brown triangle-in-square = non-veg; red dot
deprecated) and expose a **"Veg only" filter toggle**. No veg/non-veg
categories exist.

1. Single boolean `is_veg` per menu item.
2. Customer menu shows the FSSAI-style mark on every dish card.
3. **"Veg only" pill toggle** on the menu filters client-side, no reload.
4. Admin menu editor gets the per-dish toggle; backfill behavior for existing
   dishes decided during planning.
5. No category hierarchy, no separate veg/non-veg sections.

### Acceptance criteria

- Every dish card renders the correct mark; unset state has defined behavior.
- Toggle filters without reload; dish already in cart but hidden by filter
  still checks out fine.
- Flag survives menu CRUD and the clone/config flow (restaurant-neutral).

## Part C — Next Payout Date Display (Feature 5)

### What we want (locked, minimal)

1. Rider UI shows one line: **"Next payout: <date>"** (weekly cadence,
   Zomato-style Thursday precedent).
2. Payout weekday env/config-driven — no hardcoded weekday in code.
3. Display-only: no payout engine, no ledger changes. Next occurrence of the
   configured weekday; later rides roll into the following week, no proration.

### Acceptance criteria

- Date always in the future, correct next occurrence, timezone-correct (verify
  which timezone the app standardizes on).
- Env var absent → sensible default (Thursday) without crashing.

## Part D — Printer Connection Setting: Wireless + Wired (new, 2026-10-18)

### Problem / current state

Printing runs in the Electron desktop app via `node-thermal-printer` (ESC/POS)
talking to an **EPSON thermal printer over the network (TCP 9100)** — i.e.
wireless/LAN only (`electron/printer/bill.js`, `electron/printer/kot.js`).
Restaurants with a **wired (USB) thermal printer** cannot print.

### What we want (locked)

1. **Keep the existing wireless (TCP 9100) path exactly as is** — no
   regression, same settings fields (host/port).
2. **Add wired (USB) support** as a selectable connection type in printer
   settings. Exact mechanism decided during exploration — candidates:
   Windows print spool via `node-thermal-printer`'s printer adapter (USB
   printer installed as a Windows printer), or a file-device interface.
   Browser tab cannot open raw USB sockets — Electron main process owns this,
   which the current architecture already satisfies.
3. Settings UI: connection type = Wireless | Wired; fields adapt to the
   choice (host/port vs printer name/device); **Test Print** button works for
   both.
4. Both bill (`bill.js`) and KOT (`kot.js`) print through whichever connection
   is configured — the ESC/POS content generation is untouched.
5. Restaurant-neutral: connection details from settings/config, not code.

### Acceptance criteria

- Existing wireless setup keeps working with zero behavior change.
- Wired mode prints a test page, bill, and KOT.
- Fallback/error surface: clear message when the configured printer is
  unreachable (both modes), no silent failures.

### Edge cases

- USB printer name changes / device unplugged → actionable error.
- Both modes configured → one active connection; switching is a settings
  change, not code.
- ESC/POS command compatibility differences between brands — content already
  Epson-oriented; document assumption.

## Constraints

- Server Actions return `{ success, data?, error? }`; try/catch all async.
- No restaurant-specific values in code/migrations/tests — env/config-driven.
- `TEMPLATE-DRIFT` tests stay green.

## Open questions for deep exploration

1. Existing rating/review tables (extend vs replace).
2. Menu item schema + admin editor — where `is_veg` lands cleanly.
3. Which timezone the app standardizes on (payout date correctness).
4. Electron printer settings storage today (where host/port lives) and the
   cleanest wired-print mechanism on Windows for `node-thermal-printer`.
