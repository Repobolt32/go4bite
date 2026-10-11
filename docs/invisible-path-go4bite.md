# Code Audit — Invisible Defects (assumption bugs that pass lint and tests)
## ADAPTED FOR go4bite / RestoLoop template

> Ported from `E:\desktop\go4bite\go4bite-code\invisible-path.md` (sibling clone).
> Counts and Known Leads below were re-verified against THIS repo on 2026-10-09;
> where the source doc disagreed with reality, reality wins. Findings from this
> run go to `docs/invisible-path-report.md`.

## Your role

You are auditing a Next.js 16 + TypeScript + Supabase (Postgres/RLS) restaurant
ordering platform: customer menu/checkout with Razorpay payments, an admin
dashboard, rider delivery tracking with live location, and an order-batching
("combine orders to save delivery cost") engine.

READ-ONLY. Do not modify, fix, or propose patches. Report findings only.

## The bug class you are hunting

**Not** crashes, type errors, lint failures, or failing tests. Those are defended.

You are hunting defects where the code is *obedient and correct as written*, but
the **assumption behind it is wrong**. The machine does exactly what it was told;
it should not have been told that.

Test suites verify "does it do what's specified?" — never "was the spec right?"
Every finding here lives in that gap.

Three layers, only two of which are defended:

| Layer | Defended by | Status |
|---|---|---|
| Does it run? | Lint, types | defended |
| Does it do what's specified? | Tests | defended |
| **Was the spec right?** | **nothing** | **that's your gap** |

### Archetype (a real, confirmed finding — calibrate your search against it)

An owner dashboard polled its database every 5s. That poll also *recomputed paid
Google Maps route requests* for every candidate order pair — every tick, no cache,
no diff, even when nothing had changed. Exposure required the tab open AND two
order queues non-empty.

- Functionally correct. Lint clean. All tests passed. Feature worked as designed.
- Cost: ~₹826/hour of wasted API billing during active rushes.
- Four separate compounding errors, each invisible alone:
  1. A paid third-party call was placed inside a polling timer.
  2. The same feature in a *sibling function* already had a 120s cache — the owner
     paths never got it. Nobody set out to break it; a copy was made before the
     fix, and never revisited.
  3. A field (`riders.current_location`) was selected and never read — a
     fingerprint proving the query was copy-pasted from elsewhere.
  4. The cost estimate in the project notes used the wrong pricing tier and
     understated the burn by 3x. confident and wrong.
- Bonus: the poller had no `document.visibilityState` gate, so a backgrounded tab
  kept paying.

**In THIS repo the archetype is believed FIXED** (`OwnerDashboardClient.tsx:83`
gates on `document.hidden`, and `src/lib/tripRouteCache.ts` is wired in) —
**verify, do not assume**, then hunt the *same shape* everywhere else: every
caller of `getGoogleMapsRouteData` / `getGoogleMapsTripRouteData`, every other
poller.

---

## Damage taxonomy — ALL FIVE TYPES

Classify every finding. Rank by `V1 > V2 > V3`, then `MONEY > PROMISE > SILENCE > SCALE`.

| Type | Definition | Examples |
|---|---|---|
| **MONEY** | Burns cash/quota, or wrongly charges/refunds a customer. **Silent, and it scales with your own success.** | Paid API called in a loop or timer; client-supplied amount trusted server-side; float math on currency; duplicate processing from retried webhooks; copy-paste divergence that multiplies billable calls; a rate limit that looks like a spend ceiling but isn't |
| **SILENCE** | Fails while the system appears healthy. You find out from an angry customer, not an alert. | Swallowed `catch` with no log; optimistic UI showing success on a failed write; "best-effort" error handling that hides systemic failure; zombie timers; metrics/logging that can't fire |
| **SCALE** | Perfectly fine at 10 orders, falls over at 500. Nobody notices until the first busy Saturday. | Unbounded queries re-run on a timer; N+1 loops; in-memory stores with no eviction; connection pool exhaustion |
| **PROMISE** | Wrong information reaches a human. Damages trust — **the one you can't claw back.** | Delivery-time/buffer constants that are wrong; the same business rule in TypeScript AND a SQL stored procedure that drift apart; date/timezone boundary errors; a fee off by a few rupees; a rider sent to the wrong spot |
| **AUTHORIZATION** | Damage spans all four types: `supabaseAdmin` misuse, IDOR, RLS drift, anon-exposed views/RPCs | See items 33–36 |

