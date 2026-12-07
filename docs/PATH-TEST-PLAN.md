# Path Test Plan — Resto Template (Bug-Hunting)

Two lenses, one goal: find hidden bugs by *walking paths*, not reading code.

- **Part A — Scenario walks** (manual / real-world): break one thing, walk the whole flow.
- **Part B — Systematic matrix** (agent-runnable): every surface × happy / fail / edge.

**Passing rule:** a path passes only when order state, money state, and what every role sees
all end up correct — never just because the screen looks fine.

Companion: `KNOWN-BUGS.md` (findings registry, T-xxx entries). Part A adapted from the
desktop failure-path plan; Part B from the clone-verification session.

---

## How to run (agent instructions)

Repo: `E:\desktop\go4bite\go4bite-code` · Supabase target: whatever `NEXT_PUBLIC_SUPABASE_URL`
in `.env` resolves to (shared with local dev; `.env.e2e` adds E2E-only keys, not a separate project).

- Env vars do NOT persist between shell calls — re-hydrate in the SAME invocation:
  `Get-Content .env.e2e | ForEach-Object { if ($_ -match '^([^#][^=]+)=(.+)$') { Set-Item -Path "env:$($matches[1])" -Value $matches[2] } }`
- Free ports 3000 AND 3001 before Playwright (config has two webServer entries; :3001 is keyless).
- NEVER pipe Playwright output through Select-String/Out-String (buffering hangs). `Tee-Object` only.
- Full E2E ≈ 87 tests / 29 files (nightly scale; `npm run test:e2e:smoke` = 6 specs / 15 tests
  for fast screens). Unit ≈ 2,650 tests. Known noise to ignore: GoTrueClient multiple instances,
  Maps Marker deprecation, next/image warning, ECONNRESET in webServer log.
- Offline/delivery global-toggle specs can interfere with parallel checkout tests — isolate
  those (single spec or `--workers=1`) before filing a failure.
- Use subagents for independent surfaces; keep state-mutating runs (global toggles, DB seed) serial.
- Safety: never touch `.env`; never commit; never delete/move files without explicit ask;
  `.planning/` read-only; no destructive migration edits; Razorpay/auth code needs approval.

Baselines before hunting: `npm run test` (unit) → integration suite → full `npx playwright test`.
Record counts. Do not hunt until the baseline is understood.

---

## Part A — Scenario walks

Test by situation, not by feature. **Break** = the one thing you wrong. **Should be** = correct
outcome (money + order state are truth). **Watch for** = typical wrong outcomes to catch.

### 1. Customer — Location & Serviceability

**1.1 Location permission denied** — Deny permission → checkout → Detect Location.
Should be: clear message + map fallback, drag-pin continues, submit blocked until real pin;
restaurant coordinates never silently used. Watch: dead end; restaurant pin as delivery pin; ₹0 fee.
**1.2 Geolocation unsupported (old browser/webview)** — No geolocation support at all.
Should be: same soft fallback; ordering never dead-ends. Watch: error only, no way to order.
**1.3 Address outside delivery radius** — Pin beyond max radius → submit.
Should be: error with distance, coordinates cleared, both pay buttons blocked, fee reset.
Watch: old coordinates still submit; stale fee; out-of-range accepted.
**1.4 Distance service unavailable** — Route calc fails (no key / network blocked).
Should be: server rejects submission — never accepted with zero fee. Watch: free-delivery exploit.
**1.5 Restaurant closed mid-checkout** — Owner goes offline with customer cart full.
Should be: rejected "restaurant unavailable", cart preserved. Watch: accepted while closed; cart wiped.
**1.6 Delivery disabled globally** — Owner disables delivery mid-checkout.
Should be: rejection + location detection also refuses. Watch: order slipping through before next load.

### 2. Customer — Ordering & Cart

