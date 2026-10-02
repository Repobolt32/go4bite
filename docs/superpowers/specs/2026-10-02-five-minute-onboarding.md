# Spec — Five-Minute Restaurant Onboarding (clone-per-restaurant)

Date: 2026-10-02 · Status: Approved for planning · Source: `/todo.md` (root workspace)
Pricing/credits source of truth → `pricing-handoff.md` + `credit-system.md` (root workspace).

## 1. Goal

Fill one internal form → run one clone command → live restaurant in under 5 minutes:
name/geo/admin password/Razorpay written automatically, restaurant row + delivery + menu +
license (trial) provisioned, clone renamed (app/window/Android label), desktop + rider APK
builds showing the right restaurant, ordering locks after trial expiry with an owner-facing
renewal screen.

## 2. Non-goals (explicit, from todo P3 + decisions below)

- Auto-collecting ₹999 via Razorpay (manual UPI stays).
- Multiple staff logins, self-serve restaurant signup, editing name/phone from admin.
- Per-restaurant icon art (template icon ships; logo pipeline = P3).
- Renaming the Android `applicationId` per clone (see D5).
- "Days left" badge in admin (see D8).
- Automating Supabase project creation + `supabase db push` and Vercel project creation
  (documented pre-step; automation = P3).

## 3. Target runbook

Prerequisites (per restaurant, outside the form): Supabase project created + schema applied
(`npx supabase db push`), Vercel project ready.

| # | Step | Time |
|---|------|------|
| 0 | (pre) Create Supabase project, push schema, note URL/keys | ~2 min |
| 1 | Template dev server → `/setup` → fill form (incl. Supabase keys, map pin, admin pw, Razorpay, trial days, deploy URL) → optional: upload menu photos → AI draft → review → **Create** | ~2 min |
| 2 | Create provisions: clone DB rows (delivery ON + radius, geo, restaurant record), seeds menu, registers central license row (`expiry = today + trial days`), writes `onboarding/<slug>.json` → success card | ~5 s |
| 3 | `npm run clone -- <slug>` in template repo → sibling dir `../go4bite-<slug>`: renames + writes `.env` + `npm install` + verification | ~60–90 s |
| 4 | Deploy the clone (Vercel), open link, test COD order | ~1–2 min |

The form never edits the template's `.env` (D3). No manual env editing at any point.

## 4. Decisions (locked)

**D1 — One canonical delivery switch: `app_settings.delivery_enabled` (row `id='global'`).**
Fixes the P0 settings-mismatch bug. Both UI toggles (admin header "Delivery", owner
dashboard "Status") read/write it; `createOrder` gates only on it; `restaurant_settings.online_status`
is retired from all application code (column stays, no destructive migration). A one-time
migration syncs `delivery_enabled := online_status = false` cases so no restaurant flips
open across the deploy. Radius (`max_delivery_radius`) stays in `app_settings` (already
co-located with the toggle); operating hours + min order stay in `restaurant_settings`.
Rationale: checkout client + engine + admin header already use `delivery_enabled`; the ADR
`docs/SETTINGS-ARCHITECTURE.md` never mentioned `app_settings`, so the ADR is updated.

**D2 — Setup surface is local-only and token-gated.** `/setup` (page + server actions)
refuses when `NODE_ENV === 'production'` or `VERCEL` is set, and every mutation requires
timing-safe match against `SETUP_TOKEN`. It is an internal founder tool, never deployed-on.

**D3 — Form output is the source of truth.** Create writes `onboarding/<slug>.json`
(typed `OnboardingInput`) + provisions the DB using a Supabase client built from the
*form input* (not ambient env). The clone script materializes `.env` from that JSON
(merging infra keys from the template `.env`/`.env.example`, generating a fresh
`JWT_SECRET` + `CRON_SECRET` per clone).

**D4 — Clone = sibling copy + renames + verify.** `npm run clone -- <slug>` copies the
template tree (excluding `node_modules`, `.next`, `.git`, `release`, `onboarding/`),
renames `package.json` (`name`, `build.appId=com.<slug>.dashboard`,
`build.productName="<Name> Dashboard"`), `electron/package.json`, Android
`strings.xml` (`app_name`/`title_activity_main` → `<Name> Rider`), writes `.env`, runs
`npm install`, then runs `STRICT_CLONE_CHECK=true node scripts/verify-clone-names.mjs`
(extended to also validate `.env` contents). Window title/tray follow
`NEXT_PUBLIC_RESTO_NAME` at runtime (already env-driven).

**D5 — Android `applicationId` stays `com.resto.rider` for every clone.** Deviation from
todo's "package name" rename: KNOWN-BUGS T-029 documents that a package rename already
broke the update path once (side-by-side installs). Riders sideload one restaurant's APK
on their own phone; a shared id costs nothing and keeps updates working. Only the visible
label is renamed. Recorded as an explicit, reversible decision.

**D6 — Icons unchanged** (template icon ships; `scripts/generate-icons.js` remains available
for a future logo input). P3.

**D7 — Menu photo → AI = Gemini, human-gated.** Server action sends ≤4 photos to the
Gemini `generateContent` REST API (`GEMINI_API_KEY`, JSON response schema) → returns a
draft menu → **review table in the form (edit/add/remove) → explicit "Use this menu"**.
Never auto-saves; empty/skipped → sample menu. Works with multi-page photos.

