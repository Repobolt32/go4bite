# Template Bugs — Clone Verification Findings

Bugs found while verifying the Resto template against a **fresh Supabase project**
(clone conditions: empty database, no images, no accumulated data). Each one would
have hit a new restaurant on day one. All are fixed in the working tree; the full
E2E rerun proving them together is pending.

| ID | Severity | Title | Status |
|---|---|---|---|
| T-001 | CRITICAL | Client Supabase env access was dynamic — every fresh clone page load throws | FIXED (uncommitted) |
| T-002 | HIGH | NULL `image_url` rejected by menu validation — empty customer menu | FIXED (uncommitted) + regression test |
| T-003 | HIGH | `join_batch` / `join_batch_held_pair` crash: `text = integer` on `app_settings.id` | FIXED (migration) |
| T-004 | HIGH | Batch combine violates `orders_batch_id_fkey` (child updated before parent insert) | FIXED (migration) |
| T-005 | MEDIUM | `customers` table never populated — no migration ever wrote to it | FIXED (migration) |

---

## T-001 — Dynamic env access broke every fresh clone

- **Symptom:** Fresh clone deploys fine but every page throws "Missing required env var".
- **Root cause:** `src/lib/supabase.ts` read env vars via `process.env[name]` with a
  dynamic key. Next.js only inlines statically-referenced `NEXT_PUBLIC_*` vars at build
  time; dynamic lookups return `undefined` in the browser regardless of correct keys.
- **Fix:** `requireEnv(value, name)` signature — call sites pass static
  `process.env.NEXT_PUBLIC_*` references.
- **Proof:** Static diff in `src/lib/supabase.ts`.

## T-002 — NULL nullable fields rejected by Zod → whole menu dropped

- **Symptom:** Restaurant with no uploaded images sees an empty customer menu.
- **Root cause:** `src/lib/menuValidation.ts` used `.optional()` on `image_url` /
  `category_id`. Postgres returns `NULL` (not `undefined`) for nullable columns; Zod
  rejects `null`, the array `safeParse` fails on the first item, and the caller drops
  the entire menu.
- **Fix:** `.nullish().transform((v) => v ?? undefined)` + regression test in
  `src/lib/menuValidation.test.ts`.
- **Proof:** Regression test passes; unit suite green.

## T-003 — Batch RPCs crashed on every call (text = integer)

- **Symptom:** Rider batch-combine never succeeds; RPC dies before any guard logic.
- **Root cause:** `join_batch` / `join_batch_held_pair` queried
  `FROM app_settings WHERE id = 1`, but `app_settings.id` is `TEXT`. Postgres:
  `ERROR 42883: operator does not exist: text = integer`.
- **Fix:** `supabase/migrations/20260919000000_fix_app_settings_id_cast.sql` —
  `WHERE id::text = '1'`.
- **Proof:** Pushed to the fresh test project; batch integration tests pass.

## T-004 — Batch FK ordering violation

- **Symptom:** Even after T-003, every combine rolled back.
- **Root cause:** Both RPCs `UPDATE orders SET batch_id = ...` *before* inserting the
  parent `batches` row. `orders_batch_id_fkey` is not deferrable → immediate
  `ERROR 23503`.
- **Fix:** `supabase/migrations/20260920000000_fix_batch_fk_ordering.sql` — insert
  `batches` first, then update children. Still atomic (rolls back on later guard raise).
- **Proof:** Pushed; integration suite green against fresh DB.

## T-005 — `customers` table never populated

- **Symptom:** Customer lookups return zero rows; `total_orders` loyalty counts never move.
- **Root cause:** `customers` exists in baseline schema but no migration ever created a
  write path (the live project's behavior was never captured as a migration).
- **Fix:** `supabase/migrations/20260920000001_customer_upsert_trigger.sql` —
  `AFTER INSERT ON orders` trigger upserts customers (guarded for null phone).
- **Proof:** Integration test that demanded this behavior now passes.

---

## Verification Status

- Unit: 1170 pass · Integration: 42 pass / 1 skip (fresh DB) · E2E subset: 12/12
- **Pending:** full E2E suite rerun (49 tests, happy + failure paths) proving all five
  fixes together.
- Also fixed during verification: 9 E2E harness failures (spec robustness — parallel
  interference, stale fixtures, second webServer). Those were test-suite defects, not
  product bugs.