**Priority:** `MONEY > PROMISE > SILENCE > SCALE`. A silent failure that causes
MONEY or PROMISE damage outranks a pure-SILENCE or pure-SCALE finding.

### Version tags — how to triage

| Tag | Meaning | Rule |
|---|---|---|
| **V1** | Fix now | Report at full depth |
| **V2** | Defer — will handle later | Report, but keep short: location + mechanism + one line |
| **V3** | Defer further | Report only if it's a trap that will mislead a future reader |

**Do not drop V2/V3 findings.** They were deliberately deferred, not ignored — a
documented list is the point.

---

## Threat catalogue — EVERYTHING, nothing excluded

### MONEY

1. **V1 — Paid work inside a loop, timer, or effect.** Any `setInterval`,
   `setTimeout`, React effect, or `for/await` that reaches an external billing API.
   *The API call is correct; the frequency is wrong.* ← already found once (sibling).
2. **V1 — Trusted client input on money, quantity, distance, or time.** Anything
   the browser can assert that the server accepts without independent
   recomputation. Your own rules file names this the #1 anti-pattern.
3. **V1 — Double-processing / missing idempotency.** Providers *deliberately*
   resend webhooks until you confirm. One payment processed twice = double charge,
   double refund, or an order dispatched twice. **In scope even though Razorpay
   internals are not** — dispatch, cancellation, in-app refunds, batch combination,
   and the three cron endpoints all accept retried events.
4. **V1 — Float arithmetic on currency.** Amounts must be integers end to end.
   Any `*`, `/`, or percentage on a rupee amount introduces drift that only shows
   up as a reconciliation gap weeks later.
5. **V1 — Copy-paste divergence that multiplies billable calls.** Two code paths
   90% identical; the missing 10% is where the bug is, and tests cover only the original.
6. **V1 — A cost estimate that used the wrong price column.** The doc is wrong,
   not the code. Check any documented ₹ rate against the live pricing page.
7. **V2 — A "global" rate limit that is really per-instance.** An in-memory
   counter on serverless = one counter per instance. **Already confirmed present** —
   see Known Leads.
8. **V2 — Unbounded reads re-run on a timer.** No row limit; fine until the table
   grows, then every tick pulls more and both latency and bill climb together.
9. **V3 — Quota/spend ceilings that don't bind.** Same root cause as #7, but
   wherever the ceiling is presented as protection in one file while the truth
   lives in a comment 200 lines away in another.

### SILENCE

10. **V1 — Swallowed `catch` with no signal.** Report any place where a
    *systemic* failure is hidden this way, as distinct from a genuinely optional one.
11. **V1 — Optimistic UI reporting success on a failed write.** User believes the
    order went through; it didn't.
12. **V1 — Zombie timers.** An interval or listener that outlives its component
    or screen, quietly polling a page nobody is on.
13. **V1 — Missing visibility gating.** Pollers that keep firing while the tab is
    in the background — especially if the server side of that poll spends money.
14. **V1 — Fire-and-forget promises.** A promise with no `.catch`: work vanishes
    on rejection, no log, no retry.
15. **V1 — Silent clamps.** `Math.max(0, x)`, `Math.min(...)`, `|| 0`. These
    convert a *negative value that indicates a bug* into a plausible number. The
    guard looks defensive; it actually destroys the evidence. **54 occurrences
    located** in non-test `src/lib/*` and `src/app/actions/*`.
16. **V1 — Config that silently defaults instead of failing loud.** An unset env
    var quietly changing behaviour (`E2E_MODE`, `CRON_SECRET`, fallback secrets).
    Your auth correctly throws on a missing `JWT_SECRET` (`src/proxy.ts:6-10`) —
    check whether everything else follows that pattern.
17. **V1 — Error states rendered as neutral, not broken.** An empty array from a
    failed query looks identical to "no orders today."

### SCALE

18. **V2 — No pagination / no `LIMIT`.** Full-table scans from a UI list.
19. **V2 — N+1 over the network.** Nested loops issuing one external or per-row
    query each. (Note: when this also costs money, it is *also* a V1 MONEY finding —
    report it under both.)
20. **V2 — Unbounded in-memory structures.** Maps/arrays that only grow.
21. **V3 — Connection pool / concurrency exhaustion.** Serverless cold starts plus
    a shared Postgres pooler.