**D8 — Trial = expiry-only ops + owner renewal screen.** No days-left badge (master
tracker covers Day-5 reminders for the first 10). When license state is `locked`,
`/admin/login` renders a "Trial ended — pay ₹999" renewal card (UPI deep link
`NEXT_PUBLIC_RENEWAL_UPI` + `NEXT_PUBLIC_PLATFORM_WHATSAPP` WhatsApp CTA) instead of the
password form; grace period still allows login. Customer-facing `LicenseLock` unchanged.

**D9 — Desktop packaging = Next `output: 'standalone'` (currently missing) + wired copy
step.** `next.config.ts` emits standalone only when `NEXT_OUTPUT=standalone`; npm
`preelectron:build` runs `next build` with that flag then `scripts/copy-standalone.js`,
then `electron-builder --win`. `.env` is added to `extraResources` so the packaged app
gets its window title and local server env (electron/main.js already reads
`process.resourcesPath/.env`). Shipping `.env` in the installer is accepted: each clone
targets its own isolated Supabase project and the owner already holds the admin password.

**D10 — Sample menu is code, not SQL.** `src/lib/sampleMenu.ts` (4 categories / 6 items,
matching `supabase/seed.sql`) is the shared source the provisioning action inserts when
the table is empty and no AI menu was provided.

## 5. Form fields (`/setup`)

Required: restaurant name, city, phone (E.164), tagline, map pin (lat/lng), admin password
(min 8), delivery radius km (1–50, default 7), trial days (default 7), slug (auto from
name, editable, `^[a-z0-9-]{3,40}$`), Supabase URL + publishable key + secret key.
Optional: Razorpay key id + key secret + webhook secret (empty = COD only), Google Maps
key (falls back to ambient), deploy URL (feeds `NEXT_PUBLIC_ALLOWED_ORIGINS` +
`CAPACITOR_SERVER_URL` + `ELECTRON_SERVER_URL`), menu photos (→ D7), setup token (from
`SETUP_TOKEN`).

Derived/generated on Create: `NEXT_PUBLIC_RESTO_ID=slug`, `JWT_SECRET`, `CRON_SECRET`,
license `plan_expiry = today + trial days` (IST), central license row
(`plan_id=starter, included_orders=250, overage_rate=2.50` per `pricing-handoff.md`).

## 6. Provisioning writes (server action `provisionRestaurant`)

Gate: local-only + `SETUP_TOKEN` (D2). On the clone DB (client built from input):

1. Pre-check schema (read `app_settings` — missing table → actionable error
   "run `npx supabase db push` first").
2. `app_settings` id=`'global'`: `delivery_enabled=true`, `max_delivery_radius=radius`.
3. `app_settings` id=`'1'`: `resto_lat`, `resto_lng` (join_batch RPC distance guard).
4. `restaurant_settings` id=1: defaults (prep 20, auto_reject 5, `online_status=true` kept
   for backward compat only).
5. `restaurants` upsert by `restaurant_id=slug`: name, phone, lat/lng, `active=true`,
   `plan_expiry`, `plan_id`, `included_orders`, `overage_rate`, `restaurant_id`.
6. Menu: AI draft if provided, else sample menu (skip if items already exist).
7. Central license DB (ambient `NEXT_PUBLIC_LICENSE_URL` + `CENTRAL_SUPABASE_SERVICE_ROLE_KEY`):
   upsert `restaurants` row by `restaurant_id` — `active=true`, `plan_expiry=today+trial`,
   `plan_id='starter'`, `included_orders=250`, `overage_rate=2.50`.
8. Write `onboarding/<slug>.json`. Return success payload for the card: slug, clone
   command, admin password echo, site/admin link placeholders, next steps.

All actions return `{ success, data?, error? }` (repo convention).

## 7. Acceptance criteria (maps to todo "Definition of done")

- Fill form → clone → verified env/names in under 5 minutes (excluding Supabase/Vercel pre-steps).
- Delivery toggle: exactly one switch; flipping it in admin header or owner dashboard blocks
  and unblocks orders identically (regression test on both surfaces).
- Customer can browse menu, COD checkout, track order (existing suite stays green).
- Owner logs in, sees orders, accept/prepare/dispatch (unchanged flows still pass).
- Desktop installer + rider APK build and display the onboarded restaurant's name.
- Trial: expiry +7 → order works; expiry passed → ordering locked, owner login shows the
  ₹999 renewal card (integration drill).
- Menu photo import: draft shown, edits applied, saved only on explicit confirmation;
  skips cleanly to sample menu with no photos.
- Gates: `npm run build && npm run test && npm run lint` green; TEMPLATE-DRIFT tests still pass
  (no hardcoded brand strings — everything env/onboarding-driven).

## 8. Risks / open items

- Fresh Supabase project + schema push remains manual (~2 min) — automation is P3.
- Vercel deploy of a clone is manual — success card prints the exact steps.
- Gemini misreads photos → mitigated by mandatory review (D7); cost ≈ a few rupees/menu.
- `.env` inside the desktop installer ships DB secrets to the owner's machine (D9) — accepted
  for isolated per-restaurant DBs; revisit if a shared DB ever ships.