**2.1 Item becomes unavailable in cart** — Owner disables item customer already has.
Should be: server rejects naming the item; cart shows what to remove. Watch: phantom item accepted.
**2.2 Price changed in cart** — Owner changes price after add.
Should be: server recalculates from real price; client never trusted. Watch: client total charged.
**2.3 Two customers, same item** — Submit simultaneously.
Should be: atomic; no partial order, no duplicate charge. Watch: order row without items; double insert.
**2.4 Cart tampering** — Edit storage: price 200→1, qty→9999.
Should be: server ignores client prices entirely; absurd qty rejected. Watch: client totals accepted.
**2.5 Refresh/back/double-click during checkout** — At each step.
Should be: no duplicate order; submit disabled while loading. Watch: two orders from one click.
**2.6 Session expiry / old tracking link** — Open stale link (other browser / past week).
Should be: polite denial; no order data leaked. Watch: details visible without authorization.
**2.7 Idempotent retry after network failure** — Submit → kill network mid-submit → reconnect →
retry the same cart, or double-click pay fast.
Should be: the retry reuses the same idempotency key (bound to the cart fingerprint in
sessionStorage) so the server dedupes to exactly one order; editing cart/address rotates the key;
completed order rotates it too. Corrupted/absent storage falls back to a fresh attempt — server
must still refuse a true duplicate. Watch: two orders from one intent; the same key reused
across a genuinely different cart.

### 3. Payment