22. **V3 — Retry storms.** No backoff on failed external calls; a downstream
    hiccup becomes an amplified self-inflicted outage.

### PROMISE

23. **V1 — A wrong constant.** A buffer, a timeout, an ETA margin, a promise
    margin. Nothing crashes. The number is just wrong, and the damage surfaces as
    a late delivery or a refund weeks later, looking like bad luck.
24. **V1 — The same business rule in more than one language or layer.**
    TypeScript + SQL stored procedure + a client-side copy = guaranteed eventual
    drift. Check they agree on boundary cases *exactly*.
25. **V1 — Sibling functions where one got care and the other didn't.** The
    highest-yield pattern in this repo. One copy got a cache/guard; its twin was
    never revisited.
26. **V1 — Copy-paste with one variable changed.** Same disease as #25, different
    symptom.
27. **V1 — Date and timezone boundary errors.** Day/week/month boundaries computed
    with manual offsets or `toISOString()` (which is **UTC**) while the business
    runs in IST. Reports, settlement windows, "today's orders", offer validity.
    **Manual `+5.5 * 60 * 60 * 1000` offsets at 12 sites** — see Known Leads.
28. **V1 — Slab / boundary off-by-one.** Exactly 5km vs 5.0001km landing in the
    wrong fee bracket; inclusive vs exclusive comparisons.
29. **V1 — State machine allowing impossible transitions.** An order already
    picked up being re-batched, re-dispatched, or cancelled after delivery.
30. **V1 — Hardcoded status strings drifting from the enum.** `'ready'` spelled in
    eight files; the canonical lifecycle lives in one (and again in SQL RPCs).
31. **V1 — Stale or mis-snapshotted distance/fee.** Values computed once at
    checkout and never invalidated, then reused for a decision made an hour later.
32. **V1 — Soft delete not respected in every query.** Deleted rows resurfacing
    in a list, a count, or a batch candidate.

### AUTHORIZATION (treat as its own class; damage spans all four types)

33. **V1 — `supabaseAdmin` (service-role, bypasses RLS) called without an
    authorization check immediately preceding it.** **223 references across 25
    files**, including three `admin/**/page.tsx` server components — see Known
    Leads. This is the single highest-value pass in the audit.
34. **V1 — IDOR.** A Server Action accepts an order/rider/settlement ID and acts
    on it without verifying the caller owns it.
35. **V1 — RLS policy drift.** 65 `CREATE POLICY` statements across 81
    migrations in `tests/supabase/migrations/`, several of which *drop and
    recreate* policies. A later migration can silently narrow or widen an earlier
    one. Trace policies **across migrations**, not per-file.
36. **V1 — A view or RPC exposed to anon that should be service-role only.**
    Verify any guard test's block list is still complete.

---

## Fingerprints — search for these, not for "faults"

You cannot grep for a wrong assumption. You can grep for the residue it leaves.

1. A **paid API call sitting inside a timer or a loop**
2. A **field selected but never read** downstream
3. A **"global" limit that is really per-instance**
4. A **cost estimate that used the wrong price column**
5. A **sibling implementation that got the fix while this one didn't**
6. **`supabaseAdmin` imported into a `page.tsx`** rather than an authorized action
7. A **file with 5+ timers** (mechanically signals a component doing too much)
8. A **manual timezone offset** instead of `Intl.DateTimeFormat`
9. A **guard whose honesty is documented in a different file than its usage**
10. A **comment naming a historical BUG decision that contradicts what the value
    appears to do** — the comment is the truth; the value's appearance is the trap

Groups 1 and 5 alone would probably find every monetary instance.

---

## Known leads (re-verified for go4bite 2026-10-09 — VERIFY, do not assume)

**Already-confirmed facts (do not re-derive, build on them):**

- **Rate limit is per-instance, by explicit owner decision.**
  `src/lib/rateLimit.ts:38-46` carries an honest serverless-limitation warning
  and BUG-003 (2026-09-12) recording that no shared store will be added.
  **The code is honest — the trap is that the caps live at the call sites in
  `src/app/actions/distanceActions.ts:76,84,142,148` and read like spend
  protection.** Report the *gap between call-site appearance and truth*, not
  "the limiter is broken."
