# WhatsApp Order Recovery — Final Implementation Plan

Date: 2026-12-02. Status: final (supersedes the SMS/MSG91 design in
`docs/plans/2026-10-31-recovery-otp-PLAN.md`).

Scope: let a customer who changed device, cleared cookies, or passed the
7-day cookie window recover their order history and current order by proving
possession of their phone number with a **WhatsApp one-time code**. No SMS, no
accounts, no passwords, no email.

Two access paths must both stay locked:

1. **Cookie path (current):** the signed `customer_session` lists the orders
   this browser placed. No phone lookup is possible from it.
2. **WhatsApp recovery path (new):** a phone number alone never returns orders.
   A session is minted only after a one-time code is consumed.

---

## 1. Decisions (locked)

| Decision | Value |
|---|---|
| Delivery channel | WhatsApp Cloud API only (reuse existing credentials) |
| SMS | **Not used. No SMS fallback.** |
| Phone field visibility | Only when the customer cannot see orders |
| First screen in empty state | "Find my orders" button, not a phone input |
| Phone field | Revealed after the button tap; prefilled from `resto_customer_v1` when present |
| Code | 6 digits, 5-minute TTL, 3 attempts, one pending code per phone |
| Recovery session | Phone-verified, 30 minutes, scoped to that phone's recent orders |
| Order lookback | Last 20 orders / 30 days (configurable) |
| Cancel/refund from recovery session | Allowed (session is phone-verified and order-scoped) |
| Feature flag | `RECOVERY_OTP_ENABLED=false` until the template and staging test pass |
| Template | Meta **Authentication** category, copy-code button |
| Verification | Behavior-based VCs in §5A; `lint`/`build` are never evidence |

`src/lib/auth.ts` is approval-gated by `AGENTS.md`; the TTL/`iat` change in
§8 needs explicit approval. If refused, keep the existing 7-day helper and
mint recovery sessions with the default TTL; document the longer exposure.

---

## 2. User flow

```
Open /track
  └─ server reads signed customer_session
       ├─ valid session with phone      → redirect /track/{phone}        (unchanged)
       ├─ orders returned               → show order list (NO phone field)
       └─ no orders visible             → "No orders on this device"
                                           [ Find my orders ]            (button)
                                             └─ tap → phone input (prefilled if cached)
                                                  └─ "Send code on WhatsApp"
                                                       └─ 6-digit input
                                                            └─ verify → orders appear
```

Rules:

- If the order list is non-empty, the phone form is never rendered.
- If the list is empty, the customer sees a button first; the input appears
  only after the tap.
- The form never auto-submits and never auto-sends a message.
- The text next to the phone input states: "We'll send a 6-digit code on
  WhatsApp." Tapping send is the consent for that authentication message.

---

## 3. Current state (verified)

| Fact | Evidence |
|---|---|
| Session cookie is signed, HttpOnly, 7 days, holds up to 50 order IDs | `src/app/actions/orderActions.ts:645-666` |
| `/track` branches on session, not on the query result | `src/app/track/page.tsx:13-27` |
| Session order list returns `[]` when `orderIds` is empty | `src/app/actions/trackActions.ts:223-226` |
| Phone-only recovery is disabled | `src/app/actions/trackActions.ts:256-273` |
| Empty state shows a static card, no input | `src/components/track/TrackRecoveryForm.tsx` |
| Cross-device access today is only the 30-day `/t/{jwt}` link | `src/lib/trackingToken.ts:11-30` |
| WhatsApp sender already exists and is reusable | `src/lib/whatsapp.ts:118-230` |
| WhatsApp env vars exist | `.env.example:159-165` |

---

## 4. WhatsApp constraints (verified)

- OTPs sent over WhatsApp must use an **Authentication** template
  `[verified: https://developers.facebook.com/docs/whatsapp/business-management-api/authentication-templates]`.
- The body text is fixed (`<CODE> is your verification code.`). Custom text is
  not allowed; only a security disclaimer and an expiry warning (1–90 minutes)
  can be added `[verified: same docs]`.
- Buttons: copy-code, one-tap autofill, or zero-tap. Copy-code works on both
  Android and iOS, so it is the default `[verified: same docs]`.
- A magic link instead of a code is **not** part of the authentication
  template contract `[verified: same docs]`.
