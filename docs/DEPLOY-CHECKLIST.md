# Per-Restaurant Deploy Checklist

1. Copy template repo â†’ new git repo per restaurant.
2. Create per-restaurant Supabase project â†’ run `supabase db reset` (or apply migrations) â†’ create `.env.local` from `.env.example` with restaurant values.
3. Set env vars in Vercel: `NEXT_PUBLIC_RESTO_NAME/CITY/PHONE/LAT/LNG/ID`, `NEXT_PUBLIC_ALLOWED_ORIGINS`, Supabase creds, `ADMIN_PASSWORD`, `JWT_SECRET`.
4. Deploy â†’ place a COD test order end-to-end (menu â†’ checkout â†’ tracker).
5. (Later) Create restaurant's Razorpay account â†’ set Razorpay env vars â†’ verify a â‚¹1 test payment lands.
6. Register the restaurant in the central license Supabase: row in `restaurants` (`restaurant_id`, `plan_expiry`, `active=true`).
7. Rider APK: set `CAPACITOR_APP_ID` + `CAPACITOR_SERVER_URL` â†’ `npm run cap:sync` â†’ build APK.
8. License drill: set `active=false` in central table â†’ verify admin login blocked and customer lock screen appears â†’ set back `true`.

## Local development

- `supabase init && supabase start` (Docker Desktop required) â†’ put local URL/keys in `.env.local`.
- License table can live in the same local Supabase during dev.
- Never commit real credentials; placeholders only.

## Per-Restaurant Clone Checklist (before restaurant #N goes live)

### Identity
- [ ] Set all `NEXT_PUBLIC_RESTO_*` + `RESTO_LAT/LNG` envs from the clone intake sheet
- [ ] Rename `android/app/src/main/res/values/strings.xml` â†’ `app_name` to "<RESTO-NAME> Rider" BEFORE building the APK (per-APK rename; the repo default stays "Resto Rider" â€” do not commit per-restaurant values)
- [ ] Electron builder identity lives in `package.json` â†’ `build.appId` (`com.Resto.dashboard`) + `build.productName` (`Resto Dashboard`): edit per-clone at build time, same rule â€” do not commit per-restaurant values
- [ ] Build + install the APK; confirm the app label and login screen show the restaurant name

### Pricing
- [ ] Set `DELIVERY_FEE_UPTO_2KM/3KM/5KM`, `AFTER_5KM_BASE`, `AFTER_5KM_PER_KM`, `DEAD_MILES_PER_KM`, `BONUS_6_ORDERS`, `BONUS_10_ORDERS` envs (defaults live in `src/lib/pricing.ts`; unset = current standard fees)
- [ ] Subscription is flat â‚¹999/month, manual renewal â€” no trial, no auto-billing. Record the renewal date in the tracker.

### Payments
- [ ] COD test order end-to-end on the live deployment (day-one requirement)
- [ ] If online payments: complete ONE â‚¹1 Razorpay test transaction before enabling online pay for real orders

### License
- [ ] Restaurant row exists in the central license DB with `plan_expiry` + `active`
- [ ] Run the lock/unlock drill (docs/superpowers/drills/) and record the report link
- [ ] (Optional) Set `LICENSE_FAIL_MODE=closed` in production if orders must fail-closed when central license DB is unreachable (default is fail-open with 6h cached state)

### Tracker columns (operator sheet â€” one row per restaurant)
- [ ] page link | owner dashboard link | expiry date | payment status | owner phone | online-payments pending (Y/N)
