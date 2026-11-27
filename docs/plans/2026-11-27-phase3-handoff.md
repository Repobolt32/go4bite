# Handoff: Backlog Items 2–4 — Ready for Phase 3 Execution

**Session Date:** 2026-11-27  
**Status:** Phase 1 and Phase 2 are **100% COMPLETE, VERIFIED, and COMMITTED**. Phase 3 is **ready to begin at Task 3.1**.

---

## 1. Current State & Verification Proof

### Phase 1 — Item 4: Customer-Held Delivery Handover Proof (COMPLETE)
- **Commits:** `aa733f8` through `6bc188d`
- **Data Model:** `supabase/migrations/20261127000001_delivery_handover_proof.sql`
- **Verification:**
  - DB Integration: `src/tests/integration/delivery/delivery-handover.test.ts` (5 tests passing)
  - Unit: `src/tests/unit/actions/orderActions.deliveryCode.test.ts`, `riderActions.deliveryCode.test.ts`, `security/delivery-code-leak.test.ts`, `trackActions.deliveryCode.test.ts`, `src/components/OrderTracker.test.tsx`
  - E2E: `src/tests/e2e/delivery-code.spec.ts` (passing serial `--workers=1`)
  - Documentation: `docs/DELIVERY-CODE.md`

### Phase 2 — Item 3: Admin and Rider Sign-In Hardening (COMPLETE)
- **Commits:**
  - `b031830`: `feat(auth): add auth hardening migration and integration tests` (T2.1)
  - `09e0683`: `feat(auth): add throttle, password policy, and breach check libs` (T2.2)
  - `fc5218c`: `feat(auth): wire durable throttling and password policy into auth actions` (T2.3)
  - `46ae16f`: `feat(auth): implement owner TOTP 2FA, challenge token, and recovery codes` (T2.4)
  - `a78f345`: `feat(admin-ui): add TOTP two-step login and settings management UI` (T2.5)
  - `ec9340c`: `feat(ui): add password-manager autocomplete attributes and accessible labels` (T2.6)
  - `1eaeef5`: `test(e2e): add VC-3.3 admin TOTP and recovery flow Playwright spec` (T2.7)
  - `f597701`: `docs: add admin 2FA guide, env vars, and deployment checklist updates` (T2.8)
  - `4b2702f`: `fix(types): add Phase 2 tables and RPCs to database types`
  - `0a128f7`: `chore: add otpauth dependency for TOTP 2FA`
- **Verification Results:**
  - `npm run test:integration -- src/tests/integration/auth/auth-hardening.test.ts`: **7/7 passed** (concurrent throttle serialization, lockout expiry, clear, anti-replay step tracking, single-use recovery code consumption, anon RLS denial).
  - `npx vitest run src/tests/unit/lib/authThrottle.test.ts src/tests/unit/lib/passwordPolicy.test.ts src/tests/unit/lib/breachedPassword.test.ts src/tests/unit/actions/authHardening.test.ts src/tests/unit/lib/totp.test.ts src/tests/unit/actions/totpActions.test.ts src/tests/unit/components/loginAutocomplete.test.tsx`: **103/103 passed**.
  - `npx playwright test --project=e2e-src --no-deps src/tests/e2e/admin-totp.spec.ts --workers=1`: **2 consecutive runs passed** (1.6m and 1.5m).
  - `npm run verify:static`: **All static gates passed**.
  - `npm run lint`: **0 errors**.
  - `npm run build`: **Next.js 16.4.6 compilation & static page generation passed with 0 errors**.
- **Evidence Log:** `docs/plans/2026-11-27-backlog-2-4-EVIDENCE.md` fully updated with passing outputs and mutation proofs for VC-3.1, VC-3.2, VC-3.3, and VC-3.4.

---

## 2. Phase 3 Scope & Implementation Plan (To be executed next)

**Objective:** Item 2 — WhatsApp confirmation and signed cross-device tracking link (shipping dark with `WHATSAPP_ENABLED=false`).

### Task Breakdown:
1. **T3.1 — Outbox migration and integration proof**:
   - Create `supabase/migrations/20261127000003_whatsapp_outbox.sql`:
     - Columns on `orders`: `whatsapp_opt_in BOOLEAN NOT NULL DEFAULT false`, `whatsapp_opt_in_at TIMESTAMPTZ`.
     - Table `whatsapp_outbox`: `(id, order_id, event_type, status, attempts, next_attempt_at, last_error, provider_message_id, created_at, updated_at, sent_at)` with `UNIQUE (order_id, event_type)` and partial index on `(next_attempt_at)` where `status = 'pending'`. RLS enabled, service-role only.
     - RPC `enqueue_whatsapp_confirmation`: exception-safe, checks opt-in, age < 24h, status in (`confirmed`,`preparing`,`out_for_delivery`), payment (`cod` or `paid`).
     - Trigger: `AFTER INSERT OR UPDATE OF order_status, payment_status ON public.orders FOR EACH ROW EXECUTE FUNCTION trigger_enqueue_whatsapp_confirmation()`.
     - RPC `claim_whatsapp_outbox(p_limit)`: atomic `FOR UPDATE SKIP LOCKED`, sets `sending`, increments `attempts`.
     - RPC `finish_whatsapp_outbox`: updates `sending` rows, stamps `sent_at` on `sent`.
     - Replace `create_order_with_items` (copy from `20261127000001_delivery_handover_proof.sql` and add `whatsapp_opt_in` and `whatsapp_opt_in_at`).
   - Update `src/types/database.types.ts` with the new tables/columns/RPCs.
   - Create `src/tests/integration/whatsapp/outbox.test.ts`.

