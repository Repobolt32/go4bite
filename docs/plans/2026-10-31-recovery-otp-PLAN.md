# SEC-1b — Verified Order Recovery (Phone OTP) — Implementation Plan

> **Superseded 2026-12-02.** Delivery is now WhatsApp-only (no SMS/MSG91/DLT).
> See `docs/plans/2026-12-02-whatsapp-order-recovery-PLAN.md` for the final
> plan and decisions.

Date: 2026-10-31. Scope: the CRITICAL issue only — a phone number must never
mint a `customer_session` or return order data by itself. SEC-1a (session-only
hotfix) is already shipped: `recoverOrdersByPhone` is disabled and `/track`
shows static guidance. This plan replaces the stub with verified recovery.

Out of scope: SEC-2 (webhook event ledger), SEC-3 (server-only DAL), email
accounts, WhatsApp OTP, order-account passwords, JWT key rotation.

---

## 1. Current state (verified)

| Fact | Evidence |
|------|----------|
| The vulnerable path is disabled | `src/app/actions/trackActions.ts:258` returns a static error; no DB query, no `signCustomerSession`, no cookie. |
| A legit session is minted only after order insert | `src/app/actions/orderActions.ts:613-624`; 7-day cookie, `phoneVerified` only when the phone was already proven. |
| An order ID is not a bearer credential | `getOrderById` requires a session whose signed `orderIds` include the ID (`trackActions.ts:327-362`); `customerSessionAllowsOrder` (`src/lib/customerSession.ts:8-14`). |
| Customer JWTs have no `iat`/epoch | `src/lib/auth.ts:228-240`; `verifyCustomerSession` only verifies signature/iss/aud (`auth.ts:199-226`). Old recovery sessions live until their 7-day expiry. |
| The current limiter is per-process | `src/lib/rateLimit.ts:35-46` (BUG-003 accepted limitation). Do not rely on it for OTP. |
| OTP hashing/lockout precedent exists | `src/lib/pickupOtp.ts` (HMAC-SHA256, `timingSafeEqual`); `src/app/actions/returnOtpActions.ts:53-116` (attempts, expiry, lockout). |
| RLS precedent for OTP tables | `supabase/migrations/20261026100000_return_handback_otp.sql:22-23` (`ENABLE ROW LEVEL SECURITY`, `REVOKE ALL ...`). |
| Migration registration is explicit | `scripts/apply_migrations.mjs` tail array. |
| Checkout has no email | `src/types/database.types.ts:1017` (email only on `restaurant_profile`); phone is the order identity. |

---

## 2. Goal

Let a customer who lost the cookie recover their own orders on a new device by
proving possession of the phone number with a single-use SMS OTP, then mint a
short-lived, phone-bound session scoped to that phone's order IDs.

Non-goals: do not re-enable phone-only lookup, do not collect email, do not
create permanent accounts, do not change the checkout flow.

---

## 3. Security invariants (acceptance)

1. `requestRecoveryOtp` never queries `orders`, never returns order IDs/status,
   and never mints a session.
2. No session is minted until an OTP row is atomically marked consumed.
3. OTP is 6 digits, single-use, 5-minute TTL, 3 wrong attempts max.
4. Only an HMAC-SHA256 hash is stored; plaintext exists only in the provider
   request and the user's SMS. Never log or return it.
5. Rate limits are DB-backed, not just in-memory: 3 requests / 15 min per
   phone, 10 requests / hour per IP; verify attempts are capped per row and
   per phone.
6. Responses do not reveal whether a phone has orders: request always returns
   the same shape; verify accepts proof before returning summaries.
7. Recovery session is `phoneVerified: true`, `phone` = the proven 10-digit
   local number, `orderIds` = only that phone's recent orders, TTL 30 min.
8. Provider failure fails closed (generic error, no session, no code leak).
9. `recovery_otps` is service-role only (RLS enabled, no policies, REVOKE
   anon/authenticated).
10. Replay, expiry, wrong code, race (double consume), and enumeration tests
    are part of the suite.

---

## 3A. Behavior verification criteria (VC-1…VC-15)

