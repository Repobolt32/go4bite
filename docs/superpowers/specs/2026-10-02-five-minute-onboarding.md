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

## 9. Verification Criteria (Success Criteria)

Each criterion is binary, independently checkable, and must pass before the work is called
done. Automated = runnable with no external secrets. Live = needs a real clone DB, deploy
target, `GEMINI_API_KEY`, Android/Windows toolchain, or the live central-license DB. The
three plans map tasks → VCs in their "Task → Verification Criteria Map" sections.

### Structure, gate & contract

| # | Criterion | How to verify |
|---|-----------|---------------|
| VC-1 | `/setup` is local-only + token-gated (D2): page and server actions refuse when `NODE_ENV === 'production'` or `VERCEL` is set; every mutation requires a timing-safe match against `SETUP_TOKEN`; empty/missing token disables `/setup` entirely. | `npx vitest run src/tests/unit/lib/setupGate.test.ts`; manual: unset `SETUP_TOKEN`, open `/setup` → refused. |
| VC-2 | `provisionRestaurant` builds its Supabase client from the **form input**, not ambient env; every action returns `{ success, data?, error? }`; the form never writes the template `.env` (D3) — only `onboarding/<slug>.json` (typed `OnboardingInput`) + DB rows. | `npx vitest run src/tests/unit/actions/onboardingActions.test.ts`; `rg "\.env" src/app/actions/onboardingActions.ts` → no env-file writes. |
| VC-3 | Form contract per §5: required/optional fields as specified; slug `^[a-z0-9-]{3,40}$` auto-derived and editable; radius 1–50 (default 7); trial days default 7; phone E.164; password ≥ 8. Derived: `NEXT_PUBLIC_RESTO_ID = slug`, fresh `JWT_SECRET` + `CRON_SECRET`, `plan_expiry = today + trial days` (IST). | `npx vitest run src/tests/unit/types/onboarding.test.ts`. |
| VC-4 | Sample menu (D10): `src/lib/sampleMenu.ts` is the 4-category / 6-item shared source matching `supabase/seed.sql`; provisioning inserts it only when menu items are absent and no AI draft was provided. | `npx vitest run src/tests/unit/lib/sampleMenu.test.ts` + provisioning menu branch in `onboardingActions.test.ts`. |

### Delivery toggle (D1)

| # | Criterion | How to verify |
|---|-----------|---------------|
| VC-5 | Exactly one canonical switch: `app_settings.delivery_enabled` (row `id='global'`). Admin header "Delivery" and owner dashboard "Status" read/write it; `createOrder` gates only on it; `restaurant_settings.online_status` is retired from application code (column kept; only remaining write is the provisioning backward-compat default). ADR `docs/SETTINGS-ARCHITECTURE.md` and `docs/clone-config.sql` document the retirement. | `npx vitest run src/tests/unit/actions/ownerActions.test.ts`; `rg "online_status" src/` → no gating reads; file inspection of ADR + clone-config. |
| VC-6 | Migration `supabase/migrations/20261002000000_unify_delivery_toggle.sql` sets `delivery_enabled = false` wherever the restaurant was closed via `online_status = false` — no restaurant that was closed becomes open across the deploy; zero restaurant names/IDs/coords in the file. | Migration static test + `rg` for restaurant literals returns nothing; before/after counts on a seeded DB. |

### Provisioning writes (§6)

| # | Criterion | How to verify |
|---|-----------|---------------|
| VC-7 | Step 1 pre-check: missing schema (e.g. `app_settings` unreadable) → actionable error "run `npx supabase db push` first", not a crash. | `npx vitest run src/tests/unit/actions/onboardingActions.test.ts` schema-missing branch. |
| VC-8 | Steps 2–6 + 8 land exactly as specified: `app_settings` global `delivery_enabled=true` + radius; `app_settings` id=1 geo (`resto_lat`/`resto_lng`); `restaurant_settings` id=1 defaults (prep 20, auto_reject 5, `online_status=true` kept for backward compat only); `restaurants` upsert keyed `restaurant_id=slug` with name/phone/lat/lng/active + plan fields; menu = AI draft else sample (skip when items exist); `onboarding/<slug>.json` written (gitignored); success payload carries slug, clone command, admin-password echo, expiry, menu count, next steps. | `npx vitest run src/tests/unit/actions/onboardingActions.test.ts src/tests/unit/components/OnboardingForm.test.tsx`. |
| VC-9 | Step 7 central license: uses ambient `NEXT_PUBLIC_LICENSE_URL` + `CENTRAL_SUPABASE_SERVICE_ROLE_KEY`; upserts the central `restaurants` row by `restaurant_id` with `active=true`, `plan_expiry=today+trial`, `plan_id='starter'`, `included_orders=250`, `overage_rate=2.50` (per `pricing-handoff.md`). | `onboardingActions.test.ts` central-branch assertions + value inspection. |

### Clone (`npm run clone`, D4/D5/D6)

| # | Criterion | How to verify |
|---|-----------|---------------|
| VC-10 | `npm run clone -- <slug>` copies the tree excluding `node_modules`, `.next`, `.git`, `release`, `onboarding/`; renames `package.json` (`name`, `build.appId=com.<slug>.dashboard`, `build.productName="<Name> Dashboard"`), `electron/package.json`, Android `strings.xml` (`app_name`/`title_activity_main` → `<Name> Rider`); composes `.env` from the onboarding JSON + template infra keys with a **fresh** `JWT_SECRET` + `CRON_SECRET`; runs `npm install`. | `npx vitest run src/tests/unit/scripts/clone-lib.test.mjs`. |
| VC-11 | No icon or `applicationId` rename (D5/D6): clone never rewrites Android `applicationId` (stays `com.resto.rider`) and never touches icon assets; window title/tray follow `NEXT_PUBLIC_RESTO_NAME` at runtime. | `rg "applicationId" scripts/` → no rewrite logic; TEMPLATE-DRIFT green (VC-24). |
| VC-12 | Verification gate: `STRICT_CLONE_CHECK=true node scripts/verify-clone-names.mjs` exits 1 on template defaults / placeholder `.env`, exits 0 on an onboarded clone printing `Custom clone names configured` + `.env: OK`; the check validates `.env` contents too. | Run both cases (pipeline plan Task 6): template repo → exit 1; `../go4bite-<slug>` → exit 0. |