- Authentication messages are billed **per delivered message**, and India is a
  separately priced market `[verified: https://developers.facebook.com/docs/whatsapp/pricing]`.
- Confirm the recipient number is on WhatsApp before sending; delivery to a
  non-WhatsApp number fails `[verified: same authentication docs]`.

Consequence: if the number has no WhatsApp account, recovery is impossible in
this design. The UI must say "Couldn't send a WhatsApp code to this number.
Please call the restaurant." No SMS fallback.

---

## 5. Security invariants (acceptance)

1. A phone number alone never returns order IDs, PII, or a session.
2. No session is minted until an OTP row is atomically consumed.
3. Code: 6 digits, single-use, 5-minute TTL, 3 wrong attempts max.
4. Only an HMAC-SHA256 hash is stored; plaintext exists only in the provider
   request and the customer's WhatsApp chat. Never log phone, code, or hash.
5. Rate limits are DB-backed: 3 requests / 15 min per phone, 10 requests /
   hour per IP. Resend cooldown is 60 seconds in the UI.
6. Responses never reveal whether a phone has orders or whether a code was
   sent.
7. Recovery session: `phoneVerified: true`, `phone` = proven local number,
   `orderIds` = only that phone's recent orders, TTL 30 minutes.
8. WhatsApp failure fails closed: no session, no order query, generic error.
9. `recovery_otps` is service-role only (RLS enabled, no policies, REVOKE
   anon/authenticated).
10. Replay, expiry, wrong code, race (double consume), and enumeration tests
    are part of the suite.
11. The disabled `recoverOrdersByPhone` stub is deleted; no dead public action
    remains.
12. The cookie path keeps working exactly as shipped: signed, HttpOnly,
    order-ID-scoped, no phone-only lookup.

---

## 5A. Behavior verification criteria (VC)

Rule: `lint`, `build`, and "the suite is green" are hygiene, **not** behavior
evidence. Every VC below must be proven by a test that asserts the observable
behavior, or by explicit staging evidence where marked. A gate is green only
if its mapped VCs ran and asserted.

### 5A.1 Cookie / current session path

| ID | Real-world scenario | Evidence (test → assertion) | Pass condition |
|---|---|---|---|
| **VC-S1** | Same phone, valid cookie: customer opens `/track` | Component/Playwright: seed a valid `customer_session` with order IDs; assert the order card renders **and** `queryByRole('textbox')` / tel input is absent | Orders visible, no phone form |
| **VC-S2** | Cookie has IDs but the orders were deleted | Integration: seed session IDs, delete the order rows, load `/track`; assert "No orders on this device" + `[ Find my orders ]`; no blank list | Empty state with recovery entry |
| **VC-S3** | New device / cleared cookie / private mode | Playwright fresh context (no cookies, no storage): assert no order data in HTML, no phone input before tap; click `[ Find my orders ]`; assert the input appears | Button first, input only after tap |
| **VC-S4** | One session must not read another customer's order | Unit/integration: `getOrderById` for an ID not in the signed `orderIds` → `not_found`; recovery session for phone A cannot read phone B's order | Zero cross-order leakage |
| **VC-S5** | Cookie hardening is not silently weakened | Unit: assert `cookies().set` payload is `httpOnly`, `secure`, `sameSite: 'lax'`, `path: '/'`, default `maxAge` = 604800 (and 1800 for recovery) | Exact cookie attributes |
| **VC-S6** | No phone-only backdoor remains | `rg "recoverOrdersByPhone" src` returns no code; a phone-only action call returns unavailable and never queries `orders` | Stub gone, no phone-only path |
| **VC-S7** | Flag off changes nothing | Component: `enabled={false}` renders the static card with **zero** inputs/buttons tied to the form | Shipped behavior restored |

### 5A.2 WhatsApp recovery session path

