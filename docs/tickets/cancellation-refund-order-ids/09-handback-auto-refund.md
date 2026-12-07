# 09: Returns — start the refund when the customer cancels, record the handback, and retry failed refunds

**Tracker reference:** #47 (reference only; do not create or edit the GitHub issue from this work)
**Blocked by:** 07 (the refund amount must be correct before it runs at every stage). Preconditions: PRs #49 and #50 are merged. The penalty integration test also needs ENV-01 applied.
**Blocks:** 11 (rider profile lock)

## What to build

Remove the stage-3 refund deferral so every cancellation starts its refund
immediately, whether the customer cancels or the owner cancels. Then change the
return leg:

- When the rider verifies the handback code, mark the return as returned and record who and when. Pay the return leg from that point (at settlement). Do not start or repeat a refund — the refund already ran when the order was cancelled.
- The owner's confirm-return action records the return and any penalty only. It must not execute a refund.
- If the rider had the food and did not return it, the return stays open, the penalty applies at settlement, and the rider is blocked from new orders (the block itself is ticket 11).
- Failed refunds stay visible and are retried by the existing daily `recover-refunds` cron. A roughly 10-minute sweep is optional and needs a scheduler that can run it; if it is not added, the daily retry is acceptable.

## Acceptance criteria

- [ ] A stage-3 customer cancellation starts the refund immediately — the money is on its way before the food comes back.
- [ ] A stage-3 owner/admin cancellation also starts the refund immediately.
- [ ] Verifying the handback code closes the return as returned and records who and when; the customer's money story is untouched by it.
- [ ] The owner confirming the return records the return and any penalty only; no money is sent to the provider from that action.
- [ ] A stage-3 order is refunded exactly once: verifying the handback or confirming the return afterwards never triggers a second provider refund.
- [ ] A returned handback makes the return leg payable at settlement.
- [ ] A rider who does not return the food leaves the return open; the penalty is applied at settlement or by the existing force-close path.
- [ ] A failed refund stays visible to the owner and the money eventually moves: the existing daily `recover-refunds` cron retries it.

## Files likely to change

- `src/app/actions/orderActions.ts` — delete the customer `deferRefund` branch; always execute the stage-aware refund on cancel.
- `src/app/actions/adminActions.ts` — delete the owner/admin `deferRefund` branch.
- `src/app/actions/ownerActions.ts` — `confirmFoodReturn` records the return and penalty only; remove the `executeRefund` call.
- `src/app/actions/returnOtpActions.ts` — `verifyReturnHandbackOtp` marks the return returned (status, who, when) instead of only stamping `handed_back_at`.
- `src/lib/refundExecution.ts` — only if the stage-aware amount needs a small change; the gateway fee already belongs here.
- `src/lib/refundRecovery.ts` and `src/app/api/cron/recover-refunds/route.ts` — confirm the retry path; add the optional sweep only if the scheduler is decided.
- `src/app/actions/settlementActions.ts`, `src/lib/riderPayout.ts`, `src/lib/payout.ts` — only if the returned return-leg earning is not already picked up at settlement.

## Tests to write

- **Unit — customer cancel:** stage 3 calls refund execution immediately; no deferral.
- **Unit — owner/admin cancel:** stage 3 calls refund execution immediately; no deferral.
- **Unit — handback:** verifying the code marks the return returned; refund execution is not called a second time.
- **Unit — owner confirm:** confirming the return does not call refund execution; a penalty is recorded when requested.
- **Unit — retry:** a failed refund stays retryable and `recover-refunds` retries it.
- **Integration:** with ENV-01 applied, a settlement after a returned handback pays the return leg; an unreturned cancelled order keeps the penalty/dest state that ticket 11 reads.

## Notes

- A ~10-minute sweep is optional. If it is added, the scheduler requirement applies: Vercel Hobby cannot run it; Vercel Pro, GitHub Actions, or `pg_cron` can. The daily retry is otherwise the accepted behaviour.
- Do not implement the rider profile lock here. Ticket 11 owns the accept-side block; this ticket only leaves the debt and return state it reads.
- The cancelled-orders page already refreshes live and closes on the net entitlement from PR #50; do not rebuild that.
- Design references and the old handback-gated refund description are stale. The refund starts at cancel, not at handback.
