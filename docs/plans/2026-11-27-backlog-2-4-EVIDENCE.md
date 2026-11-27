# Backlog Items 2–4 — Verification Evidence Log

| VC | Command | First failing output (one line) | Passing output (one line) | Mutation tried | Mutation failed? | Date |
|----|---------|----------------------------------|---------------------------|----------------|------------------|------|
| VC-4.1 (DB) | `npm run test:integration -- src/tests/integration/delivery/delivery-handover.test.ts` | `AssertionError: expected 'af5d1319-c478-4c1a-a2d2-0aa9cdcc0bcc' to be 'ded72193-473e-4452-8f1f-24ea4a50564c'` | `Test Files 1 passed (1) / Tests 4 passed (4)` | `IF false AND v_order.delivery_code_required AND v_order.delivery_code_verified_at IS NULL` in `deliver_order` | Yes (`AssertionError: expected null not to be null` at line 362) | 2026-11-27 |
| VC-4.1 (unit) | `npx vitest run src/tests/unit/actions/orderActions.deliveryCode.test.ts` | `TypeError: .toMatch() expects to receive a string, but got undefined` | `Test Files 1 passed (1) / Tests 3 passed (3)` | Covered by VC-4.1 (DB) `deliver_order` gate mutation | Yes (see DB row) | 2026-11-27 |