Rule: lint/build/static gates are hygiene only — they are NOT behavior
evidence. Each VC below is proven by an automated test that asserts the
observable behavior, and every DB-backed control (rate limits, expiry, replay,
race, RLS) is proven against the real test Supabase, not only a mock. A green
test that does not assert the VC is not evidence.

| ID | Real-world behavior / attack | Evidence (test → assertion) | Pass condition |
|----|------------------------------|----------------------------|----------------|
| **VC-1** | Attacker knows only a phone number and calls recovery | `recoveryActions.test.ts`: request path spies on `supabaseAdmin.from` and asserts it is never called with `orders`; asserts no `signCustomerSession`, no cookie write, no order IDs in the result. `recovery-otp.test.ts`: request for a phone with a seeded order returns no order data and sets no session. `rg recoverOrdersByPhone src` returns no code. | Request cannot return orders/PII, mint a session, or write a cookie. Old phone-only action is gone from code and the production manifest. |
| **VC-2** | Enumeration: does this phone have orders? | `recoveryActions.test.ts`: request for “phone with order” and “phone with no order” returns the same `{ success: true }` shape; verify with no pending row returns the same generic error for both. Provider is called only for valid requests. | No response field/status difference reveals order existence before OTP proof. |
| **VC-3** | Wrong code and brute force | `recovery-otp.test.ts`: verify wrong code → `attempts=1`, `consumed_at IS NULL`, no session/cookie, no order query; repeat to `max_attempts` → row locked/consumed; a correct code after lockout is refused; all errors use the generic message. | 3 wrong attempts max; row cannot be used after lockout; no order data or session on any failure. |
| **VC-4** | Correct code on a new device | `recovery-otp.test.ts`: capture the code via a fake sender, verify, then assert `consumed_at` set, response summaries only, cookie set, and decoded JWT claims: `phone` = target local number, `phoneVerified: true`, `orderIds` = exactly that phone's recent orders (seed a second phone and assert its order is absent), `exp - iat` ≈ `RECOVERY_SESSION_TTL_SECONDS` (1800). | One-time success; phone-bound, order-scoped, 30-minute session; response contains no name/address/phone/other-phone data. |
| **VC-5** | Replay the same code | `recovery-otp.test.ts`: verify succeeds once; a second verify with the same code fails; `consumed_at` is unchanged; only one session is minted. | A consumed code can never mint a second session. |
| **VC-6** | Expired code | `recovery-otp.test.ts`: issue a code, then SQL-set `expires_at = now() - interval '1 second'`; verify the correct code → generic failure; no session/cookie/order query. | Expiry is enforced by the DB clock; expired codes are unusable. |
| **VC-7** | Race: two parallel correct verifies | `recovery-otp.test.ts`: `Promise.all([verify(code), verify(code)])`; exactly one returns success, one returns the generic failure; exactly one row has `consumed_at`; one session is minted. | The conditional consume allows exactly one winner. |
| **VC-8** | Request flood per phone and per IP | `recovery-otp.test.ts`: 3 requests within 15 min succeed (fake sender called 3 times); the 4th returns the generic rate-limit error and does not call the sender. Seed 10 rows for one IP across phones; the 11th request within the hour returns `ip_rate_limited`. Assert row counts. | DB-backed limits hold even with a fresh process/in-memory limiter; blocked requests send no SMS. |
| **VC-9** | SMS provider outage | `recoveryActions.test.ts`: fake sender throws; request returns a generic error, no `consume`/order query/session/cookie, and the pending OTP row is left unconsumed (it expires). | Provider failure fails closed; no recovery path bypasses the failed send. |
| **VC-10** | DB dump, logs, or response leaks the OTP | `recovery-otp.test.ts`: `code_hash` matches `^[0-9a-f]{64}$` and is not the 6-digit code. `recoveryActions.test.ts`: logger mock is never called with the code/phone; action result JSON has no code; the sender receives the E.164 phone + code (outbound only). | No plaintext OTP at rest, in action responses, or in application logs. |
| **VC-11** | Feature flag off (deploy before DLT) | `TrackRecoveryForm.test.tsx`: `enabled={false}` renders the static guidance card with zero inputs/buttons/form. `recoveryActions.test.ts`: flag off returns unavailable without touching Supabase or the sender. `trackPageSession.test.tsx`: the page passes the flag and renders the static card. | Flag-off restores exactly the shipped session-only behavior; no DB/SMS side effects. |
| **VC-12** | Recovered session scope and cancel | `recovery-otp.test.ts`: with the recovered cookie, `customerSessionAllowsOrder` is true for the phone's own order and false for another phone's order; `getOrderById` returns the own order and refuses the other. Within the cancel window, cancel works for the own order; the other order is untouched. | The session can read/cancel only its own phone's orders; no cross-phone access. |
| **VC-13** | Direct client access to the OTP table | `recovery-otp.test.ts`: use the publishable/anon key to `select` and `insert` on `recovery_otps`; both are denied or return zero rows. The service-role client can read/write. If the publishable key is absent, skip with an explicit reason and fail CI when the DB is expected. | `anon`/`authenticated` have zero access; only `service_role` works. |
| **VC-14** | The old vulnerable action is really gone | `rg -n "recoverOrdersByPhone" src` returns no code references; `trackActions.ts` no longer exports it; its two stub tests are removed; `/track` imports only the new actions. | No dead public action remains that can be invoked by action ID. |
| **VC-15** | Real phone in staging | Manual: request a code to a real handset; wrong code, expired code, replay, resend cooldown; recover on a new device; cancel the own order; inspect staging logs. | SMS arrives within 60 s; all negative cases are refused; recovery/cancel work; logs contain no phone/code/PII. |

