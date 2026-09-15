# KNOWN BUGS — RestoLoop Template (Consolidated Registry)

Living registry of platform bugs (BUG-001 – BUG-032). Entries are documented as **invariants (rules and enforcement paths)** rather than brittle line numbers, ensuring quick reference if an issue ever resurfaces or regresses.

---

## Quick Reference Index

| ID | Title | Severity | Status | Domain |
|---|---|---|---|---|
| [BUG-001](#bug-001--proactive-combine-path-skips-detour-guard-and-savings-gate) | Proactive combine path skips detour guard and savings gate | HIGH | FIXED | Batching |
| [BUG-002](#bug-002--getappsettings-is-an-unauthenticated-unratelimited-server-action) | `getAppSettings` unauthenticated & unratelimited | LOW | FIXED | Settings / Rate Limiting |
| [BUG-003](#bug-003--rate-limiter-is-per-instance-ineffective-on-serverless) | Rate limiter memory leak & per-instance bounds | MEDIUM | CLOSED | Rate Limiting |
| [BUG-004](#bug-004--razorpay-webhook-swallows-all-db-failures-always-returns-200) | Razorpay webhook swallowed DB failures; always returned 200 | CRITICAL | FIXED | Payments / Webhook |
| [BUG-005](#bug-005--dailyweekly-revenue-reports-count-soft-deleted-orders) | Daily/weekly revenue reports counted soft-deleted orders | HIGH | FIXED | Reports |
| [BUG-006](#bug-006--auto-cancel--payment-race-strands-captured-money-in-requires_refund) | Auto-cancel × payment race strands captured money | HIGH | FIXED | Payments / Refunds |
| [BUG-007](#bug-007--paymentstatus-ts-type-omits-db-refund-states) | `PaymentStatus` TS type omitted DB refund states | MEDIUM | FIXED | Types |
| [BUG-008](#bug-008--login-rate-limit-trusts-spoofable-ip-headers) | Login rate limit trusted spoofable IP headers | HIGH | FIXED | Auth / Rate Limiting |
| [BUG-009](#bug-009--admin-middleware-no-role-claim-check--e2e_mode-kill-switch) | Admin middleware: no role-claim check & weak E2E bypass | MEDIUM | FIXED | Middleware / Security |
| [BUG-010](#bug-010--weak-production-secrets) | Production secrets entropy & rotation | HIGH | ACCEPTED | Ops / Security |
| [BUG-011](#bug-011--rider-session-lifecycle-no-revocation-is_active-gaps-localstorage) | Rider session lifecycle: revocation, active checks & cookie | MEDIUM | FIXED | Rider Auth |
| [BUG-012](#bug-012--startriding-reports-success-when-update-matched-zero-rows) | `startRiding` reported success when update matched zero rows | MEDIUM | FIXED | Rider Lifecycle |
| [BUG-013](#bug-013--rider-max-2-active-check-is-check-then-act-no-transaction) | Rider max-2-active check had race condition | MEDIUM | FIXED | Rider / DB Trigger |
| [BUG-014](#bug-014--admin-cancel-of-an-out-for-delivery-paid-order) | Admin cancel of in-flight `out_for_delivery` order | MEDIUM | FIXED | Order Lifecycle |
| [BUG-015](#bug-015--batch-dispatch-is-non-atomic-across-the-two-stops) | Batch dispatch was non-atomic across two stops | MEDIUM | FIXED | Batching |
| [BUG-016](#bug-016--join_batch--join_batch_held_pair-lack-row-locks) | `join_batch` RPCs lacked row locks (concurrent combine race) | MEDIUM | FIXED | Batching / DB Locks |
| [BUG-017](#bug-017--batch-chip-pricing-uses-haversine-real-combine-uses-google-route) | Batch chip used haversine while combine used Google route | MEDIUM | FIXED | Batching / Pricing |
| [BUG-018](#bug-018--held-pair-sql-hardcodes-restaurant-coordinates) | Held-pair SQL hardcoded restaurant coordinates | LOW | FIXED | Batching / Settings |
| [BUG-019](#bug-019--security-definer-functions-without-a-pinned-search_path) | `SECURITY DEFINER` functions without pinned `search_path` | MEDIUM | FIXED | DB Security |
| [BUG-020](#bug-020--moneycount-columns-lacked-db-enforced-fkcheck-constraints) | Missing DB-enforced FK and CHECK constraints on money/counts | MEDIUM | FIXED | DB Integrity |
| [BUG-021](#bug-021--dead-realtime-channels-ui-subscribed-to-streams-that-never-emit) | Dead realtime channels: UI subscribed to non-emitting streams | MEDIUM | FIXED | Realtime / UI |
| [BUG-022](#bug-022--rider_locations-grows-without-bound-no-retention) | `rider_locations` table grew without bound (no retention) | MEDIUM | FIXED | DB Maintenance |
| [BUG-023](#bug-023--weakened-csp-and-rider-cors-wildcard) | Weakened CSP (dev origins in prod) & rider CORS wildcard | MEDIUM | FIXED | Security / Headers |
| [BUG-024](#bug-024--ordersdashboardclient-dead-code-carried-stale-status-vocabulary) | Dead UI code carried stale `'placed'` status | LOW | FIXED | Code Cleanup |
| [BUG-025](#bug-025--alertblocking-dialogs-in-admin--rider-client-surfaces) | Native blocking `alert()` calls in admin & rider UI | LOW | FIXED | Client UX |
| [BUG-026](#bug-026--checkout-double-submit-can-create-duplicate-orderspayments) | Checkout double-submit created duplicate orders/payments | MEDIUM | FIXED | Checkout |
| [BUG-027](#bug-027--usecart-legacy-storage-shape-crashed-on-corrupt-data) | `useCart` unversioned storage shape crashed on corrupt data | MEDIUM | FIXED | Cart State |
| [BUG-028](#bug-028--offer-math-fail-open-poisoned-percentmax_amount-nan-totals) | Offer math fail-open: poisoned config, NaN totals, unrounded | HIGH | FIXED | Offers / Pricing |
| [BUG-029](#bug-029--duplicate-active-offers-of-the-same-type) | Duplicate simultaneously active offers of the same type | MEDIUM | FIXED | Offers / DB Index |
| [BUG-030](#bug-030--client-timerui-nitpicks-preptimer-banners-charts) | Client timers double-decremented on re-render | LOW | FIXED | Client UX |
| [BUG-031](#bug-031--acceptorder-proceeds-when-distance_km-is-null) | Rider `acceptOrder` proceeded when `distance_km` was null | LOW | FIXED | Rider / Pricing |
| [BUG-032](#bug-032--ordersrazorpay_order_id-not-unique--payable-amount-drift) | `orders.razorpay_order_id` not UNIQUE + payable amount drift | LOW | FIXED | Payments / DB Index |

---

## Consolidated Bug Registry

### BUG-001 — Proactive combine path skips detour guard and savings gate
- **Severity:** HIGH · **Status:** FIXED (2026-09-12)
- **Rule:** Every trip-combine path must enforce BOTH:
  1. Detour guard: `tripKm <= 1.4 * max(soloDistA, soloDistB)` (via `meetsDetourGuard`).
  2. Savings gate: `ownerSaving > 0` (owner must never pay more than two solo deliveries).
- **The Problem:** Recommendations chip (`getBatchRecommendations`), `combineAndDispatch`, and the `join_batch` RPC omitted detour and/or savings checks. `estimateOwnerSaving` clamped negative values to 0, disguising money-losing combines as "₹0 saving".
- **Fix & Enforcement:**
  - `getBatchRecommendations`: Prices trips using real Google waypoint routes (`priceTrip`). Suppresses chips if detour fails or `ownerSaving <= 0`.
  - `combineAndDispatch`: Enforces savings-first and detour checks, returning `{ success: false }` before RPC invocation.
  - `combineHeldPair`: Enforces JS detour guard alongside savings check.
  - `join_batch` SQL RPC: Ported geometry and detour ratio validations directly into SQL (`supabase/migrations/20260914000000_batch_rpc_guards.sql`).
  - **CI Tests:** `src/tests/unit/actions/ownerActions.test.ts`, `src/tests/unit/actions/ownerHeldPairActions.test.ts`.

---

### BUG-002 — `getAppSettings` is an unauthenticated, unratelimited server action
- **Severity:** LOW · **Status:** FIXED (2026-09-12)
- **Rule:** Every exported server action must either require an authenticated session OR enforce IP rate limiting. Mutating actions require `verifyAdminSession()`.
- **The Problem:** `getAppSettings` in `src/app/actions/settingsActions.ts` had no authentication or rate limiting. Although returning non-sensitive delivery settings, anonymous callers could trigger unbounded database roundtrips.
- **Fix & Enforcement:** Added `rateLimit(`app_settings_${ip}`, 30)` per trusted IP before query execution. Settings read remains public by design for anonymous checkout.
- **CI Tests:** `src/tests/unit/actions/settingsActions.test.ts`.

---

### BUG-003 — Rate limiter is per-instance; ineffective on serverless
- **Severity:** MEDIUM · **Status:** CLOSED (In-memory eviction FIXED; shared Redis REJECTED by owner decision)
- **Rule:** Rate-limiter storage must not leak memory under sustained unique keys.
- **The Problem:** The in-memory `Map` in `src/lib/rateLimit.ts` never evicted expired entries, causing unbounded memory growth under sustained unique IPs/keys. On serverless multi-instances, in-memory limits reset per cold start.
- **Fix & Enforcement:** Fixed memory leak with lazy eviction on every `rateLimit()` call plus a periodic size-gated sweep. Rate limit keys derive from trusted IP logic (`src/lib/clientIp.ts`). Owner explicitly declined external Redis dependency; per-instance limits accepted.
- **CI Tests:** `src/tests/unit/lib/rateLimit.test.ts`.

---

### BUG-004 — Razorpay webhook swallows ALL DB failures; always returns 200
- **Severity:** CRITICAL · **Status:** FIXED (2026-09-12)
- **Rule:** Webhook endpoints must return HTTP 5xx whenever a DB mutation fails or matches 0 rows so Razorpay retries. HTTP 200 is reserved strictly for idempotent replays of already-processed orders.
- **The Problem:** `src/app/api/webhook/razorpay/route.ts` returned HTTP 200 even when Supabase updates failed on `payment.captured` / `payment.failed`, or when the update matched 0 rows. Money was captured on Razorpay while orders stayed permanently stuck in `pending`.
- **Fix & Enforcement:** Returns HTTP 5xx on any DB mutation failure or 0-row match to trigger Razorpay retries; automatically flags owner-cancelled orders with captured funds as `requires_refund`; replaced legacy unit test that previously codified 200-on-error.
- **CI Tests:** `src/tests/unit/api/webhook/razorpay/route.test.ts`.

---

### BUG-005 — Daily/weekly revenue reports count soft-deleted orders
- **Severity:** HIGH · **Status:** FIXED (2026-09-12)
- **Rule:** All revenue, payout, and order aggregations must exclude soft-deleted orders (`deleted_at IS NOT NULL`).
- **The Problem:** `getDailyReport` in `src/app/actions/reportActions.ts` queried `orders` without filtering `deleted_at`, artificially inflating reported daily revenue, weekly revenue, and rider payouts.
- **Fix & Enforcement:** Appended `.is('deleted_at', null)` to both report queries.
- **CI Tests:** `src/tests/unit/actions/reportActions.test.ts`.

---

### BUG-006 — Auto-cancel × payment race strands captured money in `requires_refund`
- **Severity:** HIGH · **Status:** FIXED (2026-09-12)
- **Rule:** Any order cancelled with captured customer money must be automatically queued for refund or revived; no race condition may leave money unmonitored.
- **The Problem:** A race between customer verification (`verifyPaymentSignature`) and the auto-cancel cron could leave an order in `order_status='cancelled'` and `payment_status='requires_refund'` with no automated recovery (`recoverStuckRefunds` previously only handled `refund_processing`).
- **Fix & Enforcement:** Extended `recoverStuckRefunds` to sweep `requires_refund` records older than 30 minutes (`REQUIRES_REFUND_GRACE_MINUTES = 30`) and auto-initiate Razorpay refunds. Made verification and revive transitions idempotent.
- **CI Tests:** `src/tests/unit/actions/orderActions.test.ts`.

---

### BUG-007 — `PaymentStatus` TS type omits DB refund states
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** TypeScript union types must cover the complete column domain of the underlying database schema.
- **The Problem:** `src/types/payment.ts` declared `PaymentStatus = 'pending' | 'paid' | 'failed'`, omitting `'requires_refund'`, `'refund_processing'`, and `'refunded'`. Exhaustive switch statements could silently fall through.
- **Fix & Enforcement:** Widened `PaymentStatus` to `pending | paid | failed | requires_refund | refund_processing | refunded`. Added exhaustive guard tests.
- **CI Tests:** `src/tests/unit/types/paymentStatus.test.ts`.

---

### BUG-008 — Login rate limit trusts spoofable IP headers
- **Severity:** HIGH · **Status:** FIXED (2026-09-12)
- **Rule:** Rate-limit keys must derive only from verified CDN/edge headers, never from client-controlled spoofable headers (`x-forwarded-for`).
- **The Problem:** `getClientIp` trusted raw `x-forwarded-for`, allowing attackers to bypass brute-force limits by rotating forged header values.
- **Fix & Enforcement:** Created centralized `src/lib/clientIp.ts`. Trusts `x-real-ip` only on verified Vercel deployments; falls back to a single shared `'untrusted'` bucket when headers cannot be authenticated.
- **CI Tests:** `src/tests/unit/lib/clientIp.test.ts`.

---

### BUG-009 — Admin middleware: no role-claim check + E2E_MODE kill switch
- **Severity:** MEDIUM / HIGH · **Status:** FIXED (2026-09-12)
- **Rule:** `/admin` middleware must verify `role === 'admin'` in the JWT payload. Test bypass switches must be impossible to engage in production.
- **The Problem:** `src/proxy.ts` validated JWT signatures but omitted the `role` claim check (allowing rider/customer JWTs). The `E2E_MODE` bypass only checked `NODE_ENV !== 'production'`.
- **Enforcement & Resolution:** `proxy.ts` verifies `payload.role === 'admin'`. E2E bypass strictly requires `E2E_MODE === 'true'`, `NODE_ENV !== 'production'`, and the explicit gate `E2E_ALLOWED === 'true'`, logging a loud warning when active.
- **CI Tests:** `src/tests/unit/lib/middleware.test.ts`.

---

### BUG-010 — Weak production secrets
- **Severity:** HIGH · **Status:** ACCEPTED (Owner decision 2026-09-12)
- **Rule:** Production credentials should be high-entropy, secret-manager-backed, and rotated.
- **Standing Policy:** No code leaks found in repository history. Owner decided against credential rotation for current deployment. If a secret leak is ever suspected, `ADMIN_PASSWORD` and `JWT_SECRET` must be rotated immediately.

---

### BUG-011 — Rider session lifecycle: no revocation, is_active gaps, localStorage exposure
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** Credential resets, deactivations, and logouts must immediately revoke rider sessions. Reads must enforce `is_active`. Tokens must not persist in `localStorage`.
- **The Problem:** Rider JWTs remained valid for 7 days post-deactivation; reads did not verify `is_active`; tokens were stored in client `localStorage`; `logoutRider` was a no-op server-side.
- **Fix & Enforcement:**
  - Added `riders.token_version` (`supabase/migrations/20260915000000_rider_token_version.sql`).
  - `verifyRiderToken` performs DB checks for `token_version` match and `is_active = true` on every invocation.
  - Token epochs increment on logout, password reset, and deactivation.
  - Stored token in `httpOnly` `rider_session` cookie; removed from `localStorage`.
  - **CI Tests:** `src/tests/unit/lib/riderTokenEpoch.test.ts`, `src/tests/unit/actions/riderActions.test.ts`, `src/tests/unit/actions/riderManagementActions.test.ts`.

---

### BUG-012 — `startRiding` reports success when the update matched zero rows
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** Conditional state transitions must verify that at least one row was actually updated before reporting success.
- **The Problem:** `startRiding` updated orders with a status condition in WHERE without selecting the result, returning `{ success: true }` even if another actor modified the order concurrently.
- **Fix & Enforcement:** Chained `.select()` on update; returns `{ success: false, error: 'Order no longer eligible...' }` if 0 rows matched.
- **CI Tests:** `src/tests/unit/actions/riderActions.test.ts`.

---

### BUG-013 — Rider max-2-active check is check-then-act (no transaction)
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** The maximum 2 active orders per rider cap must be enforced atomically at the database level.
- **The Problem:** `acceptOrder` checked count in JS prior to updating, allowing concurrent accepts of distinct orders to push a rider to 3+ active orders.
- **Fix & Enforcement:** Created DB trigger `trg_enforce_rider_active_cap` with `pg_advisory_xact_lock` (`supabase/migrations/20260916000000_rider_active_cap.sql`) to serialize concurrent writers. JS check remains as fast-path UX guard.
- **CI Tests:** `src/tests/unit/migrations/riderActiveCap.test.ts`, `src/tests/unit/actions/riderActions.test.ts`.

---

### BUG-014 — Admin cancel of an out-for-delivery paid order
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** An in-flight delivery (`out_for_delivery`) cannot be cancelled by admin, preventing simultaneous delivery and automatic refund.
- **The Problem:** Admin could cancel an order while the rider was on the road, triggering an automatic Razorpay refund while the customer still received the food.
- **Fix & Enforcement:** Blocked `out_for_delivery -> cancelled` in `VALID_ORDER_TRANSITIONS` (`out_for_delivery: ['delivered']`); removed cancel action button for OFD rows in the admin UI.
- **CI Tests:** `src/tests/unit/actions/orderLifecycle.test.ts`.

---

### BUG-015 — Batch dispatch is non-atomic across the two stops
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** Batch dispatch must transition both stops to `out_for_delivery` atomically, or roll back cleanly on partial failure.
- **The Problem:** `dispatchOrder` executed two independent update calls; failure on the second left 1 order in `out_for_delivery` and 1 in `ready` with no rollback.
- **Fix & Enforcement:** Sibling update now checks `.select('id').single()`. If sibling update fails, main order is cleanly rolled back to `ready` (`manual_dispatch=false`).
- **CI Tests:** `src/tests/unit/actions/orderLifecycle.test.ts`.

---

### BUG-016 — `join_batch` / `join_batch_held_pair` lack row locks
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** RPCs assigning `batch_id` must lock target rows (`SELECT ... FOR UPDATE`) to serialize concurrent combine attempts.
- **The Problem:** Read-then-update without row locks allowed concurrent combines on the same pair to pass WHERE guards simultaneously, creating conflicting batch associations.
- **Fix & Enforcement:** Added `SELECT ... FOR UPDATE` up-front inside both RPCs (`supabase/migrations/20260914000000_batch_rpc_guards.sql`).
- **CI Tests:** `src/tests/unit/migrations/batchRpcGuards.test.ts`.

---

### BUG-017 — Batch chip pricing uses haversine; real combine uses Google route
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** Recommendation chips and actual combine execution must share the same route-based distance calculations.
- **The Problem:** Chip computed distance via straight-line haversine while `combineAndDispatch` used Google Maps waypoint routes; road detours could turn advertised savings into silent losses.
- **Fix & Enforcement:** `getBatchRecommendations` prices via real Google Maps route data (same as combine); suppresses chips if route data is missing or savings <= 0.
- **CI Tests:** `src/tests/unit/actions/ownerActions.test.ts`.

---

### BUG-018 — Held-pair SQL hardcodes restaurant coordinates
- **Severity:** LOW · **Status:** FIXED (2026-09-12)
- **Rule:** Geographic constants must come from the single source of truth (`app_settings`), never hardcoded migration literals.
- **The Problem:** `join_batch_held_pair` embedded static restaurant lat/lng literals in migration SQL, drifting if the restaurant relocated.
- **Fix & Enforcement:** Added `resto_lat` and `resto_lng` columns to `app_settings` (`supabase/migrations/20260914000000_batch_rpc_guards.sql`); RPC reads live coordinates dynamically.
- **CI Tests:** `src/tests/unit/migrations/batchRpcGuards.test.ts`.

---

### BUG-019 — `SECURITY DEFINER` functions without a pinned `search_path`
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** Every `SECURITY DEFINER` function in PostgreSQL must explicitly pin `SET search_path = public` to prevent schema-shadowing attacks.
- **The Problem:** 4 functions (`auto_reject_expired_orders`, `create_order_with_items`, `deliver_order`, `increment_rider_settlement`) lacked `search_path` pinning.
- **Fix & Enforcement:** Added `ALTER FUNCTION ... SET search_path = public` across all 4 functions in `supabase/migrations/20260917000000_wave_g_search_path_pins.sql`. Added static lint test against future unpinned functions.
- **CI Tests:** `src/tests/unit/lib/searchPathPins.test.ts`.

---

### BUG-020 — Money/count columns lacked DB-enforced FK/CHECK constraints
- **Severity:** MEDIUM / LOW · **Status:** FIXED (2026-09-12)
- **Rule:** Relational integrity and non-negative constraints for money and counts must be enforced by PostgreSQL constraints, not application convention alone.
- **The Problem:** Missing constraints across `orders.batch_id` FK, `orders.rider_id` FK, money columns (`total_amount`, `delivery_fee`, `rider_earning`, `discount_amount >= 0`), counters, and `orders.distance_km >= 0`.
- **Fix & Enforcement:** Shipped migrations `20260917010000_wave_g_db_integrity.sql`, `20260917040000_wave_g_distance_check.sql`, and `20260917050000_hunt_integrity_and_concurrency.sql`.
- **CI Tests:** `src/tests/unit/migrations/dbIntegrity.test.ts`.

---

### BUG-021 — Dead realtime channels: UI subscribed to streams that never emit
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** Client components must only subscribe to active Realtime streams, and every live surface must provide an explicit polling fallback.
- **The Problem:** UI subscribed to PostgreSQL tables where Supabase Realtime was not enabled or was suppressed by RLS, causing components to hang indefinitely waiting for events.
- **Fix & Enforcement:** Removed dead realtime subscriptions and made polling intervals the documented, explicit contract across all live dashboard surfaces.
- **CI Tests:** `src/tests/unit/ui/realtimeGates.test.ts`.

---

### BUG-022 — `rider_locations` grows without bound (no retention)
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** High-frequency telemetry tables must have an automated retention/purge schedule.
- **The Problem:** Constant GPS telemetry from active riders caused `rider_locations` to grow indefinitely, degrading location queries over time.
- **Enforcement & Resolution:** Migration `20260917020000_wave_g_retention.sql` configured a daily pg_cron job `purge-old-rider-locations` running at `0 3 * * *` to delete records older than 30 days.
- **CI Tests:** `src/tests/unit/migrations/retention.test.ts`.

---

### BUG-023 — Weakened CSP and rider CORS wildcard
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** Production CSP must not contain dev LAN origins or `unsafe-*` scripts beyond documented requirements; `/api/rider/*` CORS must be restricted to the rider app origin.
- **The Problem:** Dev LAN IPs (`192.168.*`, `*.trycloudflare.com`) and wildcard CORS headers (`ACAO: *`) were exposed in production configuration.
- **Fix & Enforcement:** `next.config.ts` isolates LAN origins strictly to non-production environments; production CSP contains only HTTPS payment/maps domains; `/api/rider/*` restricts ACAO to the production app origin.
- **CI Tests:** `src/tests/unit/lib/securityHeaders.test.ts`.

---

### BUG-024 — `OrdersDashboardClient` dead code carried stale status vocabulary
- **Severity:** LOW · **Status:** FIXED (2026-09-12)
- **Rule:** Dead UI components must be purged; order status handling must match the canonical schema domain.
- **The Problem:** Unused `src/components/admin/OrdersDashboardClient.tsx` contained dead references branching on a non-existent `'placed'` status.
- **Fix & Enforcement:** Deleted dead file and removed obsolete status references.
- **CI Tests:** `src/tests/unit/ui/uiStatusGates.test.ts`.

---

### BUG-025 — `alert()`/blocking dialogs in admin & rider client surfaces
- **Severity:** LOW · **Status:** FIXED (2026-09-12)
- **Rule:** User-facing notifications must use asynchronous, non-blocking toast notifications rather than native browser `alert()` or `confirm()` dialogs.
- **The Problem:** Blocking browser dialogs disrupted UI flow and halted execution threads.
- **Fix & Enforcement:** Replaced blocking dialogs with the shared toast/notification system across all admin and rider surfaces.
- **CI Tests:** `src/tests/unit/ui/toastGates.test.ts`.

---

### BUG-026 — Checkout double-submit can create duplicate orders/payments
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** Multiple clicks on checkout buttons must not create duplicate orders or initiate duplicate charges.
- **The Problem:** Rapid double-clicks created multiple order records and initiated multiple payment intents.
- **Fix & Enforcement:** Added `submitRef` in-flight submission guard in `CheckoutForm.tsx`; `generateRazorpayOrder` idempotently reuses existing `razorpay_order_id` values instead of re-creating them.
- **CI Tests:** `src/tests/unit/ui/checkoutDoubleSubmitGate.test.ts`.

---

### BUG-027 — `useCart` legacy storage shape crashed on corrupt data
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** Persisted cart state must be versioned, validated on read, and gracefully reset to an empty state on corrupted input.
- **The Problem:** Schema drift or malformed localStorage data could throw unhandled exceptions during checkout hydration.
- **Fix & Enforcement:** Versioned cart key to `restoloop_cart_v2`; added `validateCart` parser to safely discard malformed cart states to an empty cart without crashing.
- **CI Tests:** `src/tests/unit/ui/useCartValidationGate.test.ts`, `src/tests/unit/hooks/useCart.test.ts`.

---

### BUG-028 — Offer math fail-open: poisoned `percent`/`max_amount`, NaN totals
- **Severity:** HIGH · **Status:** FIXED (2026-09-12)
- **Rule:** Discounts must always clamp to `[0, floor(subtotal)]`, round to whole rupees, and never generate negative or `NaN` totals regardless of corrupted config.
- **The Problem:** Bad config inputs (negative `max_amount`, non-finite strings) could produce `NaN` order totals or inverted negative discounts.
- **Fix & Enforcement:** `applyOffers` in `src/lib/offers.ts` clamps discounts to `[0, floor(subtotal)]`, handles non-finite numbers fail-closed, and rounds discounts to whole rupees. `validateOfferConfig` rejects invalid configs at creation.
- **CI Tests:** `src/tests/unit/lib/offers.test.ts`, `src/tests/unit/bugs-hunt-2026-09-12.test.ts`.

---

### BUG-029 — Duplicate active offers of the same type
- **Severity:** MEDIUM · **Status:** FIXED (2026-09-12)
- **Rule:** The database must prevent multiple simultaneously active offers of the same discount type.
- **The Problem:** Multiple active offers of the same type could be created, leading to stacked or ambiguous discount evaluations.
- **Fix & Enforcement:** Migration `20260917030000_wave_g_payment_offer_unique.sql` added partial unique index `offers_one_active_per_type_key` (`offers(type) WHERE active`). `offerActions.ts` surfaces friendly errors.
- **CI Tests:** `src/tests/unit/migrations/paymentOfferUnique.test.ts`, `src/tests/unit/actions/offerActions.test.ts`.

---

### BUG-030 — Client timer/UI nitpicks (PrepTimer, banners, charts)
- **Severity:** LOW · **Status:** FIXED (2026-09-12)
- **Rule:** Client countdown timers must decrement cleanly without double-ticking on re-renders; chart aggregation boundaries must align with reporting periods.
- **The Problem:** Multiple intervals in `PrepTimer` caused rapid double-decrementing; chart date boundaries drifted from report aggregation windows.
- **Fix & Enforcement:** Unified timer interval handling in `PrepTimer.tsx`; aligned chart date filtering with reporting boundaries.
- **CI Tests:** `src/tests/unit/ui/clientTimerUIGates.test.ts`.

---

### BUG-031 — `acceptOrder` proceeds when `distance_km` is null
- **Severity:** LOW · **Status:** FIXED (2026-09-12)
- **Rule:** Rider accept flow must determine distance and pricing before completing assignment; orders must not be dispatched without a valid pricing basis.
- **The Problem:** If an order had `distance_km IS NULL` upon acceptance, it could be dispatched without distance/duration/earning information.
- **Fix & Enforcement:** `acceptOrder` in `src/app/actions/riderActions.ts` inspects stored order coordinates (`lat`, `lng`) and fetches Google Maps route data dynamically to populate `distance_km`, `duration_seconds`, and rider earning before writing the accept update.
- **CI Tests:** `src/tests/unit/actions/riderActions.test.ts`.

---

### BUG-032 — `orders.razorpay_order_id` not UNIQUE + payable amount drift
- **Severity:** LOW · **Status:** FIXED (2026-09-12)
- **Rule:** One database order must map to at most one Razorpay order (DB-enforced); checkout must charge the exact amount registered with Razorpay.
- **The Problem:** `razorpay_order_id` lacked a unique constraint. If `orders.total_amount` changed after Razorpay order creation, the customer could be charged an inconsistent amount.
- **Fix & Enforcement:** Added unique index `orders_razorpay_order_id_key` in `supabase/migrations/20260917030000_wave_g_payment_offer_unique.sql`. `generateRazorpayOrder` re-fetches the authoritative amount from Razorpay on idempotent reuse.
- **CI Tests:** `src/tests/unit/migrations/paymentOfferUnique.test.ts`, `src/tests/unit/actions/orderActions.test.ts`.

---

## Minor / Informational Audit Ledger

- **`createOrder` RPC Typing:** `create_order_with_items` call uses an `as any` cast; a strictly-typed RPC wrapper will eliminate it.
- **`CancelledOrdersClient.tsx`:** Uses non-null assertions on fetched order fields.
- **Rider `OrderBroadcast.tsx`:** One isolated error branch still used an `alert()` call.
- **`customer_session` Cookie Size:** Accumulates `orderIds` over 7 days; needs a sliding-window cap or prune strategy.
- **Multi-Tab Cart Sync:** Uses last-write-wins without `storage`-event merging.
- **PrepTimer Timezone Math:** Day-boundary uses client-local midnight whereas reports use server-day midnight.

---

## Deep-Hunt Secondary Findings Reference

| ID | Summary | Severity | Location / Mechanism |
|---|---|---|---|
| HUNT-C01 | Customer cancels a paid online order → refund flow | CRITICAL | Handled in `orderActions.cancelOrder` / `initiateRefund` |
| HUNT-H01 | Phone accepted without format validation | HIGH | `createOrder` phone regex validation |
| HUNT-H02 | Whitespace address accepted → stored `""` | HIGH | `createOrder` address trimming & length validation |
| HUNT-H03 | Quantity `NaN`/`Infinity`/fractional | HIGH | Input integer validation in `createOrder` |
| HUNT-H04 | Geo forwarded without range/finite validation | HIGH | Coordinate range checks `[-90, 90]`, `[-180, 180]` in `createOrder` and `updateLocation` |
| HUNT-H05 | `verifyRiderSession` vs `verifyRiderToken` revocation | HIGH | Aligned to perform epoch token version checks |
| HUNT-H06 | Fallback test secrets in Playwright config | HIGH | Environment variable gates for test secrets |
| HUNT-H07 | E2E spec seeded stale `restoloop_cart` key | HIGH | Updated test fixtures to use `restoloop_cart_v2` |
| HUNT-H08 | `allowedOrigins` wildcard inclusion | HIGH | Pinned origins in production config |
| HUNT-M03 | `enforce_rider_active_cap` search_path | MEDIUM | Pinned `SET search_path = public` on trigger functions |
| HUNT-M04 | Lock order in batch combine | MEDIUM | Ordered row locking to prevent PostgreSQL 40P01 deadlocks |
| HUNT-M05 | Webhook body parse failure handling | MEDIUM | Wrapped JSON parser to return HTTP 400 on syntax errors |
| HUNT-M10 | Menu Zod validation bounds | MEDIUM | Finite bounds checking on menu prices |
| HUNT-M15 | Phone number redaction environments | MEDIUM | PII redaction across all logging paths |