**3.1 Internet dies during payment** — Cut network right after payment window opens.
Should be: order stays pending; recovery is provider-true — the reconcile sweep fetches the
Razorpay payment and auto-confirms ONLY `captured` for the exact order amount (24 h window on
recently-updated orders; sweep skips when Razorpay unconfigured; DB failure → 500 + heartbeat,
never silent). Retry after reconnect reuses the same idempotency key (see 2.7). Watch: money
taken + order stuck forever; retry creating a second order/charge.
**3.2 Payment succeeds, confirmation lost** — Block the verify request.
Should be: webhook events go through a claim ledger — one event claimed once (`claimed` /
`reclaim` / `duplicate`), processed idempotently, finalized `processed`/`failed`; a replay
arrives as `duplicate` and changes nothing. Watch: double confirm; event stuck in-flight after
a crash mid-processing; ledger row written but order update lost.
**3.3 Payment cancelled by customer** — Dismiss payment window, retry.
Should be: pending; retry reuses the same payment order; loading resets. Watch: stuck spinner; new charge.
**3.4 Payment failed (bank decline)** — Failure instrument.
Should be: clear failure; not marked paid; retry or switch COD. Watch: marked paid on failure.
**3.5 Authorized-not-captured / amount mismatch** — Signature valid but payment only authorized,
or provider amount ≠ order total, or provider fetch unreachable.
Should be: fail closed — no `paid` status without a provider fetch proving `captured` and the
exact paise (amount minus amount_refunded). Unreachable provider → refused, never paid on a
guess. The reconcile sweep labels mismatches (`amount-mismatch`, `paid-but-not-captured`) →
flags `requires_refund`; `already-refunded` rows are left untouched so no double auto-refund;
untraceable orders only logged. Watch: paid on authorized-only funds; a legit partial/full
refund mistaken for a wrong charge and re-refunded.
**3.6 Staged customer cancellation** — Cancel at each stage: ≤30 s free window, pre-dispatch,
rider assigned, out-for-delivery.
Should be: a stage ladder (0–3) computes the refund amount server-side and shows it
pre-confirm: stage 0 (no cooking started — the ≤30 s free window, or an order auto-cancelled before acceptance) refunds the full total; stages 1–2 refund the total minus the flat cancellation fee; stage 3 refunds the total minus the flat fee minus the delivery fee, less payment gateway charges, and is paid only after the food is confirmed returned. Amount + `cancellation_stage` stored at cancel
time — even when payment hasn't landed yet — and NOT recomputed later (a retry must not
silently shift the stage 1→2). Cancelled order never keeps `delivered_at`. Watch: wrong ladder
amount; refund computed from client input; stage shifting between failed attempts.
**3.7 Stage-3 return handback** — After a stage-3 cancel (food already picked up), the rider
must hand the food back to the restaurant.
Should be: return record is created with the cancel and a return OTP issued; the rider
verifies the OWNER-shown code (owner panel displays it); `handed_back_at` stamped exactly
once (guarded by pending status + null stamp; repeat verify is a silent success); wrong code
increments attempts → 3 strikes = 5-minute lockout; expired code re-shown by the owner; no
code issued → "ask the restaurant"; someone else's return → "Not your return". The SLA sweep
force-closes returns open > 20 min (RETURN_FORCE_CLOSE_MINUTES). Watch: handback marked
without a code; lockout bypass via spam; a return opened forever; non-owner rider stamping.
**3.8 Refund execution + clamping** — Any refund path (admin cancel, manual mark, cron).
Should be: amount precedence — admin override > stored `cancellation_refund_amount` > full
captured residual — always clamped to provider `amount − amount_refunded`; refused when
payment_status is not paid/requires_refund or no provider payment ID; provider unconfigured →
order flagged `requires_refund`, not silently skipped. Watch: refund exceeding captured money;
second full refund after a manual partial; refund on an unpaid/pending order.
**3.9 Refund stuck recovery** — Crash the DB write after the refund API call, or let a refund sit.
Should be: the recover-refunds sweep picks up stuck refund states from provider truth; a
provider fetch FAILURE must never revert `refund_processing` back to `paid` (HUNT-014 — a
timeout doesn't prove absence of a refund). Watch: paid shown while money was refunded;
refund stuck forever with nobody signaled.

### 4. Owner

**4.1 Order appears while dashboard closed** — Place order, then open dashboard.
Should be: visible immediately, correct items/total/address/pin. Watch: missing until manual refresh.
**4.2 Owner cancels paid order** — With reason.
Should be: cancelled + who/why recorded; refund triggered/flagged; customer tracking reflects it.
**4.3 Status changes while customer watches** — Advance each status.
Should be: tracking updates in order, never backwards. Watch: stale "confirmed" while out for delivery.
**4.4 Menu edit during active orders** — Change price/name of item in a placed order.
Should be: placed order keeps order-time price; new orders use new price. Watch: old totals mutating.
**4.5 Actions on already-cancelled order** — Advance/cancel/modify again.
Should be: rejected cleanly. Watch: original cancel reason overwritten; status un-cancelled.
**4.6 Pickup-code handshake** — New path. Owner accepts an order → a 6-digit pickup code is
minted once per order: keyed HMAC hash (order-bound) + AES-GCM sealed copy for owner display;
plaintext never stored; hash must be unique among that restaurant's OPEN codes (collision →
re-mint, 5 attempts).
Should be: owner panel polls and shows the code while order is preparing/ready; rider assigned +
preparing/ready + code open can read the same code; the code-matched handover at dispatch stamps
`pickup_otp_verified_at`; cancel closes the code (closed_at/reason/by). Watch: accept
succeeding with a mint failure but no recovery; a reusable/predictable code; plaintext in DB.
**4.7 Dispatch handover** — Owner moves to OFD (dispatch).
Should be: rider must be online + active (RIDER_OFFLINE refusal names the rider); for a batch,
the sibling stop must be `ready` or the trip is not dispatched; code rows ensured for every
stop even for pre-deploy orders; dispatch idempotent per status guard; route polyline ensured
after dispatch. Watch: dispatching on a pending sibling; code row missing → rider forever
"not dispatched"; polyline absent → ETA/track degrades silently.
**4.8 Owner delivery override (audited)** — Rider unreachable → owner confirms delivery.
Should be: reason MANDATORY (3–500 chars); only OFD + assigned-rider + pickup-verified orders
(refusals say exactly which proof is missing); batch stop 2 first requires stop 1 delivered;
pay = stored earning, else slab-recomputed from distance, else refused with "re-dispatch";
settles through the SAME deliver_order RPC as the rider path → credit exactly once; audit
stamp (at/reason/by) written once, idempotent — a repeat tap after a stamp failure re-stamps
only the audit, never re-credits. Watch: double rider credit; override on a riderless order;
override without pickup verification; audit stamp failing silently.
**4.9 Admin force out-for-delivery** — Admin force-moves an order to OFD.
Should be: an audited handover — stamps pickup-verified (in person) + manual_dispatch note so
the rider can still complete delivery (deliver refuses rows without proof). Watch: a forced
order the rider can never deliver; status-transition rules bypassed elsewhere.
**4.10 Riderless / Rapido flow** — Book for Rapido; owner marks delivered directly.
Should be: Rapido booking allowed once (already-rider or already-booked → refuse); owner's
standard delivered button only for riderless OFD orders and marks COD as paid; stale riderless
OFD > 2 h swept by the cron; rider-ASSIGNED stuck order is never auto-completed. Watch:
double Rapido booking; auto-completing a rider's order and paying him nothing.

### 5. Automation & Timers

