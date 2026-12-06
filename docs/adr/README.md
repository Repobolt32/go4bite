# Architecture Decision Records

An ADR records a **decision** — a chosen direction with its reasoning — not a
feature spec or a plan. It is written after the options are understood and
before implementation code that depends on it lands.

## Convention

- File name: `NNNN-short-slug.md` where `NNNN` is a zero-padded sequence
  number starting at `0001`. Numbers are never reused or renumbered.
- Standard template (every ADR has these sections, in this order):
  1. `## Status` — `Proposed` until the PR carrying it is approved by a human;
     `Accepted` once merged. Superseding ADRs link back and flip this to
     `Superseded by ADR-NNNN`.
  2. `## Context` — the forces at play: current behavior, constraints, and the
     measured evidence that forced the decision.
  3. `## Decision` — what we decided, stated so an implementer can match it
     exactly (states, signals, constants, copy when customer-facing).
  4. `## Consequences` — what becomes easier, what we accept as a cost, and
     the explicit contract for follow-up tickets.
- An ADR is drafted by an agent or human in a PR; a human approves or amends
  it. The decision is only in force once the PR is merged.
- Accepted ADRs are history: amend by writing a new ADR that supersedes the
  old one, not by rewriting the accepted record.
- Keep ADRs restaurant-neutral per the template rules — configuration lives in
  env or `docs/clone-config.sql`, never in an ADR.

## Index

- [ADR 0001 — Customer tracker behavior during a velocity-guard freeze](0001-tracker-behavior-during-velocity-guard-freeze.md)
- [ADR 0002 — Penalty accounting: cash-paid settlements with carried debt](0002-penalty-accounting-cash-paid-carry-forward.md)

A static gate (`npm run verify:static`) asserts that the recorded ADRs exist
with the template sections, so a decided contract cannot be silently deleted.