### Evidence rules

- VC-1, VC-2, VC-9, VC-10, VC-11 can be unit/component tests with mocks, but
  must assert the negative behavior (no order query, no session, no sender
  call), not just a success message.
- VC-3…VC-8 and VC-12…VC-13 require the real test Supabase (DB clock,
  conditional updates, RLS). Use the existing `describe.skipIf(!isDBConfigured)`
  pattern with a loud skip reason; CI fails when the DB is expected but absent.
- Use fake timers only for pure helpers; expiry tests must use DB `now()`.
  Do not assert wall-clock timing differences for enumeration.
- Every test cleans up its `recovery_otps` rows and seeded orders; list any
  intentionally irreversible rows in the test header.
- Evidence artifacts: command output, DB assertion values, decoded cookie
  claims, and the staging SMS result. No “works” claim without them.

### Mapping to gates

`G2` (targeted unit) must include VC-1, VC-2, VC-9, VC-10, VC-11;
`G4` (integration) must include VC-3…VC-8 and VC-12…VC-13; `G5` (Tier 3)
must keep them green; `G6` is VC-15. VC-14 is checked in Task 9 and again in
the pre-deploy manifest check.

---

## 4. Threat model

| Threat | Control |
|--------|---------|
| Attacker knows/guesses a phone | Request requires no order lookup; verify requires the SMS code. |
| Enumeration (does this phone have orders?) | Identical request response; no order query before verification. |
| Online brute force of 6 digits | 5-min TTL, 3 attempts per row, DB-backed verify rate limit, lock row after max. |
| Replay of a code | `consumed_at` is set once; second consume returns false. |
| Race: two parallel verifies | Conditional `UPDATE ... WHERE consumed_at IS NULL`; exactly one success. |
| Database dump/backup leak | Only HMAC hashes stored; dedicated `RECOVERY_OTP_SECRET`, not `JWT_SECRET`/`PICKUP_OTP_SECRET`. |
| Log/PII leak | Never log phone, code, or hash; existing logger redacts keys containing `phone`/`token`/`secret` (`src/lib/logger.ts:17`). |
| Provider outage | Fail closed; generic "could not send" error; code row expires. |
| SMS interception / SIM swap | Residual risk of any SMS OTP; accepted for order recovery (NIST treats PSTN out-of-band as restricted). |
| Stolen recovery session | 30-minute TTL; scoped to that phone's recent orders. |

NIST SP 800-63B-4 explicitly disallows email for out-of-band authentication;
email is not an option here. A verified email magic link would be a separate
low-assurance design and requires collecting email at checkout.

---

## 5. Data model

