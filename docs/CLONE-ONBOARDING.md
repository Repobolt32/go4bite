# Clone Onboarding Runbook

One clone = one restaurant = one Supabase project + one deployment. The template
stays restaurant-neutral; per-clone values live in env or
[clone-config.sql](clone-config.sql). This is the end-to-end sequence;
[DEPLOY-CHECKLIST.md](DEPLOY-CHECKLIST.md) is the per-area reference.

## Prerequisites

- Node.js + npm, git, and template repository access.
- Supabase CLI (`npx supabase`), a **new** Supabase project per clone, and
  Docker Desktop only for local Supabase.
- Central license project access: write for `/setup`, read for runtime.
- Deploy host account; an Android SDK/JDK toolchain only for the rider APK.
- Two Google Maps keys (server + browser); Razorpay keys only for online pay.

## Required inputs

| Input | Used by | Rules |
|-------|---------|-------|
| `<RESTO-SLUG>` | clone path/package name, `NEXT_PUBLIC_RESTO_ID`, central `restaurant_id` | `^[a-z0-9-]{3,40}$`; choose once |
| `<RESTO-NAME>` | env, Android label, Electron `productName`, central row | no template defaults |
| tagline, city | `/setup` and env | written to `NEXT_PUBLIC_RESTO_*` by the clone script |
| address, email | `/setup` metadata | required by onboarding validation; not runtime env vars |
| `<RESTO-PHONE>` | env, central row | `+` followed by 10-15 digits |
| `<RESTO-LAT>`, `<RESTO-LNG>` | env and `app_settings` | lat -90..90, lng -180..180, not 0/0 |
| `<RADIUS-KM>` | delivery distance guard | 1-50 |
| `<TRIAL-DAYS>` | initial `plan_expiry` | 1-90 |
| `<SUPABASE-URL>` | env | `https://<PROJECT-REF>.supabase.co` |
| publishable key | env | `sb_publishable_...` or anon JWT |
| secret key | env | `sb_secret_...` or service_role JWT |
| `<LICENSE-URL>`, `<LICENSE-ANON-KEY>` | runtime license lookup | central project, not the clone |
| `ADMIN_PASSWORD` | owner login | 8+ chars; clone script generates one if omitted |
| Maps server + browser keys | geocoding/distance | both are required by onboarding validation |
| `SETUP_TOKEN` | local `/setup` gate | non-default value; unset disables `/setup` |
| Razorpay key id/secret/webhook | optional | leave empty for COD-only launch |
| `<DEPLOY-URL>` | Capacitor, Electron, allowed origins | optional at clone time; required before APK/desktop |

`/setup` accepts `trialDays` 1-90 and `radiusKm` 1-50; never paste real
credentials into a tracked file.

## Fast path: `/setup` then clone script

1. Create the clone's Supabase project and push the schema. Schema must exist
   first because onboarding probes `app_settings`:

   ```powershell
   npx supabase link --project-ref <PROJECT-REF>
   npx supabase db push
   ```

2. In the **template** `.env`, set `SETUP_TOKEN`,
   `NEXT_PUBLIC_LICENSE_URL`, and `CENTRAL_SUPABASE_SERVICE_ROLE_KEY`, then run
   `npm run dev` and open `/setup`. The page is local-only: it is disabled when
   `NODE_ENV=production`, when `VERCEL` is set, and when the token is empty or a
   known default.

3. Submit the form. `provisionRestaurant` writes to the clone project:
   `app_settings` coordinates/radius, `restaurant_settings` defaults, the local
   `restaurants` row, and starter menu data (submitted draft or sample menu). It
   also upserts the **central** license row (`active`, `plan_expiry`,
   starter plan fields). Finally it writes `onboarding/<slug>.json` **without**
   credentials.

4. The clone script never reads credentials from that JSON. Export the clone's
   Supabase values again:

   ```powershell
   $env:CLONE_SUPABASE_URL="https://<PROJECT-REF>.supabase.co"
   $env:CLONE_SUPABASE_PUBLISHABLE_KEY="<PUBLISHABLE-KEY>"
   $env:CLONE_SUPABASE_SECRET_KEY="<SECRET-KEY>"
   $env:CLONE_ADMIN_PASSWORD="<ADMIN-PASSWORD>"   # optional, 8+ chars
   npm run clone -- <RESTO-SLUG>
   ```

   Bash equivalent: prefix the same variables on one command line. Add
   `--dry-run` to inspect, or `--no-install` to skip `npm install`.