**5.1 Auto-cancel vs slow customer** — Unpaid order sits past window.
Should be: auto-cancelled with marker; late payment → revive-or-refund. Watch: timer cancelling paid orders.
**5.2 Auto-cancel vs payment race** — Pay at the last seconds.
Should be: exactly one outcome — paid+confirmed XOR cancelled+refunded. Watch: both/neither written.
**5.3 Offers expiring mid-checkout** — Offer expires between apply and submit.
Should be: server recomputes with valid offers only. Watch: expired discount applied server-side.
**5.4 Cron running twice** — Invoke twice back to back.
Should be: idempotent. Watch: double refunds, duplicate notifications.
**5.5 Stuck-order sweep** — Leave a riderless OFD order > 2 h; invoke the cron twice.
Should be: auto-complete ONLY riderless orders (Rapido/manual dispatches the owner forgot);
rider-assigned stuck orders untouched (they must settle through deliver_order so earnings
move); cron endpoints reject unauthenticated calls; each run records a heartbeat (ok/error)
so silence is detectable. Watch: auto-complete crediting/robbing a rider; cron expenses
failing silently.
**5.6 Reconciliation sweeps twice / overlapping** — reconcile-payments + reconcile-webhook-events
run while a webhook lands mid-sweep.
Should be: sweeps are bounded and guarded (status-guarded updates, claim ledger) so a
concurrent webhook and a sweep confirm exactly once; nothing auto-refunds — only
captured-but-not-paid gets auto-confirmed, mismatches only FLAG. Watch: double confirmation
across sweep+webhook; a flag overwriting a just-confirmed paid state.

### 6. Rider

**6.1 Rider goes offline after accepting** — Airplane mode mid-shift.
Should be: owner can see stalled delivery and reassign; updates fail visibly. Watch: stuck OFD, silent failure.
**6.2 Two riders accept same order** — Race.
Should be: one winner, other gets "already taken". Watch: both feel ownership; double earnings.
**6.3 Premature "delivered" (three-proof gate)** — New gate. Tap delivered without the pickup
handshake, or from far away, or with dead GPS.
Should be: refused unless ALL proofs exist: (a) `pickup_otp_verified_at` stamped at handover,
(b) rider's last known valid GPS within arrival tolerance of the delivery pin, (c) OFD status.
Missing/implausible GPS = no proof — fail closed, with a clean named refusal. A repeat tap
after success is a SILENT SUCCESS (idempotent — deliver_order is status-guarded, no double
credit). Batch stop 2 needs stop 1 delivered first. Watch: skipped statuses accepted; a
forged position crediting an undelivered order; double-credit on reconnect retries.
**6.4 Rider session expiry mid-shift** — Token expires, then act.
Should be: forced re-login, order state untouched. Watch: action applied unauthenticated; crash loop.
**6.5 Earnings on cancelled/revived orders** — Inspect payout view.
Should be: nothing for cancelled; exactly one payout for revived delivered. Watch: paid for cancelled.
**6.6 Payout slabs** — New: distance-based rider pay (slabs ≤2 km, ≤3.5 km, per-km from
app_settings; read failure falls back to defaults).
Should be: earning snapshotted at accept; at delivery the STORED earning wins over a recompute;
unresolvable earning → clean refusal ("re-dispatch this order"), not ₹0; null `distance_km` →
stored earning preserved. Watch: slab change retroactively altering old orders; recompute
overriding a stored amount; missing distance paying nothing silently.
**6.7 Rider returns queue** — Open the rider app after a stage-3 cancellation assigned to you.
Should be: pending returns visible; verifying the owner-shown code stamps handback once (see
3.7); wrong/expired/locked handled per 3.7; returns that never handed back are force-closed by
the SLA sweep. Watch: return invisible to the assigned rider; handback stamp racing the sweep.
**6.8 GPS refresh before settlement** — Plane mode near the customer, then deliver tap.
Should be: the deliver tap flushes a fresh GPS fix (best-effort upload) BEFORE settlement so
proof-of-position holds; a still-failing fix keeps the 6.3 refusal instead of settling blind.
Watch: settle-from-stale-GPS; the refresh swallowing auth errors.

### 7. Environment & Connectivity

**7.1 Slow network (3G)** — Walk full flow throttled.
Should be: loaders everywhere; no double submits; clear timeouts. Watch: invisible waits, half-rendered checkout.
**7.2 Full offline** — Offline on each page, then reconnect.
Should be: clear handling; no corrupted state; clean recovery. Watch: cart wiped; ghost "order placed".
**7.3 App backgrounded mid-flow** — During payment/location; return later.
Should be: state survives or resets cleanly; payment reconciled. Watch: lost callback; stuck spinner.
**7.4 Old cached version** — Old tab after new deploy → submit.
Should be: works against old contract or fails with "refresh please" — never corrupts. Watch: silent misbehavior.

### 8. Plans, usage & license (SaaS layer) — new surfaces