- **Timer files: 13** (non-test). Visibility-gated sites: **8**. NOT gated:
  `src/app/admin/layout.tsx` (2 timers, `:104`/`:175`), `LiveOrderBanner.tsx:39`,
  `OrderTracker.tsx` (:137/:164/:205), `track/order/[id]/page.tsx` (:61/:76),
  `owner/OrderCard.tsx:56`, `owner/PrepTimer.tsx:30`. GATED:
  `OwnerDashboardClient.tsx:83` (+ `visibilitychange` listener), `rider/dashboard/page.tsx:234`,
  `rider/OrderBroadcast.tsx:81,104`, `CheckoutForm.tsx:104`, `useBackgroundLocation.ts:143`.
- **The archetype poller appears FIXED here**: `OwnerDashboardClient.tsx:83`
  has `if (document.hidden) return; // F1` and `ownerActions.ts` uses
  `fetchTripRouteCached` (`tripRouteCache.ts`). Re-verify, then hunt uncached
  siblings: direct `getGoogleMapsRouteData` calls at
  `distanceActions.ts:66,131`, `orderActions.ts:264`, `CheckoutForm.tsx:343,437`,
  and the recommendation loops `ownerActions.ts:620-700, 980-1050`,
  `riderActions.server.ts:890-980`.
- **`supabaseAdmin`: 223 references in 25 files** — top consumers:
  `ownerActions.ts` (58), `riderActions.server.ts` (32), `orderActions.ts` (23),
  `adminActions.ts` (20), `api/webhook/razorpay/route.ts` (12), `offerActions.ts`
  (12), `settlementActions.ts` (10), `riderManagementActions.ts` (7),
  `trackActions.ts` (5), plus `src/app/admin/orders/page.tsx` (4),
  `admin/offers/page.tsx` (2), `admin/cancelled-orders/page.tsx` (2).
- **`src/app/admin/layout.tsx` is `'use client'` and has no
  `verifyAdminSession`.** The real guard is **`src/proxy.ts`** (Next 16
  middleware→proxy rename): checks `admin_session` cookie, verifies JWT + `role === 'admin'`,
  throws loud on missing `JWT_SECRET`, and contains an `E2E_MODE`/`E2E_ALLOWED`
  bypass (dev-only, refuses when `NODE_ENV === 'production'`).
  **Determine what that guard actually protects** — page HTML only vs the data
  fetched via `supabaseAdmin` inside those `page.tsx` files and the Server Actions
  they call — **before** concluding anything about the three `page.tsx` files.
  Also: only 2 of 11 admin pages call `verifyAdminSession` themselves
  (`settings`, `offers`).
- **`src/app/api/rider/location/route.ts` is the positive reference pattern**
  (Bearer token, `riderId` derived server-side) — but it does import
  `supabaseAdmin` (3 refs); confirm the auth check still precedes every use.
- **Manual IST offsets at 12 sites**: `src/lib/weekRange.ts:3`,
  `src/lib/plans.ts:1`, `settlementActions.ts:124`, `reportActions.ts:33,85,94`,
  `ownerActions.ts:1651,1728`, `riderActions.server.ts:666,1054,1078,1090`.
  Pattern: `new Date(t + 5.5*60*60*1000).toISOString().split('T')[0]` —
  `toISOString()` is UTC. Trace whether any produced date string can be a day off.
- **54 silent clamps** (`Math.max(0`, `Math.min(`, `|| 0`) across non-test
  `src/lib/*` and `src/app/actions/*`.
- **No fire-and-forget `.then()` in `src/app/actions/*`** (0 matches) — this axis
  looks clean so far; confirm and state it as a negative result.
- **Cron endpoints — all three** (`complete-stuck-orders`, `reconcile-payments`,
  `recover-refunds`) compare `x-cron-secret` header to `CRON_SECRET`.
  Verify fail-closed behaviour when `CRON_SECRET` is unset, and **idempotency
  of each handler** — still open.
- **`isDelayBatchable` (`src/lib/batch.ts:93`)** call sites:
  `riderActions.server.ts:383,974`; `ownerActions.ts:678,831,1039,1219`.
  **Known asymmetry to verify**: `ownerActions.ts:758/761` allows orderA
  `'preparing'|'ready'` but orderB only `'ready'`, while the twin combine path at
  `1146/1149` allows both in `'preparing'|'ready'`. Check TS↔SQL parity with batch
  RPCs in `tests/supabase/migrations/`.

