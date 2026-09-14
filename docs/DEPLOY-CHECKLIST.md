# Per-Restaurant Deploy Checklist

1. Copy template repo → new git repo per restaurant.
2. Create per-restaurant Supabase project → run `supabase db reset` (or apply migrations) → create `.env.local` from `.env.example` with restaurant values.
3. Set env vars in Vercel: `NEXT_PUBLIC_RESTO_NAME/CITY/PHONE/LAT/LNG/ID`, `NEXT_PUBLIC_ALLOWED_ORIGINS`, Supabase creds, `ADMIN_PASSWORD`, `JWT_SECRET`.
4. Deploy → place a COD test order end-to-end (menu → checkout → tracker).
5. (Later) Create restaurant's Razorpay account → set Razorpay env vars → verify a ₹1 test payment lands.
6. Register the restaurant in the central license Supabase: row in `restaurants` (`restaurant_id`, `plan_expiry`, `active=true`).
7. Rider APK: set `CAPACITOR_APP_ID` + `CAPACITOR_SERVER_URL` → `npm run cap:sync` → build APK.
8. License drill: set `active=false` in central table → verify admin login blocked and customer lock screen appears → set back `true`.

## Local development

- `supabase init && supabase start` (Docker Desktop required) → put local URL/keys in `.env.local`.
- License table can live in the same local Supabase during dev.
- Never commit real credentials; placeholders only.