5. `npm run clone -- <slug>` creates `../go4bite-<slug>` beside the template. It
   skips `.git`, `node_modules`, `.next`, `onboarding/`, build output, and
   `.env`; rewrites package/Electron identity and Android
   `app_name`/`title_activity_main`; composes `.env` from the template `.env`
   (or [.env.example](../.env.example)) with fresh `JWT_SECRET`/`CRON_SECRET`;
   clears `SETUP_TOKEN`, `CLONE_*`, and `CENTRAL_SUPABASE_SERVICE_ROLE_KEY`; then
   runs `npm install` and strict name verification. The template is untouched.

6. In the clone, confirm `NEXT_PUBLIC_LICENSE_URL` and
   `NEXT_PUBLIC_LICENSE_ANON_KEY` are the central values (the composer leaves
   inherited license values untouched). Set the deploy URL in
   `NEXT_PUBLIC_ALLOWED_ORIGINS`, `CAPACITOR_SERVER_URL`,
   `NEXT_PUBLIC_CAPACITOR_SERVER_URL`, and `ELECTRON_SERVER_URL`, then deploy.
   Clone-produced `.env` enables COD unless the onboarding input explicitly
   disabled it.

## Manual path

Use this when `/setup` is unavailable or the project already exists.

1. Copy the template to a new directory/repository; omit `.env`,
   `node_modules`, `.next`, and `onboarding/`.
2. Create the clone project, then run `npx supabase link` and
   `npx supabase db push`. Local `supabase start`/`db reset` also runs
   [seed.sql](../supabase/seed.sql).
3. Create `.env` from [.env.example](../.env.example); fill required values and
   add the central license URL/anon key explicitly.
4. Apply migrations, run [clone-config.sql](clone-config.sql), then paste
   [seed.sql](../supabase/seed.sql) for starter menu data or import a real menu.
5. Apply per-clone Android/Electron identity at build time only; never commit
   restaurant-specific values back to the template.
6. Deploy, set the same env vars on the host, then run the checklist below.

## License and trial setup

- Runtime truth is the **central** license database, read with
  `NEXT_PUBLIC_LICENSE_URL` + `NEXT_PUBLIC_LICENSE_ANON_KEY` +
  `NEXT_PUBLIC_RESTO_ID`. A local `restaurants` row is only for local foreign
  keys and does not satisfy the license.
- Run [central-license-plan-fields.sql](central-license-plan-fields.sql) once on
  the central project to add `plan_id`, `included_orders`, `overage_rate`,
  `price_locked`, and `locked_price_inr`.
- The central row needs `restaurant_id` = `NEXT_PUBLIC_RESTO_ID`, `active=true`,
  and a real `plan_expiry` (`YYYY-MM-DD`, end of day IST). A trial is just the
  initial `plan_expiry` from `trialDays`; renewal moves it forward. Missing or
  unparseable expiry fails the check script.
- States: active until expiry, 3 days grace, then locked; inactive/missing rows
  are locked immediately. Unconfigured license env is non-blocking in
  development but fails closed in production unless
  `LICENSE_ALLOW_UNCONFIGURED=true`.
- Outages fail open but not forever: fail-open is rechecked after 60 seconds and
  capped at 6 hours (`LICENSE_FAIL_OPEN_MAX_MS`). Active/grace cache for 6 hours
  (`LICENSE_CACHE_TTL_MS`); locked is never cached. Plan/quota fields are
  advisory only and must never block order placement.
- The central service key is onboarding/ops only. Never ship
  `CENTRAL_SUPABASE_SERVICE_ROLE_KEY` in a clone's runtime env; the clone script
  clears it.

Verify the central row with `node scripts/check-clone-license.mjs`. It reads
`.env.local` then `.env`, checks `active`, `plan_expiry`, `plan_id`,
`included_orders`, and `price_locked`, and exits non-zero on missing env, no row,
inactive status, or a missing/unparseable expiry.