| ID | Real-world scenario | Evidence (test → assertion) | Pass condition |
|---|---|---|---|
| **VC-W1** | Attacker knows only a phone number | Unit: spy on Supabase; request path never targets `orders`, never writes a cookie, never calls `signCustomerSession`; response has no order data | No data/session from a phone alone |
| **VC-W2** | WhatsApp message is built correctly | Unit with mocked `fetch`: URL contains the phone number ID; body uses `WHATSAPP_OTP_TEMPLATE_NAME`, one body parameter equal to the code, `to` is E.164; no retry fired | Correct template + recipient |
| **VC-W3** | Wrong code and brute force | Integration: wrong code → `attempts=1`, `consumed_at IS NULL`, no session, no order query; after 3 → locked; correct code after lock refused; all errors generic | 3 attempts max, no leak |
| **VC-W4** | Correct code on a new device | Integration: capture the code via a fake sender; verify; assert `consumed_at` set, cookie set, JWT claims `phoneVerified: true`, `phone` = the proven local number, `orderIds` = only that phone's recent orders, `exp - iat` ≈ 1800 | Phone-bound, order-scoped, 30-min session |
| **VC-W5** | Replaying the same code | Integration: verify once, verify again with the same code → failure; `consumed_at` unchanged; one session only | One-time use |
| **VC-W6** | Code expiry is enforced by the DB clock | Integration: SQL-set `expires_at = now() - 1s`; verify the correct code → generic failure; no session/order query | Expired codes unusable |
| **VC-W7** | Two parallel correct verifies | Integration: `Promise.all([verify, verify])`; exactly one success; exactly one `consumed_at`; one session | Exactly one winner |
| **VC-W8** | Request flood per phone and per IP | Integration: 3 requests in 15 min succeed; 4th is blocked without a provider call. 10 rows for one IP in an hour; 11th blocked. Assert row counts | DB-backed limits hold |
| **VC-W9** | Enumeration: does this phone have orders? | Unit/integration: request for "phone with order" and "no order" returns the same shape; verify without a pending row returns the same generic error | No order-existence oracle |
| **VC-W10** | WhatsApp outage / number has no WhatsApp | Unit: provider throws or returns 4xx; request returns generic error, no session, no order query, row unconsumed. Integration: provider timeout path | Fail closed, no SMS fallback |
| **VC-W11** | Code/PII leaks in logs or responses | Unit: `code_hash` matches `^[0-9a-f]{64}$`; logger never receives code/phone; action result has no code; sender receives E.164 + code only | No plaintext at rest/logs/responses |
| **VC-W12** | Direct client access to OTP table | Integration: anon/publishable key `select` and `insert` on `recovery_otps` are denied or return zero rows; service role works | Service-role only |
| **VC-W13** | Recovery session can cancel its own order, not another's | Integration: within the cancel window, cancel succeeds for an own order; another phone's order is untouched; `customerSessionAllowsOrder` enforces both | Scoped cancel works |
| **VC-W14** | Template contract matches Meta rules | Manual/approval evidence: Authentication category, fixed body, one code parameter, copy-code button, no custom text or link | Template approved as specified |
| **VC-W15** | No SMS remains | `rg -i "sms|msg91|dlt" src .env.example docs/WHATSAPP-SETUP.md` returns nothing in the feature path; no new dependency | WhatsApp-only |
| **VC-W16** | Real phone in staging | Manual: request a code to a real handset; wrong/expired/replay/resend; new-device recovery; cancel; inspect logs | Code arrives; negatives refused; no PII |

### 5A.3 Evidence rules

- Auth/order/session behavior must assert outputs, DB rows, or decoded cookie
  claims — `toHaveBeenCalled` alone is insufficient.
- DB-backed VCs (W3–W8, W12–W13, S2, S4) run against the real test Supabase
  with an explicit skip reason; CI fails when the DB is expected but absent.
- Use fake timers only for pure helpers; expiry/rate windows use DB `now()`.
- E2E is only for the critical new-device journey (VC-S3 + VC-W4); lower tiers
  carry the rest.
- Every VC maps to a gate in §11; a passing command without its VC assertion
  is not evidence.

---

## 6. Data model

New migration: `supabase/migrations/20261202000000_recovery_otps.sql`
(additive, restaurant-neutral).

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

`id` is generated in the app (`crypto.randomUUID()`) so the HMAC can bind to
it before insert. The partial unique index allows at most one pending code per
phone.

RPCs (all `SECURITY DEFINER`, service-role only):

