# Restaurant Onboarding Intake (One Restaurant = One Clone)

Fill this form **once per restaurant** before running the clone pipeline. It is the
single source of truth for the operator and the person doing the clone; the actual
sequence lives in [CLONE-ONBOARDING.md](./CLONE-ONBOARDING.md), and license
creation/renewal lives in [license-ops.md](./license-ops.md).

One clone = one restaurant = one Supabase project + one deployment. Never reuse a
project, deploy origin, or `NEXT_PUBLIC_RESTO_ID` across restaurants.

## How to use this form

- Replace every `<PLACEHOLDER>`; leave nothing blank unless marked optional.
- Do **not** type secrets into this file if it will be committed. Copy the blank
  form, fill it in a private location, and store secrets only where the "Where it
  goes" column says.
- "Value" below is intentionally blank/placeholder — this file is a template and
  never contains a real restaurant's data.

### Handling legend

| Tag | Meaning |
|-----|---------|
| `NON-SECRET` | Safe in docs/config that may be shared. |
| `PII` | Personal data (phone, email, UPI). Share only with the operator and owner; not a key, but not public. |
| `SECRET` | A credential. Never in a tracked file, never in a doc, never in an evidence screenshot. Env var, host secret manager, or operator shell only. |

**Secrets never belong in tracked files.** Anything tagged `SECRET` in the table
below is written to the clone's untracked `.env` / host env / operator secret
store — never to `docs/`, `supabase/migrations/`, tests, screenshots, or commit
messages.

## 1. Identity

| Field | Value | Validation | Tag / where it goes |
|-------|-------|------------|---------------------|
| Slug (`<RESTO-SLUG>`) | `<RESTO-SLUG>` | `^[a-z0-9-]{3,40}$`; choose once | NON-SECRET — `NEXT_PUBLIC_RESTO_ID`, package/clone path, central `restaurant_id` |
| Display name (`<RESTO-NAME>`) | `<RESTO-NAME>` | required, non-empty; no template defaults | NON-SECRET — env, Android label, Electron `productName` |
| Tagline | `<TAGLINE>` | required by `/setup` | NON-SECRET — `NEXT_PUBLIC_RESTO_*` |
| City | `<CITY>` | required by `/setup` | NON-SECRET — `NEXT_PUBLIC_RESTO_*` |

`<RESTO-SLUG>` is immutable after go-live: it is the clone directory/package
identity, the central license key, and the tenant key.

## 2. Contact

| Field | Value | Validation | Tag / where it goes |
|-------|-------|------------|---------------------|
| Owner phone (`<RESTO-PHONE>`) | `<+CCXXXXXXXXXX>` | `+` followed by 10-15 digits (`^\+\d{10,15}$`) | PII — env and central row |
| Owner email | `<OWNER-EMAIL>` | `user@domain.tld` | PII — `/setup` metadata; not a runtime env var |
| Address | `<FULL-ADDRESS>` | required, non-empty | NON-SECRET — `/setup` metadata |
| Renewal WhatsApp (owner contact) | `<WHATSAPP-NUMBER>` | `+` followed by 10-15 digits (same rule as phone) | PII — operator tracker only; not the CTA destination (see section 6) |
| Renewal UPI (owner contact) | `<UPI-ID>` | Free text, operator-verified with the owner; **no price decision here** | PII — operator tracker only; not the CTA destination (see section 6) |

These are the owner's renewal contact details for the operator. The in-app
renewal CTAs do **not** read them; they use the platform-level
`NEXT_PUBLIC_RENEWAL_UPI` and `NEXT_PUBLIC_PLATFORM_WHATSAPP` (section 6).

Renewal channels are recorded so the operator can request payment manually. Plan
price and renewal date are operator business decisions, not intake fields; see
[license-ops.md](./license-ops.md) ("Mark paid", "Extend expiry").

## 3. Location and delivery

| Field | Value | Validation | Tag / where it goes |
|-------|-------|------------|---------------------|
| Latitude (`<RESTO-LAT>`) | `<RESTO-LAT>` | -90..90, not 0/0 | NON-SECRET — `NEXT_PUBLIC_RESTO_LAT`, `app_settings` |
| Longitude (`<RESTO-LNG>`) | `<RESTO-LNG>` | -180..180, not 0/0 | NON-SECRET — `NEXT_PUBLIC_RESTO_LNG`, `app_settings` |
| Delivery radius (`<RADIUS-KM>`) | `<RADIUS-KM>` | 1-50 | NON-SECRET — delivery distance guard, `/setup` `radiusKm` |

Coordinates must come from the actual storefront pin. `0,0` is rejected by
onboarding validation. Both a server and a browser Google Maps key are required
by onboarding validation (see section 6).