New migration: `supabase/migrations/20261031000002_recovery_otps.sql` (use the
next sequential timestamp if a newer migration lands first). Additive,
restaurant-neutral.

```sql
CREATE TABLE IF NOT EXISTS public.recovery_otps (
  id            UUID PRIMARY KEY,
  phone_local   TEXT NOT NULL CHECK (phone_local ~ '^[0-9]{10}$'),
  phone_e164    TEXT NOT NULL,
  code_hash     TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 3,
  expires_at    TIMESTAMPTZ NOT NULL,
  consumed_at   TIMESTAMPTZ,
  request_ip    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_recovery_otps_phone_created
  ON public.recovery_otps(phone_local, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_recovery_otps_ip_created
  ON public.recovery_otps(request_ip, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_recovery_otps_expires
  ON public.recovery_otps(expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_recovery_otps_pending_phone
  ON public.recovery_otps(phone_local) WHERE consumed_at IS NULL;

ALTER TABLE public.recovery_otps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.recovery_otps FROM PUBLIC, anon, authenticated;
```

`id` is generated in the app (`crypto.randomUUID()`) so the HMAC can bind to it
before insert. The partial unique index guarantees at most one pending code per
phone; the issue function marks the old pending row consumed before inserting.

### RPCs (all service-role only)

`issue_recovery_otp(p_id uuid, p_phone_local text, p_phone_e164 text,
p_code_hash text, p_request_ip text, p_ttl_seconds int) returns text`

- `pg_advisory_xact_lock(hashtext(p_phone_local))` to serialize per phone.
- Count phone requests in the last 15 minutes; `>= 3` → `phone_rate_limited`.
- Count IP requests in the last hour; `>= 10` → `ip_rate_limited`.
- `UPDATE ... SET consumed_at = now() WHERE phone_local = ? AND consumed_at IS NULL`.
- Insert the new row with `expires_at = now() + make_interval(secs => p_ttl_seconds)`.
- Return `ok`.

`get_pending_recovery_otp(p_phone_local text)` returns the latest row with
`consumed_at IS NULL` (`id, code_hash, attempts, max_attempts, expires_at`).
The app checks expiry/attempts and compares hashes with `timingSafeEqual`.

`record_recovery_otp_failure(p_id uuid)` increments `attempts` and sets
`consumed_at = now()` when `attempts + 1 >= max_attempts`; returns the new
counts. Conditional on `consumed_at IS NULL`.

`consume_recovery_otp(p_id uuid)` returns `boolean`:
`UPDATE ... SET consumed_at = now() WHERE id = ? AND consumed_at IS NULL AND
expires_at > now()`; `true` only for the one winner.

Revoke execute from `PUBLIC, anon, authenticated`; grant to `service_role`.
Database clock is authoritative for expiry/rate windows.

Types: hand-append `recovery_otps` Row/Insert/Update blocks to
`src/types/database.types.ts` (repo precedent; do not regenerate), and add the
path to `scripts/apply_migrations.mjs`.

---

## 6. OTP module — `src/lib/recoveryOtp.ts`

Dedicated secret, no fallback to `JWT_SECRET` or `PICKUP_OTP_SECRET`
(cross-purpose key reuse was a LOW finding).

```ts
const ttlSeconds = envInt('RECOVERY_OTP_TTL_SECONDS', 300);
const maxAttempts = envInt('RECOVERY_OTP_MAX_ATTEMPTS', 3);
const sessionTtlSeconds = envInt('RECOVERY_SESSION_TTL_SECONDS', 1800);

export function generateRecoveryOtp(length = 6): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += randomInt(0, 10).toString();
  return out;
}

function otpSecret(): string {
  const secret = process.env.RECOVERY_OTP_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('RECOVERY_OTP_SECRET (32+ chars) is required');
  }
  return secret;
}

export function hashRecoveryOtp(id: string, phoneLocal: string, code: string): string {
  return createHmac('sha256', otpSecret())
    .update(`${id}:${phoneLocal}:${code.trim()}`)
    .digest('hex');
}

export function recoveryOtpMatches(
  id: string, phoneLocal: string, input: string, storedHash: string
): boolean {
  const expected = Buffer.from(hashRecoveryOtp(id, phoneLocal, input), 'hex');
  const actual = Buffer.from(storedHash, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
```