**8.1 Order quota boundary** — Hit the plan's included-orders cap exactly, in the IST
billing month.
Should be: usage counts the billing month in IST; boundary order +1 shows overage = 1 at the
overage rate; legacy license without a plan = unlimited. Watch: UTC-vs-IST month spill;
boundaries inclusive/exclusive off-by-one.
**8.2 Plan expiry** — Cross plan expiry date (end-of-day IST semantics).
Should be: countdown/lock per state; expiry on the exact last second OK. Watch: lock a day early;
infinite grace.
**8.3 License states + transitions** — Valid / expiring / expired / unset / license service down.
Should be: each state shows the correct lock screen or banner (grace for transient service
down); transition alerts fire once, not per-request spam; service recovery lifts the lock
without manual action. Watch: permanent lockout after a transient outage; banner
disappearing on refresh.

---

## Part B — Systematic matrix (agent PASS/FAIL hunt)

For each row: execute → record PASS / FAIL / BLOCKED + exact evidence (command + observed).
Add rows whenever a new transition is discovered. Every FAIL → T-xxx entry in `KNOWN-BUGS.md`.

### B1 · Customer surface

- Menu loads: with images; with NULL `image_url` + NULL `category_id` (clone condition) → PASS
  requires non-empty menu; zero items; unavailable items hidden; 100+ items volume sanity.
- Cart: add/remove/qty bounds; reload persistence; corrupt storage auto-repair; legacy key
  migration; multi-tab conflicts; tamper (price→1, qty→9999, negative qty, unknown item id).
- Cart vs menu drift: price change → server recompute; item removed → named rejection.
- Checkout validation: blank/whitespace address; phone formats; missing geo; radius in/out
  boundary; route service down (server gate, never ₹0 fee); below min order; closed mid-flow;
  delivery off mid-flow; stale preview fee.
- Offers: percent/flat happy; expired mid-checkout; max_amount cap; tampered config
  (negative/NaN/huge); duplicate active types; stacking rules.
- Payment: Razorpay success/failure/cancel-retry; signature tamper; forged webhook signature
  rejected; webhook replay → ledger `duplicate`, idempotent; lost confirmation recovered by
  sweeps (captured-only auto-confirm); internet cut mid-payment; retry reuses idempotency key.
- Checkout idempotency key: same cart fingerprint + retry → same key, one order; cart/address
  edit rotates; sessionStorage only; corrupted storage → fresh attempt; rotated on completion.
- Staged cancellation: each stage shows correct refund ladder (0–3, both tax modes); amount
  frozen at cancel; retry never shifts stage; stage 3 → return + OTP flow; cancelled order
  never keeps delivered_at.
- Tracking: status order; refresh mid-flow; never backwards; stale/expired session denied;
  COD cancel window; paid cancel → refund path.
- License: valid / expired / unset → correct lock-screen state; license service unreachable.

### B2 · Admin surface

- Login: happy; wrong password; brute-force rate limit; session expiry; **rider token must NOT
  reach admin** (role-claim middleware).
- Orders: accept/prep/ready/dispatch manual; batch combine (detour ≤1.4×, savings >0; chips
  suppressed otherwise); staged cancels with refund ladder + return flow; actions on cancelled
  rejected; dashboard closed → order visible on open with correct totals.
- Menu edit during active orders → placed order keeps order-time price.
- Refunds: `requires_refund` sweep; `refund_processing` recovery; owner cancel paid → flag +
  customer notice.
- Offers CRUD: invalid config rejected; duplicate active type rejected by DB constraint.
- Settings: delivery on/off; closing time; `app_settings` save (TEXT `id` — watch cast errors);
  coordinate change reflected in batch SQL.
- Reports: soft-deleted excluded; date boundaries; rider payouts correct.
- Rider management: create/deactivate → token revoked immediately; settlement increments once.
- Cron: auto-cancel expired (auto marker); double-run idempotent; late payment after cancel →
  revive-or-refund.
- Pickup codes: minted once per order at accept (HMAC hash + AES-GCM seal; plaintext never in
  DB); hash unique among open codes (collision re-mints ≤5×, then clean error); owner panel +
  rider see the SAME code in preparing/ready only; closed on cancel (closed_at/by/reason).
- Dispatch: rider must be online + active (RIDER_OFFLINE named); batch sibling not `ready` →
  trip refused; code rows ensured per stop (pre-deploy backfill); dispatch status-guarded.
- Owner override: reason 3–500 mandatory; only OFD + rider + pickup-verified; batch stop-first;
  pays stored earning > slab recompute > refuse; settles via deliver_order exactly-once;
  audit stamp idempotent; stamp-failure re-tap never re-credits.
