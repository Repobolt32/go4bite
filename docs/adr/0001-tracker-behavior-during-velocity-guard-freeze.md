# ADR 0001: Customer tracker behavior during a velocity-guard freeze

## Status

Proposed — in force once a human approves and merges the PR carrying this
record (issue #10).

- **Date:** 2026-12-05
- **Supersedes:** none
- **Related:** spec issue #5 (item S5); implementation ticket #11 (blocked on
  this decision); S3 stationary heartbeat #9; S4 poll-failure surfacing #6.

## Context

**The guard and why it exists.** Every rider location write funnels through
`recordRiderLocation` (`src/lib/riderLocationWrite.ts`), which rejects any fix
implying more than `MAX_RIDER_SPEED_KMH = 120` km/h from the last *trusted*
stored fix (haversine distance ÷ elapsed time), plus any move over
`ZERO_ELAPSED_TOLERANCE_KM` when the clocks show no elapsed time. A rejected
ping writes nothing: `riders.current_location` and `riders.location_updated_at`
stay anchored at the last accepted fix. This is anti-fraud protection for
delivery proof, not a UX nuisance: `markOrderAsDeliveredRider`
(`src/app/actions/riderActions.server.ts`) credits rider earnings only when the
rider's stored position is ≤ 60 s old and within the arrival tolerance of the
delivery pin (VC-5.2), and the velocity guard is what stops a spoofed GPS
teleport from moving that stored position at all (security attack plan items
5.2 / 5.3 — payout-farm chain). The guard stays.

