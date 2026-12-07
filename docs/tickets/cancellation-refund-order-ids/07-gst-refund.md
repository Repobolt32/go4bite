# 07: Refunds — include food GST and hide GST/GSTIN when tax is off

**GitHub:** #45
**Blocked by:** 03 (#41)
**Status:** ready-for-agent

**What to build:** Cancellation refunds include food GST, and bills and previews show no GST or GSTIN when the owner has tax off. The cancel preview itemises the bill and retained lines.

**Skills:** frontend-design, tailwind-patterns — load before editing the preview UI.

## Acceptance criteria

- [ ] Food GST is included in the refund; no GST is retained at any stage.
- [ ] With tax off, the bill has no CGST/SGST lines and no GSTIN line, and the cancel preview has no GST line.
- [ ] The preview itemises Sub Total, GST, Delivery fee, Order total, retained lines, and Refund to you.
- [ ] Stage 3 still retains the delivery/ride cost; COD is unaffected.
- [ ] Tests cover GST refunded with tax on and off, GSTIN suppression, and the retained-line breakdown.

## Build note

The design references [`cancel-confirmation.png`](../../design/references/cancel-confirmation.png) (shows a "GST retained" line) and [`tracking-out-for-delivery.png`](../../design/references/tracking-out-for-delivery.png) (says cancelling retains food GST) are stale: this ticket overrides them. Do not reproduce those lines.