Also export `otpExpiresAt`, `isRecoveryOtpExpired`, and the TTL/attempt/session
constants for the actions and tests. Unit tests must prove: 6 digits, hash is
not the code, wrong phone/id fails, missing/short secret throws, no plaintext
is returned.

---

## 7. Phone normalization

Add `normalizePhone(input: unknown): string | null` (in `src/lib/validation.ts`
or a small `src/lib/phone.ts`) that accepts `+91XXXXXXXXXX`,
`91XXXXXXXXXX`, `0XXXXXXXXXX`, spaces/dashes, and returns the canonical
10-digit local form used by `orders.customer_phone`; otherwise `null`.
`isValidPhone` stays unchanged for existing code.

E.164 for the provider: `+${RECOVERY_PHONE_COUNTRY_CODE}${local}` with
`RECOVERY_PHONE_COUNTRY_CODE=91` default (app-level config, not a
restaurant-specific value). Tests cover all accepted formats and rejects.

---

## 8. Provider adapter — `src/lib/sms.ts`

Server-only, provider-agnostic interface:

```ts
export interface OtpSender {
  send(phoneE164: string, code: string): Promise<void>;
}

export function getOtpSender(): OtpSender { /* MSG91 first */ }
```

- `SMS_PROVIDER=msg91` (default implementation), `MSG91_AUTH_KEY`,
  `MSG91_SENDER_ID`, `MSG91_TEMPLATE_ID`; confirm the current MSG91 Send OTP
  API at implementation time (do not trust memory).
- 5-second timeout (`AbortSignal.timeout`); no automatic retry (a retry can
  double-send; the user can resend after the cooldown).
- Fail closed when unconfigured; never log the phone or code; error messages
  contain provider status only.
- India SMS requires TRAI DLT registration (entity KYC, sender ID, template
  approval). This is a lead-time blocker; the feature flag stays off until the
  sender/template are approved.
- Twilio/WhatsApp are future adapters; not in this scope.

---

## 9. Server actions — `src/app/actions/recoveryActions.ts`

New `'use server'` module. All exports are async server actions.

### 9.1 `requestRecoveryOtp(phoneInput: string)`

Returns `{ success: boolean; error?: string }`.

1. If `RECOVERY_OTP_ENABLED !== 'true'` → `{ success: false, error: 'Recovery is unavailable' }`.
2. Normalize/validate phone; invalid → `Invalid phone`. Do not query orders.
3. Get client IP (`x-forwarded-for` first, `x-real-ip` with `TRUST_PROXY`
   handling, else `unknown`) — same trust rules as existing routes.
4. Generate `id = randomUUID()`, `code = generateRecoveryOtp()`,
   `hash = hashRecoveryOtp(id, phoneLocal, code)`.
5. Call `issue_recovery_otp`. Non-`ok` → generic
   `Too many attempts. Try again later.` (no order-existence oracle).
6. Send via `getOtpSender()`. On failure, return
   `Could not send code. Try again.` (row expires; no session).
7. Return `{ success: true }`. The response never contains the code or order data.

### 9.2 `verifyRecoveryOtp(phoneInput: string, code: string)`

Returns `{ success: boolean; data?: OrderSummary[]; error?: string }`.

1. Flag off → unavailable.
2. Normalize phone; require `/^\d{6}$/` for the code.
3. `get_pending_recovery_otp(phoneLocal)`. Missing/expired/attempts >= max →
   `Invalid or expired code.` (one generic message; no “no code sent” oracle).
4. `recoveryOtpMatches(...)` with `timingSafeEqual`. Mismatch →
   `record_recovery_otp_failure(id)` then the same generic error.
5. `consume_recovery_otp(id)` must return `true`; `false` (race/replay) →
   generic error.
6. Only now query `orders` for `customer_phone = phoneLocal`, recent first,
   limit 20 (configurable lookback; default 30 days). Select summary fields
   only (no address/name/phone in the response).