- `issue_recovery_otp(p_id, p_phone_local, p_phone_e164, p_code_hash,
  p_request_ip, p_ttl_seconds) returns text`
  - `pg_advisory_xact_lock(hashtext(p_phone_local))`.
  - Phone limit: 3 rows in the last 15 minutes → `phone_rate_limited`.
  - IP limit: 10 rows in the last hour → `ip_rate_limited`.
  - Mark the previous pending row consumed, then insert.
  - `expires_at = now() + make_interval(secs => p_ttl_seconds)`.
- `get_pending_recovery_otp(p_phone_local)` returns the latest unconsumed row.
- `record_recovery_otp_failure(p_id)` increments attempts; sets `consumed_at`
  when the max is reached; conditional on `consumed_at IS NULL`.
- `consume_recovery_otp(p_id) returns boolean`:
  `UPDATE ... SET consumed_at = now() WHERE id = ? AND consumed_at IS NULL
  AND expires_at > now()`.

Revoke execute from `PUBLIC, anon, authenticated`; grant to `service_role`.
The DB clock is authoritative for expiry and rate windows.

Add `recovery_otps` Row/Insert/Update blocks to
`src/types/database.types.ts` (hand-append; do not regenerate) and register
the migration in `scripts/apply_migrations.mjs`.

---

## 7. Modules

### 7.1 `src/lib/recoveryOtp.ts`

Dedicated `RECOVERY_OTP_SECRET` (32+ chars). Never reuse `JWT_SECRET` or
`PICKUP_OTP_SECRET`.

- `generateRecoveryOtp(length = 6)`
- `hashRecoveryOtp(id, phoneLocal, code)` — HMAC-SHA256 over
  `${id}:${phoneLocal}:${code}`; hex digest.
- `recoveryOtpMatches(...)` — `timingSafeEqual`.
- TTL/attempt/session constants from env.

Unit tests: 6 digits; hash is not the code; wrong id/phone fails; missing or
short secret throws; helpers respect TTL/attempts.

### 7.2 `src/lib/whatsapp.ts` — add `sendWhatsAppOtp`

Extend the existing module; do not create a new abstraction.

```ts
export async function sendWhatsAppOtp(
  phoneE164: string,
  code: string
): Promise<SendWhatsAppResult>
```

- Calls `sendWhatsAppTemplate` with:
  - `templateName = WHATSAPP_OTP_TEMPLATE_NAME`
  - `templateLang = WHATSAPP_OTP_TEMPLATE_LANG || 'en'`
  - `parameters = [code]`
- Reuses `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`,
  `WHATSAPP_GRAPH_VERSION`, `WHATSAPP_API_BASE_URL`.
- **No automatic retry** (a retry can double-send); the user may resend after
  the cooldown.
- 429/5xx → `retryable` but treated as failure by the action; 4xx (including
  invalid recipient) → `terminal`, generic error to the user.
- Never log the phone or code.

The Authentication template is created in WhatsApp Manager with:

- Category: **Authentication**
- Code parameter: `{{1}}`
- Expiry notice: 5 minutes
- Optional security disclaimer
- Button: **Copy code**
- No custom body text

### 7.3 `src/lib/phone.ts` (or `validation.ts`)

`normalizePhone(input: unknown): string | null` accepts `+91XXXXXXXXXX`,
`91XXXXXXXXXX`, `0XXXXXXXXXX`, spaces/dashes, and returns the canonical
10-digit local form used by `orders.customer_phone`. `isValidPhone` stays
unchanged.

E.164 for the provider: `+${RECOVERY_PHONE_COUNTRY_CODE}${local}`, default `91`.

### 7.4 `src/app/actions/recoveryActions.ts`

New `'use server'` module.

`requestRecoveryOtp(phoneInput: string): Promise<{ success: boolean; error?: string }>`

1. Flag off → `{ success: false, error: 'Recovery is unavailable' }`.
2. Normalize/validate phone; invalid → `Invalid phone`. Never query orders.
3. Client IP via `getClientIp()`.
4. Generate `id`, `code`, `hash`.
5. `issue_recovery_otp`; non-`ok` → `Too many attempts. Try again later.`
6. `sendWhatsAppOtp`; failure → `Couldn't send a WhatsApp code. Try again or
   call the restaurant.` The row is left unconsumed; no session.
7. Success → `{ success: true }`. No code or order data in the response.

