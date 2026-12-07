# Environment task: apply the penalty carry-forward migration

**Type:** environment / database setup — **not a product ticket**
**Blocked by:** none (can run now)
**Blocks:** ticket 11 (rider profile lock); the settlement path also needs it

This task changes no product code, no application files, and no migration
definition. It applies a migration that is already in the repo to the database
this environment points at.

## What to do

1. Apply the migration to the database configured in `.env`:

   ```bash
   node scripts/apply_migrations.mjs
   ```

2. Confirm the database now has:
   - the function `settle_rider_week_with_penalties`
   - the column `riders.outstanding_penalty_debt`

3. Run the live integration test and confirm it actually ran (a skip is not a
   pass):

   ```bash
   npx vitest run --config vitest.integration.config.ts \
     src/tests/integration/penalty-carry-forward.test.ts
   ```

## Why this is separate from product work

Weekly settlement currently fails in this environment because the function and
column are missing. The rider profile lock (ticket 11) reads
`outstanding_penalty_debt`, and the settlement engine writes it. Applying the
migration is an operator step, not a code change, so it is kept out of the
product tickets.

## Acceptance criteria

- [ ] `node scripts/apply_migrations.mjs` completes successfully against the `.env` database.
- [ ] `settle_rider_week_with_penalties` exists in that database.
- [ ] `riders.outstanding_penalty_debt` exists in that database.
- [ ] Weekly settlement works end to end: a settlement run that previously failed because the function was missing now completes and reports the paid amount and any outstanding debt.
- [ ] `src/tests/integration/penalty-carry-forward.test.ts` runs and passes; it is not skipped.
- [ ] The command output or a short note recording the result is kept with this task.

## Files and commands involved

- `supabase/migrations/20261206000000_penalty_carry_forward.sql` — already written; apply it, do not edit it.
- `scripts/apply_migrations.mjs`
- `src/tests/integration/penalty-carry-forward.test.ts`

## Guardrails

- Do not edit the migration, any product code, or any other migration as part of
  this task.
- Do not run this against a production database without the owner's approval;
  use the database configured in `.env` for this environment.