### Menu photo → AI (D7)

| # | Criterion | How to verify |
|---|-----------|---------------|
| VC-13 | Gemini core (`src/lib/menuAi.ts`): `GEMINI_API_KEY` is server-only (no `NEXT_PUBLIC_` prefix anywhere); ≤4 photos sent as base64 parts; strict JSON response schema normalized to `MenuDraftItem[]` (name/price/category/isVeg/description?); malformed model output → actionable error, never a crash; multi-page photo sets work. | `npx vitest run src/tests/unit/lib/menuAi.test.ts` + `rg "NEXT_PUBLIC_GEMINI"` → no matches. |
| VC-14 | `extractMenuDraft` server action: setup-gated (VC-1) + rate-limited; returns `{ success, data?, error? }`; never persists the draft — it only ever exists in form state. | `npx vitest run src/tests/unit/actions/menuImportActions.test.ts`. |
| VC-15 | Human gate (D7): review table supports edit / add / remove; the draft is saved only via explicit "Use this menu"; no photos, skipped step, or missing key → clean skip that falls back to the sample menu (6 items). | `npx vitest run src/tests/unit/components/MenuReviewTable.test.tsx src/tests/unit/components/MenuPhotoStep.test.tsx`. |
| VC-16 | **Live:** real menu photo(s) → draft rendered in the form; edits carried into `input.menuDraft`; provisioning consumes it (else sample menu); "Use this menu" is the only save path. | Manual run of menu plan Task 4 with `GEMINI_API_KEY` set. |

### Desktop + Android (D9/D5)

| # | Criterion | How to verify |
|---|-----------|---------------|
| VC-17 | Standalone packaging (D9): `next.config.ts` emits `output: 'standalone'` when `NEXT_OUTPUT=standalone` (and only then); `preelectron:build` runs the Next build with that flag then the copy step; `.env` ships in `build.extraResources`; `npm run electron:build` produces a Windows installer labeled `<Name> Dashboard`. | `npx vitest run src/tests/unit/config/standaloneOutput.test.ts` + `npm run build` + artifact inspection of `release/`. |
| VC-18 | Rider APK (per clone): launcher label from the clone-renamed `strings.xml` shows `<Name> Rider`; package id stays `com.resto.rider` (D5). | `aapt dump badging app-release.apk` → `application-label='<Name> Rider'`, `package='com.resto.rider'` (apps plan Task 2); sideload smoke result recorded in `docs/DEPLOY-CHECKLIST.md`. |

### Trial renewal (D8)

| # | Criterion | How to verify |
|---|-----------|---------------|
| VC-19 | License `locked` → `/admin/login` renders `RenewalCard` (₹999 UPI deep link `NEXT_PUBLIC_RENEWAL_UPI` + `NEXT_PUBLIC_PLATFORM_WHATSAPP` CTA) instead of the password form; grace state still allows login; customer `LicenseLock` unchanged; **no** days-left badge anywhere. | `npx vitest run src/tests/unit/components/RenewalCard.test.tsx src/tests/unit/app/adminLoginPage.test.tsx`; `rg -i "days.left" src/` → no matches. |
| VC-20 | Trial lifecycle drill: expiry = today+7 → COD order succeeds; expiry passed → `createOrder` refuses and `/admin/login` shows the renewal card; restore expiry → login works again. | `npm run test:license` (live central-license DB) + `docs/owner-test-checklist.md` manual steps. |

### Full gates (all must be green)

| # | Criterion | Command |
|---|-----------|---------|
| VC-21 | Build passes | `npm run build` |
| VC-22 | Test suite passes (incl. all new unit tests; integration drills run separately) | `npm run test` (+ `npm run test:cod:integration` and `npm run test:license` when DB creds available) |
| VC-23 | Lint + type checking passes | `npm run lint` |
| VC-24 | Template-drift gates green — no restaurant-specific strings introduced; branding from env / onboarding JSON only | included in `npm run test` (TEMPLATE-DRIFT tests) |

### Live (needs real services / toolchains)

| # | Criterion | How to verify |
|---|-----------|---------------|
| VC-25 | Five-minute runbook (§3) end-to-end: `/setup` Create ≈2 min, provision ≈5 s, `npm run clone` ≈60–90 s with verify green, Vercel deploy + COD order — **zero manual `.env` edits at any point**. | Timed run per the runbook (pipeline plan Task 6); record times in `docs/DEPLOY-CHECKLIST.md`. |
| VC-26 | Packaged artifacts display the onboarded restaurant's name: desktop window/installer `<Name> Dashboard`, rider launcher `<Name> Rider` (acceptance §7). | Installer run + `aapt dump badging` evidence (VC-17/VC-18 live). |
| VC-27 | Regression sweep (acceptance §7): customer browse → COD checkout → tracking; owner login → accept/prepare/dispatch — all still pass on an onboarded clone. | Existing suite green on the clone (`npm run test` + `npm run test:cod:integration`) + smoke order. |

**Done = VC-1…VC-24 all green. VC-16, VC-20, VC-25…VC-27 need live services and are required before a restaurant goes live.**