7. If no orders → `{ success: true, data: [] }`; no session.
8. Mint `signCustomerSession(phoneLocal, orderIds, true, sessionTtlSeconds)`.
   Set `customer_session`: `httpOnly`, `secure`, `sameSite: 'lax'`,
   `maxAge: sessionTtlSeconds`, `path: '/'`. Return summaries.

No rate-limit error may disclose whether the phone has orders.

### 9.3 Session TTL change (approval required)

`src/lib/auth.ts` is approval-gated by AGENTS.md. Extend
`signCustomerSession` with a backward-compatible TTL parameter and add
`setIssuedAt()`:

```ts
export async function signCustomerSession(
  phone: string,
  orderIds: string[],
  phoneVerified = false,
  ttlSeconds = 60 * 60 * 24 * 7
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ phone, orderIds, role: 'customer', phone_verified: phoneVerified })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(JWT_ISSUER)
    .setAudience(ROLE_AUDIENCE.customer)
    .setIssuedAt(now)
    .setExpirationTime(now + ttlSeconds)
    .sign(getRoleSecret('customer'));
}
```

Default behavior stays 7 days; `createOrder` callers are unchanged. Existing
tokens without `iat` still verify. If approval is refused, fall back to the
7-day session and document the longer exposure; do not change other auth
semantics.

### 9.4 Remove the stub

Delete the disabled `recoverOrdersByPhone` export from `trackActions.ts` once
the new actions are live (and its two stub tests). Keep no dead public action.
`isValidPhone` import in that file may then be unused; remove it.

---

## 10. UI — `src/components/track/TrackRecoveryForm.tsx`

Two states controlled by a server-provided `enabled` prop
(`RECOVERY_OTP_ENABLED === 'true'`):

- **Flag off:** current static guidance card (“use the device you ordered
  from / call the restaurant”). No input.
- **Flag on:** two-step form:
  1. Phone input (prefill from `readCustomerCache()?.phone`; never auto-submit).
  2. After request success, show “If this number has orders, we sent a code.”
     plus a 6-digit `inputMode="numeric"`, `autoComplete="one-time-code"`,
     `maxLength={6}`; verify button; resend button disabled for 60 seconds
     (`RECOVERY_OTP_RESEND_COOLDOWN_SECONDS`).
  3. Verify success → `router.refresh()` (the server page redirects to
     `/track/{phone}` or renders the session list). Empty data → “No orders
     found for this number.”
  4. All failures use generic copy: “Invalid or expired code.” /
     “Too many attempts. Try again later.” No order data before verification.

`src/app/track/page.tsx` passes `enabled={process.env.RECOVERY_OTP_ENABLED === 'true'}`
to the component. The server action enforces the flag again; the client flag
is UX only.

---

## 11. Env and docs

Add to `.env.example` (server-only unless noted):

```dotenv
# Verified order recovery (SEC-1b). Keep false until SMS provider + DLT are ready.
RECOVERY_OTP_ENABLED=false
RECOVERY_OTP_SECRET=
RECOVERY_OTP_TTL_SECONDS=300
RECOVERY_OTP_MAX_ATTEMPTS=3
RECOVERY_OTP_RESEND_COOLDOWN_SECONDS=60
RECOVERY_SESSION_TTL_SECONDS=1800
RECOVERY_PHONE_COUNTRY_CODE=91

# SMS provider (MSG91 first). Never NEXT_PUBLIC.
SMS_PROVIDER=
MSG91_AUTH_KEY=
MSG91_SENDER_ID=
MSG91_TEMPLATE_ID=
```

Add the provider/DLT/flag steps to `docs/DEPLOY-CHECKLIST.md`. `RECOVERY_OTP_SECRET`
must be 32+ random bytes, unique per deployment. No restaurant-specific values
in code or migrations.

---

## 12. File map

**Create**
- `supabase/migrations/20261031000002_recovery_otps.sql`
- `src/lib/recoveryOtp.ts`
- `src/lib/sms.ts`
- `src/app/actions/recoveryActions.ts`
- `src/tests/unit/lib/recoveryOtp.test.ts`
- `src/tests/unit/actions/recoveryActions.test.ts`
- `src/tests/integration/recovery-otp.test.ts`