## `clone-config.sql` walkthrough

[docs/clone-config.sql](clone-config.sql) is a **manual per-clone script, not a
migration**. Migrations stay restaurant-neutral. Replace every placeholder and
run it as postgres/service role in the clone project's SQL editor.

| Step | Action | Notes |
|------|--------|-------|
| 1 | Upsert `app_settings` id `1` with `resto_lat`/`resto_lng` | Distance guards on join RPCs |
| 2 | Set `delivery_enabled` + `max_delivery_radius` on `app_settings` id `global` | Canonical delivery switch |
| 3 | Insert local `restaurants` row | `restaurant_id` must equal `NEXT_PUBLIC_RESTO_ID`; `ON CONFLICT DO NOTHING` |
| 3b | Backfill `orders.restaurant_id` | Stamps existing orders for tenant-scoped payments |
| 4 | Update `restaurant_settings` id `1` | Prep time/auto-reject defaults; `online_status` is legacy |
| 5 | Seed the menu | `db reset` uses [seed.sql](../supabase/seed.sql); hosted clones paste it manually |
| 6 | Run the two verification SELECTs | Confirm coordinates and the restaurant row |

Rider payout slab defaults come from migrations; edit them per clone in Admin Settings.

## Verification checklist

- [ ] `npm run verify:clone` passes: required `.env` keys present, slug shape,
      lat/lng ranges, `ADMIN_PASSWORD` >= 8, Supabase URL/key shapes, and no
      template-default names under `STRICT_CLONE_CHECK`.
- [ ] `node scripts/check-clone-license.mjs` passes against the **central**
      license row.
- [ ] `npm run lint && npm run test && npm run build` and
      `npm run verify:static` pass in the clone.
- [ ] Place a COD order end-to-end: menu, checkout, tracker, owner dashboard.
- [ ] If online payments launch, complete one small Razorpay test transaction
      and confirm the webhook path.
- [ ] License drill: set central `active=false`, confirm admin login is blocked
      and the customer lock screen appears, then restore `active=true`.
- [ ] `npm run verify:scheduler`; after deploy confirm
      `cron_heartbeats.last_run_at` is fresh.
- [ ] Android identity: the label `<RESTO-NAME> Rider` lives in
      `android/app/src/main/res/values/strings.xml`; the standardized
      `namespace`/`applicationId` in `android/app/build.gradle` stays unchanged.
      Build with `npm run build`, `npm run cap:sync`, then
      `gradlew.bat assembleRelease`. Signing material is never copied into a
      clone: use the CI secrets or a local keystore kept outside the repo
      (`%USERPROFILE%\.go4bite\android\` on Windows, `~/.go4bite/android/`).
- [ ] Electron identity: `build.appId` and `build.productName` reflect the
      clone; `npm run electron:build`. The installer ships no `.env`.
- [ ] Password recovery works: `npm run reset-password -- <RESTO-SLUG>` refuses
      to run when the slug does not match `NEXT_PUBLIC_RESTO_ID`.

## Topology risk and v2 notes

- **One restaurant, one Supabase project, one deployment.** Never point two
  clones at the same Supabase project, and never reuse one deploy origin or
  `NEXT_PUBLIC_RESTO_ID` across clones. Shared data, `restaurant_id` backfills,
  license rows, and payment reconciliation assume isolation.
- The central license project is intentionally shared; restaurant data is not.
  Never put one restaurant's central row behind another clone's slug.
- The clone script copies the working tree, not history. A new clone is not a
  git repository until you initialize/commit it separately; do not push
  per-clone values into the template repo.
- Keep `restaurant_id`-style tenant keys and do not assume "exactly one
  restaurant ever" in schema, code, or tests. v2 multi-tenant may consolidate
  databases, but the current model depends on separate projects and neutral
  migrations.
- Prefer `NEXT_PUBLIC_RESTO_*`, `docs/clone-config.sql`, and host-side env for
  every per-clone value. `TEMPLATE-DRIFT` gates reject baked-in brand values.