`verifyRecoveryOtp(phoneInput: string, code: string): Promise<{ success: boolean; data?: OrderSummary[]; error?: string }>`

1. Flag off → unavailable.
2. Normalize phone; require `/^\d{6}$/`.
3. `get_pending_recovery_otp`; missing/expired/max attempts → generic
   `Invalid or expired code.`
4. `recoveryOtpMatches`; mismatch → `record_recovery_otp_failure` then the
   same generic error.
5. `consume_recovery_otp` must return `true`; `false` (race/replay) → generic.
6. Only now query `orders` by `customer_phone = phoneLocal`, recent first,
   limit 20, within the lookback window (default 30 days). Select summary
   fields only.
7. No orders → `{ success: true, data: [] }`; no session.
8. Mint `signCustomerSession(phoneLocal, orderIds, true, sessionTtlSeconds)`
   and set `customer_session` with `httpOnly`, `secure`, `sameSite: 'lax'`,
   `maxAge: sessionTtlSeconds`, `path: '/'`. Return summaries.

### 7.5 UI — `src/components/track/TrackRecoveryForm.tsx`

Props: `{ enabled: boolean; suggestedPhone?: string }`.

- **Flag off:** current static guidance card; zero inputs.
- **Flag on, idle:** "Can't see your order?" + `[ Find my orders ]` button.
- **Phone step:** tel input (prefilled from `readCustomerCache()?.phone`),
  notice "We'll send a 6-digit code on WhatsApp", send button.
- **Code step:** 6-digit `inputMode="numeric"`, `autoComplete="one-time-code"`,
  `maxLength={6}`, verify button, resend disabled for 60 seconds.
- **Success:** `router.refresh()`.
- **Empty result:** "No orders found for this number."
- All failures use generic copy; no order data before verification.
- No auto-submit and no auto-send.

### 7.6 `/track` page — empty-state logic fix

`src/app/track/page.tsx` must decide on the **orders actually returned**, not
only on `orderIds.length`:

1. Valid session with `phone` → redirect `/track/{phone}` (unchanged).
2. `getRecentOrdersForSession()` returns orders → render the list; no form.
3. Otherwise → static empty state + `TrackRecoveryForm`.

This fixes the case where the cookie exists but all its orders were deleted:
the customer currently sees an empty list with no recovery option.

`src/app/track/[phone]/page.tsx` stays as is.

### 7.7 Remove the stub

Delete `recoverOrdersByPhone` from `src/app/actions/trackActions.ts` and its
two stub tests. Remove the now-unused `isValidPhone` import if nothing else
uses it. `rg` must show no UI imports the old action.

### 7.8 Session helper

Add a backward-compatible TTL parameter and `setIssuedAt()` to
`signCustomerSession` in `src/lib/auth.ts` (approval-gated):

```ts
export async function signCustomerSession(
  phone: string,
  orderIds: string[],
  phoneVerified = false,
  ttlSeconds = 60 * 60 * 24 * 7
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  // same claims + setIssuedAt(now) + setExpirationTime(now + ttlSeconds)
}
```

Default stays 7 days; `createOrder` callers are unchanged; existing tokens
without `iat` still verify.

---

## 8. Env and docs

Add to `.env.example` (server-only unless noted):

```dotenv
# Verified order recovery via WhatsApp. Keep false until the template is approved.
RECOVERY_OTP_ENABLED=false
RECOVERY_OTP_SECRET=
RECOVERY_OTP_TTL_SECONDS=300
RECOVERY_OTP_MAX_ATTEMPTS=3
RECOVERY_OTP_RESEND_COOLDOWN_SECONDS=60
RECOVERY_SESSION_TTL_SECONDS=1800
RECOVERY_PHONE_COUNTRY_CODE=91

# Meta Authentication template (reuses WHATSAPP_PHONE_NUMBER_ID / ACCESS_TOKEN)
WHATSAPP_OTP_TEMPLATE_NAME=
WHATSAPP_OTP_TEMPLATE_LANG=en
```

No `SMS_PROVIDER`, `MSG91_*`, or DLT variables.

Update `docs/WHATSAPP-SETUP.md` with the Authentication template steps and the
per-message billing note. Update `docs/DEPLOY-CHECKLIST.md` with the flag,
secret, template approval, and staging test. `RECOVERY_OTP_SECRET` must be
32+ random bytes and unique per deployment.

