# Clone Drill Checklist (Throwaway Restaurant #2)

Executable drill that proves the clone pipeline end-to-end by standing up a
**throwaway** second restaurant clone, taking one COD order through every role,
and drilling license lock/unlock. It validates the process, not a specific
restaurant: use a temporary slug (e.g. `<DRILL-SLUG>`) and restaurant-neutral
placeholders throughout.

Companion docs: [CLONE-ONBOARDING.md](./CLONE-ONBOARDING.md) (sequence and
validation rules), [license-ops.md](./license-ops.md) (central license SQL),
[DEPLOY-CHECKLIST.md](./DEPLOY-CHECKLIST.md) (per-area reference),
[onboarding-intake.md](./onboarding-intake.md) (inputs).

> This is a planning/execution checklist. Writing it executed nothing. Record
> real results only after running each step.

## Ground rules

- Never point the drill at a live restaurant's Supabase project, license row, or
  deploy origin.
- One clone = one Supabase project + one deployment. Do not reuse the template's
  project or another clone's `NEXT_PUBLIC_RESTO_ID`.
- Secrets live in `.env` / host env / operator shell only. Evidence screenshots
  and logs must not show keys or passwords.
- Do not edit or commit per-restaurant values into the template repo.

## Inputs to stage before T0

- [ ] `<DRILL-SLUG>` chosen (`^[a-z0-9-]{3,40}$`) and confirmed unused in the
      central license row set.
