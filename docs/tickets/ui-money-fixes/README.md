# UI / money fixes — tickets

Offline mirror of GitHub issues in `Repobolt32/go4bite`, created 2026-12-06.
The tracker is the source of truth; this folder is the committed copy.
Source audit: `todo2.md`.

| Local | GitHub | Title | Blocked by | Status |
|-------|--------|-------|------------|--------|
| 01 | #12 | Penalty accounting: record Option A decision (ADR + glossary) | — | ready-for-agent |
| 02 | #14 | Penalty carry-forward engine (deduct once, carry debt) | 01 | ready-for-agent |
| 03 | #16 | Admin settlement: settle penalty-only / owed weeks | 02 | ready-for-agent |
| 04 | #17 | Rider earnings: show outstanding penalty debt | 02 | ready-for-agent |
| 05 | #13 | Checkout: default to a saved address without GPS | — | ready-for-agent |
| 06 | #15 | Checkout: "Other location" map picker | 05 | ready-for-agent |
| 07 | #18 | Admin order card: de-emphasise disabled delivery action | — | ready-for-agent |
| 08 | #19 | Tracking sheet: raise low-contrast text to WCAG floor | — | ready-for-agent |
| 09 | #20 | CI: GitHub Actions Ralph runner | — | **dropped** |

## Working these tickets

UI tickets name the frontend skills to load before editing; load them before writing code.
Money/server-action tickets (01–04) need none.

## Frontier (no blockers)

- **01** (#12) — penalty decision, gates the whole penalty chain
- **05** (#13) — checkout default address
- **07** (#18) — admin order card
- **08** (#19) — tracking contrast

## Decision carried by these tickets

Penalty accounting is **Option A**: keep the `CHECK (>= 0)` constraints, store
settlement amount as cash actually paid (`max(0, net)`), carry the shortfall as
a positive outstanding-debt field, and mark each `order_returns` penalty as
applied exactly once. The per-rider-ledger alternative (Option B) is rejected.
