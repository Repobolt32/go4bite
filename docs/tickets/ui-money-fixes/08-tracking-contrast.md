# 08: Tracking sheet — raise low-contrast text to WCAG floor

**GitHub:** #19
**Blocked by:** None (can start immediately)
**Status:** ready-for-agent

**What to build:** The customer rider-tracking sheet has text that is effectively
unreadable on white (`text-slate-200`, `text-slate-300`, `text-gray-300`). Raise those to
at least a 4.5:1 contrast floor. Keep the current/completed/pending step hierarchy via
icons and font weight rather than via faint text — do not flatten every string to pure black.

**Skills:** web-design-guidelines, tailwind-patterns — load before editing.

## Acceptance criteria

- [ ] Low-contrast text in the tracker, order tracker, and tracking page is raised to a >= 4.5:1 contrast ratio against its actual background.
- [ ] Current/completed/pending step distinction is preserved through icon fill and weight.
- [ ] No layout, copy, or behaviour changes.
- [ ] A contrast check or test guards the floor if feasible.
