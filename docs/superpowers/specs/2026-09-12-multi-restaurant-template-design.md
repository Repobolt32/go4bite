# Design: goodrest-claude → Reusable Multi-Restaurant Template

Date: 2026-09-12
Status: Approved (pending spec review)
Scope: `E:\desktop\landing-page-restoloop\go4bite\src-code`
Source docs: delivery-todp.md ship checklist

## Goal

Turn the single-restaurant goodrest-claude app into a template deployable for 10–15 restaurants with config-only changes: restaurant identity via env vars, a central license switch, hardened test-mode fallbacks, and repo cleanup. Payment logic is explicitly OUT of scope (only Razorpay credentials vary, already env-based).

## Agreed Decisions

1. **Identity config = env vars only.** `config/restaurant.ts` is a typed reader with defaults, matching the existing `NEXT_PUBLIC_RESTO_LAT/LNG/PHONE` pattern.
2. **License = per-restaurant data Supabase (unchanged) + one tiny central license Supabase** owned solely by the developer. App checks it read-only at admin login. Fail-open on error. Owner cannot self-flip.
3. **Hero design stays hardcoded** — same look for all restaurants (may use CSS animation). No per-restaurant hero image, no admin hero upload.
4. **Menu item images already solved** — `menu_items.image_url` + Supabase Storage `dish-images` bucket, managed by owner in admin. No work needed except adding a migration to create the bucket (currently manual).
5. **Payment system untouched.** COD always on. Razorpay credentials are per-restaurant env vars; no UI/logic gating.
6. **Dev runs against local Supabase** (`supabase start`, Docker). Cloud credentials supplied later; swapping is `.env.local`-only.
7. **No real credentials anywhere.** Placeholders in code/`.env.example`; user fills in real values.

## Section 1 — Restaurant Identity (`config/restaurant.ts`)

```ts
// config/restaurant.ts
export const restaurant = {
  name: process.env.NEXT_PUBLIC_RESTO_NAME || 'Restaurant',
  tagline: process.env.NEXT_PUBLIC_RESTO_TAGLINE || 'Authentic Taste. Delivered Fresh.',
  phone: process.env.NEXT_PUBLIC_RESTO_PHONE || '',   // empty → hide phone UI
  city: process.env.NEXT_PUBLIC_RESTO_CITY || '',     // empty → generic copy
  yearsTagline: process.env.NEXT_PUBLIC_RESTO_HERITAGE || '', // hidden if unset
  heroImage: '/hero-dish-isolated-pure.png',          // hardcoded by decision 3
};
```

Consumers to update:

| File | Change |
|---|---|
| `src/app/layout.tsx:11-13` | metadata title/description from name/tagline/city |
| `src/components/Header.tsx:15-16` | logo text = `restaurant.name` (styled whole, not "Good"/"rest" split) |
| `src/components/Hero.tsx:70,80` | `yearsTagline` if set else hide line; remove Gaya-specific copy |
| `src/components/CheckoutForm.tsx:386` | Razorpay `name` from config |
| `src/components/OrderTracker.tsx:732` | footer text from config |
| `src/components/MenuSkeleton.tsx:77` | "GOODREST" → config name |
| `src/app/admin/settlements/page.tsx:3-5` | metadata from config |
| `src/app/admin/login/page.tsx:122-124` | "Secure Protocol" line from config |
| `electron/main.js:45,49,102,112` | window title + default URL from env at build/runtime |
| `capacitor.config.json` | appId/appName/server.url per restaurant (rider APK rebuilt anyway) |
| `next.config.ts:8-17,101-107` | replace baked domains (goodrest-claude.vercel.app, 192.168.29.229, trycloudflare) with `NEXT_PUBLIC_ALLOWED_ORIGINS` env list |
~~| `src/hooks/useCart.ts:7` | storage key = derived from restaurant name so same-origin restaurants don't share carts |~~ **OUTDATED (2026-09-14):** fixed key `goodrest_cart_v2` is a deliberate decision — per-origin storage + per-clone deploys make name-derivation unnecessary; ~10 tests pin this key. No code change.
| `.env.example` | all new vars, commented, placeholder values |

NOT touched: audio filename `/audio/goodrest-bill.mp3` (just a filename); android `strings.xml` (one-line, rebuilt per APK); hero images (decision 3); payment logic (decision 5).

Default behavior with zero env set: app works with generic "Restaurant" branding, no city claims, no heritage line.

## Section 2 — Central License Service

**Central Supabase (developer-owned, free tier):**

```sql
create table restaurants (
  restaurant_id text primary key,   -- = NEXT_PUBLIC_RESTO_ID, e.g. 'goodrest', 'sharma-biryani'
  plan_expiry date not null,
  active boolean not null default true
);
```