**The freeze it causes.** After a GPS jump (simulator reset, or a real-world
equivalent), every subsequent fix is measured against the *unchanged* stored
fix, so all of them are rejected until enough elapsed time passes that
`distance ÷ elapsed ≤ 120 km/h`. The stored position therefore freezes for
roughly `jump distance ÷ 120 km/h` — measured 123 s and 145.7 s on a live
order (issue #10). The freeze is bounded and self-healing: implied speed decays
with elapsed time, so the genuine rider's next fix is accepted as soon as it
is plausible again.

**What the customer sees today.** The tracking page polls
`getOrderTrackingData` every 10 s; the payload already includes the rider's
stored location (`riderLocation.location`), the write timestamp of that fix
(`riderLocation.locationTs`), and the DB-clock `serverNow`. `OrderTracker`
derives a skew-corrected clock from `serverNow` and renders a small amber
"Location updated N min ago" pill only once the fix age exceeds 60 s. During a
guard freeze the customer instead stares at a pinned, stale marker with a
last-stamped ETA and no explanation — it reads as "the app is broken", not
"the position is being re-verified".

**What poll data can and cannot tell.** From the existing poll payload alone,
the client cannot distinguish *why* a fix is aging: a guard freeze, a rider
whose app went offline, and (until S3 lands) a parked rider with no movement to
report all look identical — same coordinates, aging timestamp, poll itself
succeeding. Any client-side signal must therefore be honest about that
ambiguity, and any copy must be cause-neutral. The one signal that *is*
available without new server round trips or API changes is **fix age**:
`getServerTime() − Date.parse(locationTs)`, both already in every poll.

## Decision

Four sub-decisions. D1 and D4 are server-side and settle the fraud boundary;
D2 and D3 are client-side and settle what the customer sees.

### D1 — Retain the 120 km/h guard and its rejection semantics, unchanged

`MAX_RIDER_SPEED_KMH = 120` and reject-without-write stay exactly as they are
in `recordRiderLocation`. Rationale: the stored position is the anchor the
delivery-proof chain trusts; rejection is the only semantic that guarantees a
spoofed jump *cannot move it*. The freeze it produces is bounded
(`distance ÷ 120 km/h`) and self-heals without operator intervention, so its
cost is a temporary stale customer view — which D2/D3 address on the client,
where fixing it costs nothing to fraud defense.

### D2 — The customer tracker gains a distinct "recalibrating" state

The existing staleness pill is not enough: it is small, factual, and appears
only after 60 s, while measured freezes run 2+ minutes with the marker pinned.
Decided: while the order is `out_for_delivery` (non-Rapido, in-app rider),
when D3's trigger fires the tracker renders a clearly visible
**recalibrating state** over the map layer — same layer as the staleness
pill, additive, visually dominant over it — with this customer-facing copy:

> **Recalibrating position**
> We're re-establishing the rider's live location — the map will catch up shortly.

The copy is deliberately cause-neutral (it must stay true for offline-rider
and parked-rider cases too) and never mentions speed limits or fraud. The map
keeps rendering the last trusted pin — that is honest, since the stored fix
*is* the last trusted position — and the ETA box keeps showing the last
stamped ETA, which this state now explains. The amber staleness pill remains
as-is below the 90 s threshold and underneath the recalibrating state above
it. Recovery is automatic: the next poll whose `locationTs` advances (or
whose coordinates move) clears the state and live rendering resumes.

### D3 — Trigger signal: fix age over threshold, client-side only

Freeze detection uses **only data already in the 10 s unified poll** — no new
server round trips, no endpoint, no payload change, no rate-limit budget
change:

```
fixAgeMs = getServerTime() − Date.parse(riderLocation.locationTs)
recalibrating := order_status === 'out_for_delivery'
                 && !rapidoBookedAt
                 && rider fix exists and fixTs is finite
                 && fixAgeMs > RECALIBRATING_FIX_AGE_MS
```

with the decided constant:

- **`RECALIBRATING_FIX_AGE_MS = 90_000`** (90 s), a named constant in the
  tracker component.

Why 90 s: the moving rider uploads on a ~10 s cadence (25 m gate), so a
normal fix age tops out around ~20 s; S3 (#9) adds a ~60 s stationary
heartbeat, so a parked rider's normal age tops out near ~70 s. 90 s sits
above both normal ceilings and fires early enough to explain most of the
measured freezes (123 s / 145.7 s). Until S3 lands, a parked rider will trip
this state — an accepted interim cost, resolved by S3's heartbeat (see
Consequences).

Scopes where the state never renders: Rapido deliveries (`rapidoBookedAt` — no
in-app rider), terminal statuses, and before the first fix lands (the existing
"Waiting for rider location..." chip owns that case). Relation to S4 (#6):
S4's reconnecting state covers *poll transport failure*; this state covers
*poll succeeds but the fix is aging*. They are orthogonal signals and both
keep their own copy.

### D4 — Corridor clamping is REJECTED

Clamping — accepting a >120 km/h fix but writing a synthesized position moved
only part-way along the plausible corridor — is **rejected**. The server must
never write a position the rider did not report as-is. Anti-fraud reasoning:

1. **Clamping fabricates delivery proof.** VC-5.2 reads
   `riders.current_location` + `location_updated_at` to gate earnings. A
   clamped write stamps a *fresh* timestamp on a *server-fabricated*
   position. A spoofer rides the corridor at the cap speed on every ping and
   converges the stored pin onto the delivery address, then passes the
   ≤ 60 s / arrival-tolerance proof and credits the payout — exactly the
   5.2 attack chain the guard exists to break. Outright rejection cannot
   move the stored pin at all.
2. **Clamping is strictly weaker, not kinder.** Rejection anchors the stored
   fix at the last plausibility-verified point and accepts the rider's real
   position as soon as elapsed time makes it plausible — the plausibility
   chain over the whole dot history stays intact for dispatch and audit.
   Clamping replaces that anchor with an attacker-steerable trajectory that
   reaches any coordinate at corridor speed.
3. **The problem clamping would solve is already solved client-side.** The
   freeze is bounded (`distance ÷ 120 km/h`) and becomes honest UX via
   D2/D3 at zero fraud cost. Trading write-path integrity for cosmetics is a
   bad exchange.

## Consequences

**Positive.** The customer gets an explanation during guard freezes; the
change is confined to the tracker component and one constant — no migration,
no server action, no new round trips; the velocity guard and the delivery
proof it protects are untouched, so the existing VC-5.3 / VC-5.2 tests remain
the unchanged proof of the server side.

**Accepted costs.**

- A rider whose app is genuinely offline (not a guard freeze) also trips the
  state after 90 s. The copy is cause-neutral, so the state stays truthful in
  that case; S4 (#6) separately handles the poll-failure case.
- Until S3 (#9) lands, a parked rider trips the state after 90 s, since the
  current writer only uploads on ≥ 25 m movement. This over-firing is
  accepted for the interim; S3's ~60 s heartbeat brings normal parked staleness
  back under the threshold. Landing S3 before or with #11 is preferred.
- Freezes shorter than 90 s are explained only by the staleness pill.

**Implementation contract for #11.** Implement exactly this ADR: the
`recalibrating` state with the copy above, triggered by
`RECALIBRATING_FIX_AGE_MS = 90_000` of fix age computed from the existing poll
payload, clearing automatically on the next advancing fix. Component tests at
the tracker seam cover freeze detection and recovery with fake timers and
mocked poll data; the existing velocity-guard tests (`vc-5.3-gps-velocity`)
must pass unchanged, proving D1/D4 left the server side alone. Any departure
from this contract is a new decision — amend via a superseding ADR, not in
the implementation PR.