**Modify**
- `src/lib/auth.ts` (TTL/iat; approval gate)
- `src/lib/validation.ts` or new `src/lib/phone.ts` (`normalizePhone`)
- `src/components/track/TrackRecoveryForm.tsx`
- `src/app/track/page.tsx`
- `src/app/actions/trackActions.ts` (remove stub)
- `src/types/database.types.ts` (`recovery_otps` types)
- `scripts/apply_migrations.mjs` (register migration)
- `.env.example`
- `docs/DEPLOY-CHECKLIST.md`
- `src/tests/unit/components/TrackRecoveryForm.test.tsx`
- `src/tests/unit/track/trackPageSession.test.tsx`
- `src/tests/unit/actions/trackActions.test.ts` (remove stub tests)
- `todo.md` (tick SEC-1b when verified)

**Do not touch**
- `src/lib/razorpay.ts`, `.planning/`, existing migrations, checkout/order
  pricing, admin/rider auth.

---

## 13. Tasks

### Task 0 — Decisions and approvals (blocking)

- [ ] Approve `src/lib/auth.ts` change for TTL/iat.
- [ ] Choose provider + budget: MSG91 SMS default; Twilio/WhatsApp later.
- [ ] Confirm DLT entity/sender/template lead time.
- [ ] Decide: cancel/refund allowed from the 30-min recovery session?
      (Recommended: yes; the session is phone-verified and order-scoped.)
- [ ] Decide lookback: last 20 orders / 30 days (recommended).

### Task 1 — Migration and functions

- [ ] Write `20261031000002_recovery_otps.sql` (table, indexes, RLS,
      REVOKE, RPCs, grants).
- [ ] Apply to the test DB via `scripts/apply_migrations.mjs`; confirm
      `anon`/`authenticated` get zero rows and `service_role` works.
- [ ] Verify `issue` rate limits, one-pending-per-phone, and old-code
      invalidation with SQL assertions.

### Task 2 — Types and registration

- [ ] Append `recovery_otps` Row/Insert/Update to
      `src/types/database.types.ts`.
- [ ] Append the migration path to `scripts/apply_migrations.mjs`.

### Task 3 — OTP module (TDD)

- [ ] Write `recoveryOtp.test.ts` first: 6 digits, HMAC non-reversibility,
      wrong id/phone fails, missing/short secret throws, TTL/attempt helpers.
- [ ] Implement `src/lib/recoveryOtp.ts`; run targeted tests.

### Task 4 — Provider adapter

- [ ] Implement `src/lib/sms.ts` with MSG91; confirm current API from docs.
- [ ] Unit-test with a mocked `fetch`: payload contains E.164 + code, timeout
      fails closed, no logging of phone/code, unconfigured provider throws.

### Task 5 — Session TTL (approval)

- [ ] Add `ttlSeconds` + `setIssuedAt()` to `signCustomerSession`.
- [ ] Add a unit test asserting the default token is still 7 days and a
      30-minute token expires in ~1800s; existing customer-session tests stay
      green.

### Task 6 — Request action

- [ ] Implement `requestRecoveryOtp` per §9.1.
- [ ] Tests: flag off, invalid phone, success (RPC hash args, provider E.164,
      no code in response), phone/IP rate limits, provider failure, no
      `orders` query in any path.

### Task 7 — Verify action

- [ ] Implement `verifyRecoveryOtp` per §9.2.
- [ ] Tests: wrong code → failure RPC + no order query; expired/locked;
      consume race (false) → no order query; success → consume, order query
      only by phone, session `phoneVerified: true` + TTL, cookie options,
      summary-only response; no orders → no cookie; replay → invalid.

### Task 8 — UI

- [ ] Implement the flag-off static card and flag-on two-step form.
- [ ] Tests: no order data before verify; generic errors; resend cooldown;
      prefill; no auto-submit; flag-off has zero inputs.
- [ ] Update `trackPageSession.test.tsx` for the `enabled` prop.

### Task 9 — Remove the stub

- [ ] Delete `recoverOrdersByPhone` and its two unit tests; remove the now
      unused `isValidPhone` import from `trackActions.ts`.
- [ ] `rg` confirms no UI imports the old action.

