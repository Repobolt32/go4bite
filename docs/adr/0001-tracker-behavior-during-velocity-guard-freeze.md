# ADR-0001: Customer tracker behavior during a velocity-guard freeze

- **Status:** Proposed (flips to Accepted when the maintainer approves this PR)
- **Date:** 2026-12-05
- **Decides:** issue #10; blocks the implementation ticket #11
- **ADR convention note (first ADR in this repo):** ADRs live in `docs/adr/`,
  numbered zero-padded (`0001-`, `0002-`, …) with a kebab-case short title in the
  filename. Every ADR carries the sections used here — **Status**, **Date**,
  **Context**, **Decision**, **Consequences** — and records decisions, not
  features. Superseding an ADR is a new ADR, not an edit of the old one.

## Context

Every rider location write — the rider dashboard server action, the native/HTTP
endpoint, and the trip-start stamp — funnels through `recordRiderLocation`
(`src/lib/riderLocationWrite.ts`). That writer enforces the VC-5.3 anti-fraud
guard: a fix is **rejected outright** when it implies more than
`MAX_RIDER_SPEED_KMH = 120` km/h from the last trusted fix (with a
`ZERO_ELAPSED_TOLERANCE_KM = 0.05` jitter allowance when clocks show no elapsed
time). A rejected fix writes nothing: `riders.current_location` and
`riders.location_updated_at` stay at the last trusted fix.

After a GPS jump of distance D (simulator reset, or a real-world equivalent),
the rider's true position is ~D from the stored fix. The next ping from that
true position is itself rejected until `elapsed ≥ D / 120 km/h`, because the
guard measures against the *stored* fix, which rejection never moved. The
stored position therefore freezes for roughly `D / 120 km/h` — measured at
**123 s** and **145.7 s** on a live order (issue #10) — and then snaps to the
fresh fix once one is accepted.

During that window the customer tracker has no explanation for the pinned,
stale marker. The customer-facing poll (`getOrderTrackingData`,
`src/app/actions/trackActions.ts`) already returns everything needed to notice
the freeze on the client, every 10 s, with **no server-side knowledge of
rejections** exposed to customers:

- `order.order_status` (is the trip live?),
- `riderLocation.locationTs` — the write time of the stored fix
  (`riders.location_updated_at`),
- `serverNow` — the DB clock via `db_now()`, the same clock that stamps fixes,
  so writer and reader can never disagree.

The tracker already derives fix age from that pair and renders an amber
staleness badge ("Location updated X min ago") once the age exceeds 60 s
(`src/components/OrderTracker.tsx`). The rider app pings every 10 s
(`src/hooks/useBackgroundLocation.ts`, `intervalMillis: 10000`), so 60 s of fix
age means at least six ping windows have been refused or missed.

## Decision

### D1 — The 120 km/h guard is retained, unchanged

Hard rejection stays. It is the server-side trust boundary for delivery proof
(VC-5.3, `docs/security-attack-plan.md` #5.3): without it, spoofed coordinates
fabricate phantom ETAs and fake proximity for dispatch, and delivery evidence
cannot be trusted. The constants (`MAX_RIDER_SPEED_KMH = 120`,
`ZERO_ELAPSED_TOLERANCE_KM = 0.05`) and the reject-and-write-nothing semantics
in `src/lib/riderLocationWrite.ts` are retained as-is. This ADR adds no server
API, endpoint, or round trip.

### D2 — Corridor clamping is rejected

Clamping — accepting a too-fast fix but writing a point partway along the
reported vector so implied speed stays ≤ 120 km/h — is **rejected**. Anti-fraud
reasoning:

1. It defeats the cap it purports to satisfy. Each clamped write is "legal",
   so repeated pings walk the trusted marker at a full 120 km/h along an
   attacker-chosen bearing — the exact spoofing capability VC-5.3 exists to
   remove.
2. It fabricates delivery proof. `riders.current_location` would contain
   positions no rider ever reported visiting; any arrival/proximity evidence
   derived from it becomes attacker-directed fiction.
3. It silently poisons downstream math (remaining-ETA recomputation, dispatch
   proximity) with synthetic points.

Hard rejection preserves the invariant — the trusted position is only ever a
rider-reported, plausibility-checked fix — and the freeze it costs is bounded
(`D / 120 km/h`; 123–145.7 s observed) and self-resolving.

### D3 — The customer sees a distinct "recalibrating" state, not just the staleness badge

The staleness badge alone is insufficient (the live-order confusion that
raised this ticket). While the freeze signal is active, the tracker renders a
dedicated **recalibrating state** — copy direction: a neutral chip reading
**"Recalibrating rider position"** with the reassurance that **live updates
resume automatically** — over/alongside the frozen marker. The age badge
remains as an age indicator; it is not the freeze UX. Normal live rendering
resumes on the first accepted fix. Exact component/copy implementation is
ticket #11, which must match this section.

### D4 — The client-side trigger signal is fix-age staleness on the existing poll payload

Signal, computed entirely from data the unified 10 s poll already returns:

- **Enter** the recalibrating state when: `order_status === 'out_for_delivery'`
  (non-Rapido), the poll itself is succeeding, and fix age —
  `serverNow-corrected client clock − riderLocation.locationTs` — exceeds
  **60 s**. 60 s = six missed rider ping intervals at the 10 s cadence and the
  same threshold the existing staleness badge uses, so both signals agree.
- **Exit** when a poll delivers a newer `locationTs` (an accepted fix landed)
  or the order leaves `out_for_delivery`.

Known limitation, accepted deliberately: with no rejection flag exposed to
customers and no new round trips permitted, this signal cannot distinguish a
guard freeze from a rider app that stopped pinging. The state's copy is
therefore neutral and truthful for both causes — position is being
recalibrated, updates resume automatically. If a future ADR decides the
server should expose the distinction, that is a new decision, not an
amendment here.

## Consequences

- **Customer:** the worst UX of the freeze — an unexplained pinned marker for
  ~2 min — is replaced by a truthful, calm state that promises (and delivers)
  automatic resumption.
- **Fraud posture:** unchanged and unweakened; nothing new is trusted from the
  client, and the server keeps rejecting-outright semantics.
- **Cost:** zero new server round trips, endpoints, or schema.
- **False positives:** the state also shows during genuine rider-app outages;
  accepted because the copy is neutral and true in that case too.
- **False negatives:** freezes shorter than 60 s render only the age badge (or
  nothing) — acceptable, sub-minute freezes are barely perceptible.
- **Post-freeze behavior:** the marker snaps to the fresh fix on recovery —
  one visible jump, then live tracking; expected, not a bug.
- **Implementation contract for #11:** the freeze state, its 60 s
  serverNow-based trigger, and the recovery transition land at the
  `OrderTracker` seam with fake-timer component tests over mocked poll data;
  the VC-5.3 velocity-guard tests must pass unchanged.