2. **T3.2 — Consent at checkout**:
   - Modify `src/app/actions/orderActions.ts` (`createOrder` accepts `whatsapp_opt_in: boolean`, strictly `=== true`).
   - Modify `src/components/CheckoutForm.tsx` (unchecked-by-default checkbox referencing phone number).
   - Test `src/tests/unit/actions/orderActions.consent.test.ts`.

3. **T3.3 — WhatsApp library, worker, cron, and kick**:
   - Extract `formatINR` into `src/lib/money.ts`.
   - Create `src/lib/whatsapp.ts` (phone normalization, Graph API v23.0 client, 5 positional body parameters).
   - Create `src/lib/whatsappOutbox.ts` (`runWhatsAppOutbox(limit)` worker tick, backoff schedule, retry classification).
   - Create `src/app/api/cron/whatsapp-outbox/route.ts` with `checkCronAuth` & heartbeat `recordCronHeartbeat('whatsapp-outbox', ...)`.
   - Add `after()` non-blocking kick in `createOrder` (COD) and `verifyPaymentSignature` (online).
   - Add route in `vercel.json` (`0 4 * * *`) and extend `scripts/verify-scheduler.mjs`.
   - Tests: `src/tests/unit/lib/whatsapp.test.ts`, `whatsappOutbox.test.ts`, `api/whatsappOutboxRoute.test.ts`.

4. **T3.4 — Tracking token, route, and link viewer**:
   - Extend `src/lib/jwtSecrets.ts` with `ROLE_AUDIENCE.tracking = 'go4bite:tracking'` and `ROLE_SECRET_ENV.tracking = 'JWT_TRACKING_SECRET'`.
   - Create `src/lib/trackingToken.ts` (`signTrackingToken(orderId)` 30-day JWT, `verifyTrackingToken(token)`).
   - Create `src/app/t/[token]/route.ts` (307 redirect to `/track/order/[id]?t=[token]`, 410 on invalid/expired).
   - Update `src/app/actions/trackActions.ts`: `getOrderTrackingData(orderId, trackingToken?)` authorizes session OR token bound to order, returns `viewer: 'session' | 'link'`. Link viewers cannot mutate (cancel/rate/help).
   - Update `src/app/checkout/success/SuccessContent.tsx` with "Copy tracking link" button backed by session-only `getTrackingLink(orderId)`.
   - Tests: `src/tests/unit/lib/trackingToken.test.ts`, `actions/trackToken.test.ts`, `app/trackRoute.test.ts`.

5. **T3.5 — Cross-device E2E and operations doc**:
   - Create `src/tests/e2e/tracking-link.spec.ts` (places opt-in COD order, copies tracking link, loads in fresh cookie-less context, verifies tracking works and controls hidden).
   - Create `docs/WHATSAPP-SETUP.md` and update deployment checklist.

---

## 3. Resume Prompt for the Next Session

In the next session, paste the following command to immediately continue in `/goal` mode using SDD:

```text
/goal @docs/plans/2026-11-27-backlog-2-4-PLAN.md @docs/plans/2026-11-27-phase3-handoff.md continue from Phase 3 Task 3.1 using subagent-driven development (SDD). Met only when: (1) npx vitest run src/tests/unit/lib/whatsapp.test.ts src/tests/unit/lib/whatsappOutbox.test.ts src/tests/unit/api/whatsappOutboxRoute.test.ts src/tests/unit/lib/trackingToken.test.ts src/tests/unit/actions/trackToken.test.ts src/tests/unit/app/trackRoute.test.ts src/tests/unit/actions/orderActions.consent.test.ts exits 0 with 0 skipped; (2) npm run test:integration -- src/tests/integration/whatsapp/outbox.test.ts exits 0 and reports test count; (3) npx playwright test --project=e2e-src --no-deps src/tests/e2e/tracking-link.spec.ts --workers=1 exits 0; (4) npm run verify:scheduler exits 0; (5) npm run lint, npm run verify:static, and npm run build exit 0; (6) Class A mutation proofs recorded in docs/plans/2026-11-27-backlog-2-4-EVIDENCE.md.
```
