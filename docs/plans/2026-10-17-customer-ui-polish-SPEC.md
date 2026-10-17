# Customer UI Polish — Spec

**Status:** Draft — to be explored, researched, and planned in a follow-up session
**Date:** 2026-10-17
**Surfaces:** Customer-facing pages only (home, recent-orders list, single-order tracking). Admin, owner, and rider UIs are out of scope.

---

## Why (Problem)

The customer surface has a handful of visual/layout defects that make it look unpolished:

1. **Recent-orders list** — the brand logo overlaps the page heading ("Recent Orders").
2. **Single-order tracking** — the shared header shows a generic "Track Order" action, which is redundant on a screen the user is already tracking on. Meanwhile the live order status is buried, and the slide-up bottom sheet ("sidable section") renders with oversized, awkward type.
3. **Home** — typography reads too big and unbalanced; a white strip appears above the hero section, and the logo is hard to see because it sits in that gap instead of on the dark hero.
4. **Type scale** — there is an existing customer "10% smaller type" scale whose usefulness is in question; the oversized look may come from base values rather than the ramp itself.

## What We Want (Desired Outcomes)

### 1. Recent-orders list
- Logo never overlaps the page heading on any viewport.
- The heading sits below the header with comfortable, consistent clearance (a shared layout pattern beats per-page padding).

### 2. Single-order tracking
- Drop the generic "Track Order" affordance from this screen — the user is already tracking.
- In its place, surface the **live order status** (e.g. "out for delivery") — small and unobtrusive, not oversized.
- Shrink the bottom sheet ("sidable section") typography — it currently reads too large.

### 3. Home
- Reduce customer typography that reads too big — target a **moderate** reduction (~two steps down on the offending scales: hero headline, subtext, CTAs).
- Remove the white strip above the hero: the header/logo must sit **on the dark hero itself**, not in a gap that reveals the page background.
- Render the logo in **white** (light-on-dark) over the hero so it never disappears.

### 4. Customer type strategy (to research)
- Decide whether the existing customer "10% smaller type" scale should be kept, adjusted, or removed.
- Identify the real cause of "too big": base type scale, the ramp, or specific oversized values (hero, bottom sheet).
- End state: **one consistent customer type strategy**, not a pile of one-off overrides.

## Constraints

- **E2E/unit contract (frozen):** the element with `data-testid="order-status-heading"` must contain **only** the status text (e.g. `confirmed`, `out for delivery`, `cancelled`) — multiple specs assert exact text.
- **No behavior change:** no data-flow, server-action, or polling changes.
- **Palette frozen:** brand primary/accents unchanged; no color reskin.
- **Template rules:** no restaurant-specific values in code/migrations/tests — brand name, tagline, and assets stay env-driven (`NEXT_PUBLIC_RESTO_*`).
- **Mobile-first:** must hold from ~320px through large desktop.
- Keep DOM/text changes minimal where test locators depend on them.

## Non-Goals

- No admin / owner / rider UI changes.
- No new features, no checkout/cart logic changes.
- Not a redesign — a polish pass.

## Open Questions (for the research session)

- Keep, adjust, or remove the customer type ramp? (see §4)
- Header/content clearance: introduce a shared layout pattern rather than per-page top padding?
- Where should the compact status display live — shared header (reusable) or page-local?
- Do any banners / install prompts contribute to the top gap that must be collapsed?
- What is the right target scale for hero + bottom sheet so they feel balanced, not just "smaller"?

## Acceptance Signals (qualitative)

- No overlapping text on any customer page across 320–1440px.
- Tracking screen has no redundant "Track Order"; status is clearly visible but appropriately sized.
- Bottom sheet typography is legible and proportionate.
- Home hero: no white strip, logo legible on dark hero, typography balanced.
- No regressions in existing unit / E2E suites.

## References

- 3 screenshots provided 2026-10-17: (a) recent-orders logo/heading overlap, (b) tracking bottom-sheet oversized type, (c) home white strip + oversized fonts.
- Candidate surfaces to investigate: home, recent-orders list, single-order tracking.