## 4. Plan and trial

| Field | Value | Validation | Tag / where it goes |
|-------|-------|------------|---------------------|
| Trial days (`<TRIAL-DAYS>`) | `<TRIAL-DAYS>` | 1-90 | NON-SECRET — initial `plan_expiry` |
| Plan id (`<PLAN-ID>`) | `<PLAN-ID>` — **operator-assigned** | One of `starter`, `growth`, `pro`, `enterprise` | NON-SECRET — central license row |
| Initial `plan_expiry` | `<YYYY-MM-DD>` | Real date, end of day IST | NON-SECRET — central license row |

There is **no price decision on this form**. Trial is just the initial
`plan_expiry` derived from `trialDays`; renewal moves it forward manually.
Included orders and overage rate are operator-assigned in the central row per
[license-ops.md](./license-ops.md). Never leave `plan_expiry` missing or
unparseable: an expired row gets a 3-day grace, then locks, and a missing date
evaluates as fail-open/free.

`/setup` provisioning seeds the **Starter** plan defaults (local and central
rows); `OnboardingInput` has no plan field. Apply the operator-assigned
`<PLAN-ID>` after provisioning with the
[license-ops.md](./license-ops.md) "Change plan" procedure, otherwise the clone
stays on Starter.

## 5. Storefront configuration

| Field | Value | Validation | Tag / where it goes |
|-------|-------|------------|---------------------|
| Online payments enabled? | `Y` / `N` | — | NON-SECRET — leave Razorpay env empty for a COD-only launch |
| Menu source | sample seed (`supabase/seed.sql`) / `/setup` draft / real menu import | — | NON-SECRET — starter menu or imported menu |
| Deploy URL (`<DEPLOY-URL>`) | `<https://...>` | `https://` if provided; optional at clone time, required before APK/desktop | NON-SECRET — `NEXT_PUBLIC_ALLOWED_ORIGINS`, `CAPACITOR_SERVER_URL`, `NEXT_PUBLIC_CAPACITOR_SERVER_URL`, `ELECTRON_SERVER_URL` |
| Clone Supabase project ref | `<PROJECT-REF>` | — | NON-SECRET |
| Clone Supabase URL (`<SUPABASE-URL>`) | `<https://<PROJECT-REF>.supabase.co>` | `https://<PROJECT-REF>.supabase.co` (`^[a-z0-9_-]+\.supabase\.co$`) | NON-SECRET — `NEXT_PUBLIC_SUPABASE_URL` |

Online-payments `Y` means a small Razorpay test transaction and webhook check are
required before taking real online orders; `N` means COD-only and Razorpay values
stay empty.

## 6. Credentials and secret handling

Fill the "Value" column **only** in the private copy of this form, or hand the
values directly to the operator. Not every row is a credential: the Supabase URL,
publishable/anon keys, and license URL/anon key are public-read. The
service-role/secret keys, `JWT_SECRET`, `CRON_SECRET`, `SETUP_TOKEN`, the
Razorpay secret/webhook secrets, and the admin password are true secrets. Either
way, none of these values belongs in a tracked file.

| Field | Value | Validation | Where it goes (never tracked) |
|-------|-------|------------|-------------------------------|
| Clone Supabase publishable key | `<PUBLISHABLE-KEY>` | `sb_publishable_...` or anon JWT | Clone `.env` as `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` |
| Clone Supabase secret key | `<SECRET-KEY>` | `sb_secret_...` or service_role JWT | Clone `.env` / host env as `SUPABASE_SECRET_KEY`; never in client code |
| Admin password (`ADMIN_PASSWORD`) | generated or supplied | 8+ chars; clone script generates one if omitted | Clone `.env` / host env only; deliver to owner out-of-band |
| License URL (`<LICENSE-URL>`) | `<https://<CENTRAL-REF>.supabase.co>` | central project, **not** the clone | Clone `.env` as `NEXT_PUBLIC_LICENSE_URL` |
| License anon key (`<LICENSE-ANON-KEY>`) | `<LICENSE-ANON-KEY>` | central project anon/publishable key | Clone `.env` as `NEXT_PUBLIC_LICENSE_ANON_KEY` |
| Central service key | `<CENTRAL-SUPABASE-SERVICE-ROLE-KEY>` | central project service role | Operator secret store / shell session only, for `/setup` and license ops. **Never** in a clone runtime env; the clone script clears it |
| Renewal UPI destination (platform) | `<PLATFORM-RENEWAL-UPI>` | Platform-level renewal destination; not the owner's personal UPI | Clone host env as `NEXT_PUBLIC_RENEWAL_UPI`; never tracked |
| Platform WhatsApp destination | `<PLATFORM-WHATSAPP-NUMBER>` | Platform-level support/renewal number (`https://wa.me/<number>` form); not the owner's personal phone | Clone host env as `NEXT_PUBLIC_PLATFORM_WHATSAPP`; never tracked |
| Maps server key | `<MAPS-SERVER-KEY>` | required by onboarding validation | Clone `.env` / host env |
| Maps browser key | `<MAPS-BROWSER-KEY>` | required by onboarding validation | Clone `.env` as `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` |
| Razorpay key id | `<RAZORPAY-KEY-ID>` | only when online payments = `Y` | Admin → Settings → Payments (preferred) or env |
| Razorpay key secret | `<RAZORPAY-KEY-SECRET>` | only when online payments = `Y` | Admin → Settings → Payments (preferred) or env; never in client code |
| Razorpay webhook secret | `<RAZORPAY-WEBHOOK-SECRET>` | only when online payments = `Y` | Host env / Admin settings |
| `JWT_SECRET` | generated by clone script | — | Clone `.env` / host env |
| `CRON_SECRET` | generated by clone script | — | Clone `.env` / host env; must match the host's cron config |
| `SETUP_TOKEN` | operator-chosen | non-default; unset disables `/setup` | Template/operator `.env` only for the local `/setup` run; the clone script clears it |