---

## 9. File map

**Create**

- `supabase/migrations/20261202000000_recovery_otps.sql`
- `src/lib/recoveryOtp.ts`
- `src/lib/phone.ts` (if not added to `validation.ts`)
- `src/app/actions/recoveryActions.ts`
- `src/tests/unit/lib/recoveryOtp.test.ts`
- `src/tests/unit/actions/recoveryActions.test.ts`
- `src/tests/integration/recovery-otp.test.ts`
- `src/tests/unit/components/TrackRecoveryForm.test.tsx`

**Modify**

- `src/lib/whatsapp.ts` (add `sendWhatsAppOtp`)
- `src/lib/auth.ts` (TTL/`iat`; approval gate)
- `src/components/track/TrackRecoveryForm.tsx`
- `src/app/track/page.tsx`
- `src/app/actions/trackActions.ts` (remove stub)
- `src/types/database.types.ts`
- `scripts/apply_migrations.mjs`
- `scripts/check-static-gates.mjs` (no-stub / no-SMS gates)
- `.env.example`
- `docs/WHATSAPP-SETUP.md`
- `docs/DEPLOY-CHECKLIST.md`
- `src/tests/unit/track/trackPageSession.test.tsx`
- `src/tests/unit/actions/trackActions.test.ts` (remove stub tests)
- `src/tests/unit/components/checkoutConsent.test.tsx` only if session claims
  change shape (they should not)

**Do not touch**

- `src/lib/razorpay.ts`, `.planning/`, applied migrations, checkout/pricing,
  admin/rider auth.

---

## 10. Tasks

### Task 0 — Decisions and approvals (blocking)

- [ ] Approve the `src/lib/auth.ts` `iat`/TTL change.
- [ ] Approve the WhatsApp Authentication template and confirm its approval
      lead time.
- [ ] Confirm lookback (20 orders / 30 days) and cancel-from-recovery (yes).
- [ ] Decide whether the 7-day cookie stays 7 days or becomes configurable.

### Task 1 — Migration and RPCs

- [ ] Write the table, indexes, RLS, REVOKE, four RPCs, grants.
- [ ] Apply to the test DB; confirm `anon`/`authenticated` get zero rows and
      `service_role` works.
- [ ] Assert rate limits, one-pending-per-phone, and old-code invalidation.

### Task 2 — Types and registration

- [ ] Append `recovery_otps` types; register the migration.

### Task 3 — OTP module (TDD)

- [ ] Tests first, then `recoveryOtp.ts`.
- [ ] `npm run lint` + targeted vitest.

### Task 4 — WhatsApp OTP sender

- [ ] Add `sendWhatsAppOtp`; unit-test with a mocked `fetch`:
      E.164 + code payload, template name override, timeout/4xx fail closed,
      no phone/code in logs, no retry.
- [ ] Confirm the Authentication template preview with one sample code.

### Task 5 — Session helper

- [ ] Add `ttlSeconds` + `setIssuedAt()`.
- [ ] Test: default is still 7 days; a 1800s token expires in ~1800s; existing
      customer-session tests stay green (VC-S5).

### Task 6 — Request action

- [ ] Implement per §7.4.
- [ ] Tests: flag off, invalid phone, success without code leakage, phone/IP
      limits, WhatsApp failure, no `orders` query on any request path
      (VC-W1, W2, W9, W10, W11).

### Task 7 — Verify action

- [ ] Implement per §7.4.
- [ ] Tests: wrong code → failure RPC + no order query; expired/locked;
      consume race; success → consume, phone-scoped query, session claims and
      TTL, cookie options, summary-only response; no orders → no cookie;
      replay refused (VC-W3, W4, W5, W6, W7, W13).

### Task 8 — UI

- [ ] Button-first form, phone step, code step, resend cooldown, prefill,
      no auto-submit, no auto-send.
- [ ] Tests: no order data before verify; generic errors; flag off has zero
      inputs; form hidden when orders exist (VC-S1, S3, S7).

### Task 9 — `/track` branch fix

- [ ] Decide on returned orders, not `orderIds.length`.
- [ ] Test: session with order IDs but zero rows → empty state + form
      (VC-S2).
- [ ] Test: non-empty orders → no form (VC-S1).

