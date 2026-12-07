# 07: Refunds — refund food GST, keep the ride fee when a rider is assigned, and hide GST when tax is off

**Tracker reference:** #45 (reference only; do not create or edit the GitHub issue from this work)
**Blocked by:** no local ticket. Preconditions: PR #49 (gateway fee at stages 1–3) and PR #50 (stage-3 refund closes on the net entitlement) are merged.
**Blocks:** 09 (refund at cancel), 10 (tracking cancel sheet)

## What to build

Make the pre-cancel preview and the stored cancellation refund follow the final
four-stage policy:

- Stage 0 (inside the free-cancel window): full refund.
- Stage 1 (after the window, no rider): total minus the restaurant cancellation fee, with the provider's gateway fee deducted once at execution.
- Stage 2 (rider assigned, not picked up): also keep the delivery/ride fee.
- Stage 3 (picked up / out for delivery): same as stage 2.
- Food GST is always refunded. It is never retained as owner income and is never subtracted from the refund.
- GST appears only when the owner has tax enabled. With tax off, the bill is a plain receipt with no CGST/SGST lines and no GSTIN, and the cancel preview has no GST line.
- The cancel preview itemises the bill and the retained lines so the customer sees the exact refund before confirming.

The gateway fee is the payment provider's real charge, including GST. It is
deducted in exactly one place — refund execution (already built in PR #49).
The stored cancellation refund stays gross; the preview may show the fee for
information, but it must not deduct it a second time.

## Acceptance criteria

- [ ] Stage 0 refunds the full total; stage 1 refunds total minus the restaurant fee; stages 2 and 3 additionally retain the delivery/ride fee when a rider is assigned.
- [ ] Food GST is included in the refund at every paid stage; no GST is retained and no GST amount is ever subtracted from a refund.
- [ ] The gateway fee is deducted exactly once — at execution. The stored refund does not already contain it, and the preview never subtracts it a second time.
- [ ] With tax off, the bill/receipt and the cancel preview show no CGST/SGST line and no GSTIN line.
- [ ] The preview itemises Sub Total, GST (only when tax is on), Delivery fee, Order total, retained lines, and Refund to you.
- [ ] COD orders have no gateway fee and are unaffected by the online-payment fee rule.
- [ ] A cancel 29.9 seconds after the release anchor is still inside the free window and refunds the full total; at 30.0 seconds it is outside and the stage retentions apply.

## Files likely to change

- `src/lib/cancellation.ts` — stage 2 and stage 3 both keep the delivery fee; stage 3 stops subtracting `foodGst`; extend the preview shape with the itemised lines if needed.
- `src/lib/refundAmount.ts` — stage-aware provider-fee handling stays correct for stages 1–3 (no double deduction).
- `src/app/actions/orderActions.ts` — customer cancel stores the corrected gross amount.
- `src/app/actions/adminActions.ts` — owner/admin cancel uses the same corrected amount.
- `src/app/actions/trackActions.ts` — the pre-cancel preview returns the itemised breakdown and the display-only provider fee.
- `src/lib/printing/client.ts` and `src/types/print.ts` — suppress GST/GSTIN when tax is off.
- `src/components/OrderTracker.tsx` — the retained-line copy matches the new math (the full sheet layout is ticket 10).
- `src/components/BillDetails.tsx` — only if it renders GST lines that must be suppressed when tax is off.

## Tests to write

- **Unit — policy:** stage 0/1/2/3 refund amounts; GST refunded with tax on; no GST retained; stage 2 and 3 keep the delivery fee; COD has no gateway fee; boundary at 29.9 s and 30.0 s.
- **Unit — preview:** the itemised preview matches the stored refund; the provider fee is shown for information only and is not deducted twice.
- **Unit — actions:** customer cancel and owner cancel store the corrected amount.
- **Unit — print/bill:** no GST or GSTIN when tax is off; GST lines present when tax is on.
- **Unit — component:** the cancel confirmation copy reflects the refunded GST and the retained lines.

## Notes

- Design references `docs/design/references/cancel-confirmation.png` ("GST retained") and `tracking-out-for-delivery.png` ("retains … food GST") are stale. This ticket overrides them: food GST is refunded.
- Do not add a second gateway-fee deduction. Execution owns it; the preview only displays it.
- The full cancel-sheet layout is ticket 10. Keep the data shape here stable so ticket 10 can render it.