Read-only access for deployed apps (RLS-locked select / anon key). Developer manages rows manually via dashboard for the first 10 restaurants.

**Per-restaurant app — `src/lib/license.ts`:**

- Env: `NEXT_PUBLIC_RESTO_ID`, `NEXT_PUBLIC_LICENSE_URL`, `NEXT_PUBLIC_LICENSE_ANON_KEY`. Unset → checking disabled, always allow (single-restaurant/test mode).
- `checkLicense()` called ONLY in `authActions.login()` after password verification.
- Logic: `active && plan_expiry >= today` → `active`; expired ≤3 days → `grace`; expired >3 days OR `active=false` → `locked`; any network/error → `fail_open` (allow, log loudly).
- Module-level in-memory cache, 6h TTL.

**State → behavior:**

| State | Owner login | Customer orders |
|---|---|---|
| active | ✅ | ✅ |
| grace (≤3d past expiry) | ❌ "plan expired, contact support" | ✅ COD + online flow |
| locked (>3d or flipped off) | ❌ | ❌ "Temporarily unavailable — call [phone] on WhatsApp" |

**Locked customer experience:** `getLicenseState()` (same cache) checked in home/checkout server components; `locked` renders a static unavailable screen with WhatsApp/phone contact instead of menu. No data ever deleted. Flip `active=true` centrally → site returns within 6h TTL or immediately on admin login.

Known wrinkle (accepted): during grace, owner is locked out so the `delivery_enabled` toggle is unusable — matches the doc's intent.

## Section 3 — Test-Mode Hardening

1. **`src/proxy.ts:17`**: `E2E_MODE==='true'` AND `NODE_ENV==='production'` → throw/500 "E2E_MODE is not allowed in production". (Defense in depth on top of existing `NODE_ENV!=='production'` gate.)
2. **`playwright.config.ts:66-67`**: remove `|| 'goodrest88'` and `|| 'fallback-secret-change-me-in-production'` defaults. E2E reads from `.env.e2e` (gitignored) with a committed `.env.e2e.example` template.
3. **`supabaseAdmin.ts:4-5` + `supabase.ts:4-5`**: delete `'https://placeholder.supabase.co'`/`'placeholder'` fallbacks; missing env → throw at module load with clear message. Misconfigured deploy crashes visibly instead of silently failing all queries.
   - Consequence: vitest setup must set explicit test env vars (`NEXT_PUBLIC_SUPABASE_URL=https://test.supabase.co`, etc.) in vitest config/setup file.

## Section 4 — Payments

OUT OF SCOPE per user decision. COD unchanged (always on, `orderActions.ts:198-206`). Razorpay credentials remain per-restaurant env vars. No gating UI/logic changes.

## Section 5 — Cleanup & Rollout

**Removals (AGENTS.md requires explicit consent — confirming here):**
- Delete: `issue.md`, `BUG-KILL-REPORT.md`, `security-audit-crosscheck.md`, `security-fix-plan.md`, `scripts/test_password.js`
- Move out of repo: `app-debug.apk`, `app-debug-apk/`, `app-debug-apk-latest/`
- `password.md`, `*-log/-out/-err.txt`: absent, nothing to do
- Keep operational scripts (`check_riders.js` etc.)

**New migration:** create `dish-images` storage bucket (currently manual-only) for reproducible local setup.

**`.env.example` additions:** all `NEXT_PUBLIC_RESTO_*` vars, `NEXT_PUBLIC_RESTO_ID`, `NEXT_PUBLIC_LICENSE_URL/ANON_KEY`, `NEXT_PUBLIC_ALLOWED_ORIGINS`, plus commented `SUPABASE_ACCESS_TOKEN`, `CONTEXT7_API_KEY`, `TAVILY_API_KEY`. Placeholders only.

**Docs:** update references to `goodrest-claude.vercel.app` to describe env-driven origins.

**Verification per phase:** `npm run lint && npm run build && npm run test`; one manual license lock/unlock test against central Supabase before restaurant #2.

**Per-restaurant deploy ritual (README checklist):**
1. Copy template → set `NEXT_PUBLIC_RESTO_NAME/CITY/PHONE/LAT/LNG/ID` + Supabase creds + allowed origins
2. Deploy → COD test order end-to-end
3. (Later) Razorpay account + creds for that restaurant
4. Register row in central license Supabase
5. Rider APK rebuild with new appId/URL

## Local Development

- `supabase init && supabase start` (Docker Desktop required) → local URL/keys into `.env.local`
- `supabase db reset` applies all 34 migrations + new bucket migration
- Central license table lives in the same local Supabase for dev; moves to its own cloud project when credentials arrive

## Out of Scope

- Payment logic changes (decision 5)
- Multi-tenant data refactor (per-restaurant Supabase projects stay)
- Hero/admin hero-image management (decision 3)
- Android strings/i18n work