### Task 10 — Remove the stub and add static gates

- [ ] Delete `recoverOrdersByPhone` and its tests; `rg` clean (VC-S6).
- [ ] Add `scripts/check-static-gates.mjs` assertions: no `recoverOrdersByPhone`
      in `src`, and no `sms|msg91|dlt` in the recovery feature path or
      `.env.example` (VC-S6, W15).

### Task 11 — Integration evidence (real DB)

- [ ] DB-gated suite: issue limits, expiry, one-pending, lockout, replay,
      double-consume, RLS denial, service-role success (VC-W8, W12).
- [ ] Seed one order for a test phone; request → capture code via the mocked
      sender → verify; assert cookie claims and phone-scoped `orderIds`
      (VC-W4, W5, W6, W7, W13).
- [ ] Clean up all test rows; document irreversible rows.

### Task 12 — Docs and rollout

- [ ] `.env.example`, WhatsApp setup, deploy checklist.
- [ ] Tier 1/2/3 gates; integration; staging real WhatsApp.
- [ ] Enable in staging, then prod.

---

## 11. Verification gates

Commands are hygiene. A gate is green only when its mapped VCs (§5A) actually
ran and asserted behavior. A passing command with none of its VCs is a red
gate.

| Gate | Command | Required VCs | Pass condition |
|---|---|---|---|
| G1 | `npm run lint` | — | 0 errors (hygiene only; never evidence) |
| G2 | `npx vitest run src/tests/unit/lib/recoveryOtp.test.ts src/tests/unit/actions/recoveryActions.test.ts src/tests/unit/components/TrackRecoveryForm.test.tsx src/tests/unit/track/trackPageSession.test.tsx src/tests/unit/actions/trackActions.test.ts src/tests/unit/actions/task3-customer-session.test.ts` | S1, S3, S5, S7, W1, W2, W9, W10, W11 | green with the listed negative-path assertions |
| G3 | `npm run build` | — | passes (hygiene only) |
| G4 | `npx vitest run src/tests/integration/recovery-otp.test.ts` (test DB) | S2, S4, W3, W4, W5, W6, W7, W8, W12, W13 | green; explicit skip only when the DB is truly unconfigured |
| G5 | `npm run lint && npm run verify:static && npm run test && npm run build` | S6, W15 + all unit VCs still green | green (Tier 3); `verify:static` must include the no-stub/no-SMS checks |
| G6 | Staging real WhatsApp | W14, W16 + repeat S3/W4 on a real phone | code arrives; wrong/expired/replay refused; new-device recovery works; cancel works; logs contain no phone/code/PII |

No "done" claim without G2, G4, and G6 output. G1/G3 alone prove nothing about
behavior.

---

## 12. Rollout and rollback

1. Merge migration + code with `RECOVERY_OTP_ENABLED=false`. `/track` keeps
   today's behavior; the only visible change is the button-first empty state
   (flag off shows the static card).
2. Template approved + credentials present → set env in staging → enable →
   run G6.
3. Enable in prod after approval; monitor request/verify counts, rate-limit
   hits, and WhatsApp errors. No PII in logs.
4. Rollback: set `RECOVERY_OTP_ENABLED=false`. The static card returns and
   actions report unavailable. The additive table stays; no destructive
   rollback.
5. Do not rotate `JWT_CUSTOMER_SECRET`; it logs out every customer.

---

## 13. Open decisions

- WhatsApp template approval lead time `[unverified]`.
- Whether the 7-day cookie TTL changes (default: keep 7 days).
- Whether to show a "Find my orders" link even when orders are visible
  (default: no, to keep the empty-state-only rule).
- E2E test sink: not needed; server integration plus staging is the evidence.

---

## 14. Done definition

- A caller with only a phone number cannot obtain order IDs, PII, or a session
  (VC-W1, W9).
- The WhatsApp OTP flow passes the unit, integration, and staging gates, with
  the §5A VCs actually asserted (not just lint/build).
- The cookie path is unchanged and still cannot query by phone (VC-S1–S7).
- The phone field appears only when no orders are visible (VC-S1, S2, S3).
- No SMS code, env var, dependency, or provider remains (VC-W15).
- `todo.md` SEC-1b is ticked only with VC evidence.