**Unverified hypotheses — investigate:**

- **The delay gate** (`isDelayBatchable`) across its TS callers, the owner/rider
  flows, and any batch SQL RPCs — are all implementations semantically identical,
  especially boundary conditions and `PROMISE_BUFFER_MIN`?
- **Order status lifecycle** is
  `created → confirmed → preparing → ready → out_for_delivery → delivered`
  (+ `cancelled`). Verify no code path can dispatch, batch, or route on a status
  that shouldn't permit it.
- **Sibling pollers**: does every consumer of Google routes use
  `tripRouteCache`? Known direct callers listed above.
- **Cron idempotency** — money paths: `complete-stuck-orders`,
  `reconcile-payments`, `recover-refunds`.

---

## EXPLICITLY OUT OF SCOPE — do not report

1. **Razorpay integration internals** (`src/lib/razorpay.ts` and its direct SDK
   wiring) — being rewritten wholesale. **Idempotency issues outside that file
   (webhook route, refunds, dispatch) remain in scope.**
2. **Code style, naming, comments, structure, dead code** — *except* where a dead
   input is evidence of copy-paste (report as a supporting fingerprint for a real
   finding, never standalone).
3. Anything that cannot be demonstrated without a migration or infra change —
   but **report it anyway if it qualifies as a V3 trap**, flagged as
   "needs migration to demonstrate."

Everything else — **including rate limiting, quota ceilings, and scale** — is in
scope. Those are deferred in *time*, not excluded.

---

## Method

- **Verify before reporting.** Quote the actual code. Trace the real call path
  from trigger to damage. If you cannot name a concrete file and line and walk the
  mechanism step by step, you do not have a finding — you have a suspicion.
  Label it `SPECULATIVE` and say what would confirm it.
- **Do not report a finding without explaining what actually breaks and who
  notices.** "No rate limit" is not a finding. "Spending is unbounded above X
  because Y" is.
- **Distinguish design decisions from bugs.** Where a comment documents a deliberate
  owner decision, the finding is the *mismatch between that truth and how the code
  reads*, not the decision itself.
- **Do not pad.** A list of 10 real findings beats 50 "consider refactoring" items.
- **Negative results are valuable.** State what you checked and found clean.
- Prefer depth on money paths over breadth across the repo.

---

## Output format

One entry per finding. Sort by `V1 → V2 → V3`, then `MONEY > PROMISE > SILENCE > SCALE`,
then severity.

```
### [N]. <one-line title>
- **Damage:** MONEY | SILENCE | SCALE | PROMISE | AUTHORIZATION
- **Version:** V1 | V2 | V3
- **Severity:** critical | high | medium | low
- **Confidence:** VERIFIED | LIKELY | SPECULATIVE
- **Location:** path/to/file.ext:LINE (and every other site in the chain)
- **Mechanism:** the step-by-step path from trigger to damage (numbered)
- **Why tests miss it:** one or two sentences
- **Evidence:** the actual code, quoted
- **Blast radius:** who/what is affected, and under what conditions it triggers
- **Fingerprint:** does this smell copy-pasted? any dead inputs or sibling
  divergence? (if yes, show the divergent sibling)
```

Close with, in this order:

1. **The single most dangerous V1 finding** and why, in one paragraph.
2. **A V2/V3 backlog** — a compact table: title, damage type, location, one-line
   mechanism. No prose.
3. **An inventory of what you checked and found CLEAN** — explicitly. Negative
   results are valuable; state them.

### Reading this file alongside the repo

- `AGENTS.md` — project map, commands, verification tiers
- `.kiro/steering/architecture.md`, `.kiro/steering/project-conventions.md`,
  `.kiro/steering/coding-standards.md`
- `KNOWN-BUGS.md` — T-xxx findings registry (T-021: full E2E suite never green
  in one run, OPEN). Overlaps with open T-items are "known", not new.
- `docs/PATH-TEST-PLAN.md` — scenario-walk test plan + run rules
- Migration facts: **81 SQL files in `tests/supabase/migrations/`** (the old
  `supabase/` directory is deleted in the working tree — uncommitted move; do not
  re-derive counts from stale docs that say 66 or point at `supabase/migrations/`)
- Action facts: **20 action files / 95 exported functions** in `src/app/actions/`