- [ ] `<RESTO-NAME>`, tagline, city, address, email, `<RESTO-PHONE>`.
- [ ] `<RESTO-LAT>` (-90..90), `<RESTO-LNG>` (-180..180), not `0,0`.
- [ ] `<RADIUS-KM>` 1-50; `<TRIAL-DAYS>` 1-90; operator-assigned `<PLAN-ID>`.
- [ ] Clone Supabase project created; `<PROJECT-REF>` and URL recorded.
- [ ] Publishable + secret keys available in the operator shell.
- [ ] Central `<LICENSE-URL>` + `<LICENSE-ANON-KEY>` and
      `CENTRAL_SUPABASE_SERVICE_ROLE_KEY` available to the operator (not to the
      clone's runtime env).
- [ ] Maps server + browser keys available.
- [ ] `<DEPLOY-URL>` reserved for the drill deployment.
- [ ] Online payments: `Y` / `N` (COD-only drill uses `N`).

## Drill steps

Each step has expected evidence. Attach evidence as `<EVIDENCE-URL-STEP-N>`
(issue comment, private drive link, or redacted screenshot) — never paste secrets.

### Step 1 — Create the throwaway Supabase project

- [ ] Create a new Supabase project dedicated to the drill.
- [ ] Record project ref and `https://<PROJECT-REF>.supabase.co`.
- [ ] Confirm no other clone points at this project.

Evidence: `<EVIDENCE-URL-STEP-1>` (project settings screenshot, ref redacted if
policy requires).

### Step 2 — Push the schema

From the template root, link and push. The schema must exist before `/setup`,
because onboarding probes `app_settings`.

```powershell
npx supabase link --project-ref <PROJECT-REF>
npx supabase db push
```

- [ ] `db push` completes with no errors.
- [ ] Spot-check that `app_settings` and `restaurants` exist in the drill project.

Evidence: `<EVIDENCE-URL-STEP-2>` (push output / migration list).

### Step 3 — Provision via local `/setup`

In the **template** `.env`, set `SETUP_TOKEN`, `NEXT_PUBLIC_LICENSE_URL`, and
`CENTRAL_SUPABASE_SERVICE_ROLE_KEY`; then:

```powershell
npm run dev
```

Open `http://localhost:3000/setup` and submit the drill inputs. `/setup` is
local-only (disabled in production/Vercel and when the token is empty or a known
default).

- [ ] Form accepts slug, name, tagline, city, address, email, phone, lat/lng,
      radius, trial days per the validation rules in
      [CLONE-ONBOARDING.md](./CLONE-ONBOARDING.md#required-inputs).
- [ ] `provisionRestaurant` writes `app_settings`, `restaurant_settings`, the
      local `restaurants` row, and starter menu data to the **clone** project.
- [ ] Central license row is upserted (`active`, `plan_expiry`, plan fields).
- [ ] `onboarding/<slug>.json` is written **without** credentials.
- [ ] Admin password shown once is captured securely (or supplied via
      `CLONE_ADMIN_PASSWORD`).

Evidence: `<EVIDENCE-URL-STEP-3>` (redacted form result + success message).

### Step 4 — Create the clone with `npm run clone`

The clone script never reads credentials from the onboarding JSON, so export them
again in the same shell session. Do not put them in a committed file.

```powershell
$env:CLONE_SUPABASE_URL="https://<PROJECT-REF>.supabase.co"
$env:CLONE_SUPABASE_PUBLISHABLE_KEY="<PUBLISHABLE-KEY>"
$env:CLONE_SUPABASE_SECRET_KEY="<SECRET-KEY>"
$env:CLONE_ADMIN_PASSWORD="<ADMIN-PASSWORD>"   # optional, 8+ chars
npm run clone -- <DRILL-SLUG>
```

Bash equivalent: prefix the same variables on one command line. Use `--dry-run`
to inspect first, `--no-install` to skip `npm install`.

- [ ] Clone created at `../go4bite-<DRILL-SLUG>` (or the template's sibling
      location) with identity renamed.
- [ ] `.env` composed; `SETUP_TOKEN`, `CLONE_*`, and
      `CENTRAL_SUPABASE_SERVICE_ROLE_KEY` cleared.
- [ ] Template working tree unchanged (`git status` in the template shows only
      pre-existing changes).
- [ ] `NEXT_PUBLIC_LICENSE_URL` and `NEXT_PUBLIC_LICENSE_ANON_KEY` in the clone
      are the **central** values.
- [ ] `NEXT_PUBLIC_RESTO_ID` equals `<DRILL-SLUG>`.

Evidence: `<EVIDENCE-URL-STEP-4>` (clone summary output + `git status`).

### Step 5 — Verify the clone locally

From the clone root:

```powershell
npm run verify:clone
npm run lint
npm run test
npm run build
npm run verify:static
node scripts/check-clone-license.mjs
```

- [ ] `verify:clone` passes (required env keys, slug shape, lat/lng ranges,
      password >= 8, Supabase URL/key shapes, strict name check).
- [ ] Lint, unit tests, build, and static gates pass.
- [ ] License checker passes against the **central** row (not the clone project).
      If it fails, fix the central row per
      [license-ops.md](./license-ops.md) before continuing.

Evidence: `<EVIDENCE-URL-STEP-5>` (command outputs).

### Step 6 — Deploy to Vercel

`npm run clone` copies the working tree but not `.git`, so the clone is **not** a
git repository yet ([CLONE-ONBOARDING.md](./CLONE-ONBOARDING.md#topology-risk-and-v2-notes)).
Pick one path:

- Git path: from the clone root, `git init`, commit, add `<CLONE-REMOTE-URL>` as
  `origin`, push, then import that repo into Vercel.
- Vercel CLI path: from the clone root, `npx vercel` to link/create the project,
  then `npx vercel --prod`.

- [ ] Clone has a git remote **or** a Vercel CLI-linked project.
- [ ] Set the same env vars used in the clone (Supabase, license URL/anon key,
      `NEXT_PUBLIC_RESTO_*`, `ADMIN_PASSWORD`, `JWT_SECRET`, `CRON_SECRET`,
      `NEXT_PUBLIC_ALLOWED_ORIGINS=<DEPLOY-URL>`, and the platform renewal
      destinations `NEXT_PUBLIC_RENEWAL_UPI` / `NEXT_PUBLIC_PLATFORM_WHATSAPP`,
      which are not the owner's personal UPI/phone).
- [ ] Confirm `CENTRAL_SUPABASE_SERVICE_ROLE_KEY` is **not** set on the host.
- [ ] Set `CAPACITOR_SERVER_URL`, `NEXT_PUBLIC_CAPACITOR_SERVER_URL`, and
      `ELECTRON_SERVER_URL` to `<DEPLOY-URL>` only if mobile/desktop builds are
      in scope.
- [ ] Deploy and open `<DEPLOY-URL>`; the customer menu renders.

Evidence: `<EVIDENCE-URL-STEP-6>` (deployment URL + env list with values
redacted).

### Step 7 — License row per `docs/license-ops.md`

Run as **service role** in the **central** project's SQL editor. First check the
unique-index shape (see "Uniqueness precondition" in
[license-ops.md](./license-ops.md)):

```sql
SELECT indexname, indexdef
FROM pg_indexes
WHERE tablename = 'restaurants' AND indexdef ILIKE '%restaurant_id%';
```

Then use the matching upsert form from
[license-ops.md](./license-ops.md) ("Create or update a license row") with
`<RESTO_ID> = <DRILL-SLUG>`, `active = true`, and a real `<YYYY-MM-DD>`
`plan_expiry`. Do not invent plan/price values: use the operator-assigned
`<PLAN-ID>`, `<INCLUDED-ORDERS>`, `<OVERAGE-RATE>`.

- [ ] Row exists with `restaurant_id = <DRILL-SLUG>`, `active = true`, real
      `plan_expiry`.
- [ ] Verify with the explicit-column `SELECT` from
      [license-ops.md](./license-ops.md#verify).
- [ ] `/admin/plan` shows plan name, included orders, and usage (allow up to
      5 minutes for plan cache).

Evidence: `<EVIDENCE-URL-STEP-7>` (redacted SELECT output + `/admin/plan`).

### Step 8 — COD order end-to-end

Use one real test order through every role. Roles and pages:

| Role | Entry point | Expected behavior |
|------|-------------|-------------------|
| Customer — menu | `/` | Items and prices render; add to cart |
| Customer — checkout | `/checkout` | Choose COD, enter address/phone, place order |
| Customer — confirmation | `/checkout/success` | Order id shown |
| Customer — tracker | `/track` and `/track/order/<ORDER-ID>` (also `/track/<PHONE>`) | Status advances; live updates |
| Admin — login | `/admin/login` | Owner login succeeds |
| Admin — orders | `/admin/orders` | Accept → prepare; owner sees the pickup code on the order card |
| Rider — login | `/rider/login` | Rider logs in |
| Rider — dashboard | `/rider/dashboard` | Offer appears; rider accepts |
| Rider — pickup | `/rider/dashboard` | Rider asks the owner for the pickup code, enters it in the app, and confirms pickup |
| Rider — deliver | `/rider/dashboard` | Rider taps Delivered while within 0.2 km of the delivery address; no delivery OTP |
| Admin — reports | `/admin/reports`, `/admin/settlements` | Delivered order and rider payout visible |

- [ ] COD order placed from `<DEPLOY-URL>` (not localhost).
- [ ] Tracker advances from placed through delivered.
- [ ] Owner sees and advances the order; login works; the pickup code appears on
      the `/admin/orders` order card during preparing/ready.
- [ ] Rider sees the offer, accepts, enters the owner's pickup code, and taps
      Delivered while at the delivery address (server enforces ≤ 0.2 km).
- [ ] Order appears in admin reports/settlements.
- [ ] Expected failure paths not exercised here are covered by
      `npm run test:cod:e2e` in the clone.

Evidence: `<EVIDENCE-URL-STEP-8>` (order id, redacted screenshots per role).

### Step 9 — Lock / unlock drill

Use the **actual** operator statements from
[license-ops.md](./license-ops.md#suspend-and-unlock), run as service role in the
**central** project. Do not invent new commands.

- [ ] Before drilling: platform renewal env is set
      (`NEXT_PUBLIC_RENEWAL_UPI`, `NEXT_PUBLIC_PLATFORM_WHATSAPP`), or you have
      recorded that the CTAs will be absent because they are unset.

```sql
-- Suspend: lock the clone now.
UPDATE public.restaurants
SET active = false
WHERE restaurant_id = '<DRILL-SLUG>';
```

- [ ] Admin login is refused (fresh check, never cached).
- [ ] Customer pages show the lock screen.
- [ ] Renewal CTAs match the env: admin login renewal card and plan banner show
      UPI/WhatsApp links only when `NEXT_PUBLIC_RENEWAL_UPI` /
      `NEXT_PUBLIC_PLATFORM_WHATSAPP` are set; the customer lock screen shows the
      WhatsApp link only when set. When unset, the links are absent (contact-support
      fallback), which is expected.
- [ ] Note the cache caveat: customer pages use cached `getLicenseState()`
      (active/grace 6h), so a suspend is not instant across live sessions. To
      prove it, restart the clone or wait out the cache.

```sql
-- Unlock: restore normal expiry-based evaluation.
UPDATE public.restaurants
SET active = true
WHERE restaurant_id = '<DRILL-SLUG>';
```

- [ ] Admin login recovers.
- [ ] Customer menu and order placement recover (locked is never cached, so the
      next check sees the unlock).
- [ ] No grace period applied while `active = false`.

Evidence: `<EVIDENCE-URL-STEP-9>` (before/after admin + customer screenshots,
redacted).

### Step 10 — Scheduler and clone hygiene

- [ ] `npm run verify:scheduler` passes in the clone.
- [ ] After deploy, `cron_heartbeats.last_run_at` is fresh:
      `select name, last_run_at, last_status from public.cron_heartbeats order by name;`
- [ ] If you used the git path, clone `git status` is clean or shows only
      intentional local changes; skip this on the `npx vercel` path.
- [ ] No secret, screenshot, or onboarding JSON with credentials was committed.
- [ ] Template repo shows no per-restaurant values.

Evidence: `<EVIDENCE-URL-STEP-10>`.

### Step 11 — Tear down the throwaway environment

- [ ] Capture all evidence first.
- [ ] Operator-confirmed: pause/delete the drill Supabase project and Vercel
      deployment, and remove the central license row only if the drill slug will
      not be reused (follow [license-ops.md](./license-ops.md) safety rules; no
      destructive change otherwise).
- [ ] Remove the local drill clone directory after the drill report is filed.

Evidence: `<EVIDENCE-URL-STEP-11>` (teardown confirmation).

## Timings

Record wall-clock timings while executing. Target and actual are filled at run
time; no target is asserted here.

| Stage | Start | End | Duration | Notes |
|-------|-------|-----|----------|-------|
| T0 — inputs staged | `<HH:MM>` | `<HH:MM>` | `<min>` | |
| T1 — Supabase project | `<HH:MM>` | `<HH:MM>` | `<min>` | |
| T2 — `db push` | `<HH:MM>` | `<HH:MM>` | `<min>` | |
| T3 — `/setup` | `<HH:MM>` | `<HH:MM>` | `<min>` | |
| T4 — `npm run clone` | `<HH:MM>` | `<HH:MM>` | `<min>` | includes install |
| T5 — local verification | `<HH:MM>` | `<HH:MM>` | `<min>` | |
| T6 — Vercel deploy | `<HH:MM>` | `<HH:MM>` | `<min>` | |
| T7 — license row | `<HH:MM>` | `<HH:MM>` | `<min>` | |
| T8 — COD end-to-end | `<HH:MM>` | `<HH:MM>` | `<min>` | |
| T9 — lock/unlock | `<HH:MM>` | `<HH:MM>` | `<min>` | includes cache wait |
| T10 — scheduler/hygiene | `<HH:MM>` | `<HH:MM>` | `<min>` | |
| Total | | | `<min>` | |

## Failure log

Log every failure, even if recovered. One row per incident.

| # | Step | Symptom | Suspected cause | Fix applied | Owner | Time spent | Evidence |
|---|------|---------|-----------------|-------------|-------|------------|----------|
| 1 | `<step>` | `<symptom>` | `<cause>` | `<fix>` | `<name>` | `<min>` | `<EVIDENCE-URL-FAIL-1>` |
| 2 | | | | | | | |

Unresolved failures block acceptance; do not mark the drill complete.

## Acceptance criteria

All must be true, with evidence links attached:

- [ ] Throwaway clone exists at `../go4bite-<DRILL-SLUG>` and the template is
      untouched (no per-restaurant values, no new secrets committed).
- [ ] Clone Supabase project has the pushed schema; `/setup` provisioning
      succeeded and wrote no credentials to disk.
- [ ] `npm run verify:clone`, `npm run lint`, `npm run test`, `npm run build`,
      and `npm run verify:static` pass in the clone.
- [ ] `node scripts/check-clone-license.mjs` passes against the central row;
      `/admin/plan` matches.
- [ ] `<DEPLOY-URL>` serves the cloned app with correct identity and no central
      service key on the host.
- [ ] A COD order completes end-to-end on the deployment: customer menu →
      checkout → tracker; admin login → orders (owner shows the pickup code);
      rider login → dashboard → enter pickup code → Delivered at the address;
      admin reports show it.
- [ ] Lock/unlock drill behaves per
      [license-ops.md](./license-ops.md): new admin logins are blocked after
      suspend (existing admin sessions may persist until expiry), customer lock
      screen shown, both recover on unlock, cache caveat documented.
- [ ] `npm run verify:scheduler` passes and `cron_heartbeats.last_run_at` is
      fresh.
- [ ] Timings table and failure log are filled in; evidence links resolve.
- [ ] No secret appears in any evidence artifact.

## Drill report

- Operator: `<NAME>`
- Date: `<YYYY-MM-DD>`
- Drill slug: `<DRILL-SLUG>`
- Deploy URL: `<DEPLOY-URL>`
- Outcome: `PASS` / `PASS WITH CONCERNS` / `FAIL`
- Open issues: `<list or none>`
- Evidence index: `<EVIDENCE-INDEX-URL>`
