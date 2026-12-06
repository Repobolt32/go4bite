# 09: Returns — handback OTP auto-triggers the refund, with a 10-minute sweep

**GitHub:** #47
**Blocked by:** 03 (#41), 06 (#44)
**Status:** ready-for-agent

**What to build:** When a rider verifies the handback OTP, the return is marked returned and the refund starts automatically, with no owner click. Failures are swept about every ten minutes.

## Acceptance criteria

- [ ] A verified handback marks the return returned and triggers refund execution.
- [ ] The owner only views the return and refund; no owner confirmation is required.
- [ ] A failed execution remains visible and retryable, and a ~10-minute sweep retries it.
- [ ] The sweep works under the chosen low-cost hosting plan.
- [ ] Tests cover the handback trigger, the failure/retry path, and the sweep.