Notes:

- The publishable/anon keys are public-read by design; the **secret/service-role**
  keys are not. Still keep every key out of tracked files.
- `CENTRAL_SUPABASE_SERVICE_ROLE_KEY` is onboarding/ops only. Never ship it to a
  clone host.
- If an admin password is generated, capture it once when the clone script prints
  it and hand it over securely. Rotation: `npm run reset-password -- <RESTO-SLUG>`
  (refuses when the slug does not match `NEXT_PUBLIC_RESTO_ID`).
- Rotate keys per [DEPLOY-CHECKLIST.md](./DEPLOY-CHECKLIST.md) → "Secret rotation".

## 7. Validation rules (copied from CLONE-ONBOARDING.md)

`/setup` validation (`src/types/onboarding.ts`) is the source for these
constraints. `npm run verify:clone` re-checks only a subset: required env keys,
slug shape, lat/lng ranges, password length, Supabase URL/key shapes, and
template defaults under `STRICT_CLONE_CHECK`. It does not validate phone, email,
radius, trial days, or the Maps keys. Do not invent new ones.

| Input | Rule |
|-------|------|
| `<RESTO-SLUG>` | `^[a-z0-9-]{3,40}$`; choose once |
| `<RESTO-NAME>` | required, non-empty; no template defaults |
| tagline, city | required by `/setup` |
| address | required, non-empty |
| email | `user@domain.tld` |
| `<RESTO-PHONE>` | `+` followed by 10-15 digits |
| `<RESTO-LAT>` | -90..90 |
| `<RESTO-LNG>` | -180..180 |
| coordinates together | not `0,0` |
| `<RADIUS-KM>` | 1-50 |
| `<TRIAL-DAYS>` | 1-90 |
| `ADMIN_PASSWORD` | 8+ chars (clone script generates one if omitted) |
| `<SUPABASE-URL>` | `https://<PROJECT-REF>.supabase.co` |
| publishable key | `sb_publishable_...` or anon JWT |
| secret key | `sb_secret_...` or service_role JWT |
| Maps server + browser keys | both required by onboarding validation |
| `SETUP_TOKEN` | non-default value; unset disables `/setup` |
| `<DEPLOY-URL>` | `https://` if provided |

## 8. Sign-off

- [ ] Slug confirmed unique and final.
- [ ] Coordinates checked against the real storefront pin (not `0,0`).
- [ ] Trial days and operator-assigned plan id recorded; no price written here.
- [ ] Operator-assigned plan id scheduled to be applied via the
      [license-ops.md](./license-ops.md) "Change plan" procedure after `/setup`
      provisioning (which seeds Starter defaults).
- [ ] Owner renewal WhatsApp and UPI recorded in the operator tracker only; not
      used as CTA destinations.
- [ ] Platform renewal destinations set in the clone host env
      (`NEXT_PUBLIC_RENEWAL_UPI`, `NEXT_PUBLIC_PLATFORM_WHATSAPP`) or confirmed
      intentionally absent; never in a tracked file.
- [ ] Online payments decision recorded (`Y` / `N`).
- [ ] Secrets handed over out-of-band; this file (if committed) contains none.
- [ ] Operator confirmed; proceed to [CLONE-ONBOARDING.md](./CLONE-ONBOARDING.md)
      and run the [clone drill](./clone-drill-checklist.md).
