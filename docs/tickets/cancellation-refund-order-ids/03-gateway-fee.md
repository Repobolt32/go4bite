# 03: Refunds — deduct the provider gateway fee at stages 1–3, exactly once

**GitHub:** #41
**Blocked by:** None (can start immediately)
**Status:** ready-for-agent

**What to build:** Cancellation refunds from stage 1 onward deduct the payment provider's real fee (MDR plus tax, in paise) exactly once at execution, and the customer-facing preview shows the fee line. COD orders have no gateway fee.

## Acceptance criteria

- [ ] Stage 0 refunds the full total; stages 1–3 deduct the provider's real fee.
- [ ] The fee is deducted in exactly one place (refund execution); the stored entitlement stays gross and the preview only displays the fee.
- [ ] A missing or zero provider fee is treated as zero and never produces a negative refund.
- [ ] COD orders never deduct a gateway fee.
- [ ] Tests cover fee deduction at stages 1, 2, and 3, no deduction at stage 0, and no double deduction.