### Task 10 — Integration evidence (real DB)

- [ ] `recovery-otp.test.ts` (DB-gated with an explicit skip reason): issue
      limits, expiry, one-pending, attempts/lockout, replay, double-consume,
      RLS denial, service-role success.
- [ ] Seed one order for a test phone; run request → capture code via the
      mocked sender → verify; assert the cookie claims and that only that
      phone's orders are in `orderIds`.
- [ ] Clean up all test rows; document any irreversible rows.

### Task 11 — Docs

- [ ] `.env.example` entries (§11).
- [ ] `docs/DEPLOY-CHECKLIST.md`: DLT, provider keys, flag, test SMS, monitor.
- [ ] `todo.md`: tick SEC-1b only after Tier 3 + integration + staging SMS.

### Task 12 — Verification and rollout

- [ ] Tier 1: `npm run lint` + `npx vitest run <touched unit files>`.
- [ ] Tier 2: `npm run build`.
- [ ] Tier 3: `npm run lint && npm run verify:static && npm run test && npm run build`.
- [ ] Integration: `npx vitest run src/tests/integration/recovery-otp.test.ts`
      with the test Supabase env (CI must fail if DB is expected but absent).
- [ ] Staging: real phone receives the code; wrong/expired/replay/resend;
      new-device recovery; cancel works from the 30-min session.
- [ ] Enable `RECOVERY_OTP_ENABLED=true` in staging first, then prod.
- [ ] Monitor request/verify counts, rate-limit hits, provider errors; no PII.

---

## 14. Verification gates

| Gate | Command | Pass condition |
|------|---------|----------------|
| G1 | `npm run lint` | 0 errors |
| G2 | `npx vitest run src/tests/unit/lib/recoveryOtp.test.ts src/tests/unit/actions/recoveryActions.test.ts src/tests/unit/components/TrackRecoveryForm.test.tsx src/tests/unit/track/trackPageSession.test.tsx` | green; includes VC-1, VC-2, VC-9, VC-10, VC-11 assertions |
| G3 | `npm run build` | passes |
| G4 | `npx vitest run src/tests/integration/recovery-otp.test.ts` (test DB) | green; includes VC-3…VC-8 and VC-12…VC-13; explicit skip only when DB truly unconfigured |
| G5 | `npm run lint && npm run verify:static && npm run test && npm run build` | green (Tier 3); VC assertions still green |
| G6 | Staging real-phone SMS | VC-15: code received within 60 s; wrong/expired/replay refused; cancel works; logs contain no phone/code/PII |

Evidence = command output + DB assertions + decoded cookie claims + staging SMS
result. A gate is green only when the corresponding §3A VC assertions actually
ran; a passing command without the VC assertion is not evidence.

---

## 15. Rollout and rollback

1. Merge migration + code with `RECOVERY_OTP_ENABLED=false`; `/track` keeps
   the current static card. Old pre-hotfix sessions still expire within 7 days.
2. Provider + DLT ready → set env in staging → enable → run G6.
3. Enable in prod after approval; monitor.
4. Rollback: set `RECOVERY_OTP_ENABLED=false` (static card returns; actions
   return unavailable). Keep the additive table; no destructive rollback.
5. Do not rotate `JWT_CUSTOMER_SECRET` as part of this change (it logs out
   every customer, including active orders).

---

## 16. Open decisions

- Provider and budget; DLT timeline.
- Approval for the `src/lib/auth.ts` TTL/iat change.
- Cancel/refund from the recovery session (recommended: yes).
- Lookback window (recommended: 20 orders / 30 days).
- E2E test sink: only if needed; server integration is the primary evidence.
  A test-only code endpoint is a backdoor risk and must carry the same guards
  as the admin E2E bypass (`E2E_MODE=true` AND `NODE_ENV !== 'production'` AND
  `E2E_ALLOWED=true`); prefer not to add it.

---

## 17. Done definition

- A caller with only a phone number cannot obtain order IDs, PII, or a session.
- The OTP flow passes the unit, integration, and staging gates above.
- The flag-off path keeps the shipped session-only behavior.
- `todo.md` SEC-1b is ticked only with evidence.