- Admin force-OFD: audited in-person stamp + manual_dispatch note; rider completion still
  works after the force.
- Riderless: Rapido booked once; owner delivered button ONLY for riderless OFD (COD → paid);
  >2 h riderless stuck auto-completed, rider-assigned never.
- Refund execution: precedence override > stored refund amount > residual, clamped to
  provider residual; unpaid/unlinked orders refused; provider unconfigured → `requires_refund`
  flag; recover sweep never reverts uncertainty to `paid`.
- Returns: OTP handback (owner shows, rider verifies); single stamp guard; attempts 3 →
  5-min lockout; expiry forces re-show; SLA force-close at RETURN_FORCE_CLOSE_MINUTES (20),
  double-run idempotent; "Not your return" for wrong rider.
- Cron auth: unauthenticated cron calls rejected; every run heartbeat-recorded (ok/error);
  DB failure → 500, never a silent zero.

### B3 · Rider surface

- Login/logout; revocation on deactivate/password change; session expiry mid-shift.
- Broadcast → accept (null `distance_km` repaired via route lookup); start; deliver; settlement.
- Two riders race one order → one winner, no double earnings.
- 2-active-order cap under concurrent accepts (DB trigger, not just JS check).
- Location updates: invalid coords rejected; retention purge job exists.
- Delivery proof gate: deliver needs pickup-verified + valid GPS within arrival tolerance + OFD;
  missing/implausible → named refusal, fail-closed; repeat tap after success = silent success.
- Payout slabs: app_settings slabs (≤2 km / ≤3.5 km / per-km), read-failure defaults; stored
  earning wins; unresolvable → refuse + "re-dispatch"; batch stop 2 carries no separate pickup pay.
- GPS flush: deliver tap uploads a fresh fix before settlement; still-bad fix keeps the refusal.
- Return queue: pending returns visible to the assigned rider; owner-shown code verifies the
  handback once; locked/expired codes surface clear errors.
- Offline → reconnect; stale broadcasts ignored; failed updates visible, never silent success.
- Earnings: cancelled → none; revived + delivered → exactly one payout.

### B4 · Platform & data

- **Clone drill:** brand-new blank Supabase project; apply `supabase/migrations/` + run
  `docs/clone-config.sql` ONLY; no manual DB edits → app boots, menu loads, order places.
- Branding per clone: restaurant name/logo/coordinates render from `NEXT_PUBLIC_RESTO_*` +
  `docs/clone-config.sql` values only — no hardcoded brand string anywhere (TEMPLATE-DRIFT
  tests must stay green).
- DB on fresh clone: FKs/constraints active (`orders_batch_id_fkey`, rider cap trigger, customer
  upsert trigger, money/CHECK constraints); `search_path` pins present; no `text = integer` casts.
- RLS: anon reads menu; direct anon writes blocked; service-role flows work.
- Security: CSP prod vs dev; rider API CORS pinned; `E2E_MODE` cannot bypass in production
  builds; no secrets in client bundle; role claims verified.
- Webhook: forged signature → 4xx; event ledger claims (claimed/reclaim/in_flight/duplicate);
  replay idempotent; DB failure → 5xx so Razorpay retries; ledger-unavailable behavior safe.
- License: valid/expired/unset; central service down → defined behavior.
- Input bounds: phone, address, qty, coordinates, offer config — all validated server-side.

### B5 · Cross-cutting

- Concurrency: double accept, double combine, double pay, double cancel.
- Time: midnight boundaries, closing time, offer expiry exact tick, auto-cancel boundary.
- Network: slow/lossy, retries, backgrounded, cached old deploy.
- Volume: 100+ menu items; 50+ orders in admin.
- **Regression rule:** every T-xxx bug gets one regression check so it can never come back.

---

## Part C — Bug handling & deliverable

For each FAIL, append to `KNOWN-BUGS.md`:

```
## T-0xx — <one-line title>
- Symptom: what a user/role sees
- Repro: exact steps/command
- Root cause: the mechanism (with file/migration)
- Fix: what changed (if authorized; otherwise proposed)
- Proof: command + result that proves it
```

Deliverable per session:
1. PASS/FAIL matrix (one row per path above, evidence column).
2. New T-xxx entries filed.
3. BLOCKED list with reasons (e.g., live Razorpay money cycle, Android device tests).
4. Final verification: `npm run build` && `npm run test` && `npm run lint` (all must pass).
