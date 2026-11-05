# Next Session Prompt — Finish Path-Test Hunt

Continue the path-test hunt in `E:\desktop\go4bite\go4bite-code` (Windows, PowerShell 5.1).
Read `PATH-TEST-REPORT.md` and `todo.md` first. This prompt is self-contained.

## Mission

Finish the tests that were skipped or blocked in the first pass. Do not redo the whole hunt.
Update `PATH-TEST-REPORT.md` and `todo.md` with new results.

## Owner decisions (do not change)

- Merge alert UI: remove all savings wording/logic. Show prices only:
  `Solo ₹X + ₹Y -> Trip ₹Z`. Remove the explanation lines
  ("Both stops already with ...", "window closes when rider taps Start Riding").
  Keep the Merge button and the feasibility check.
- UPI is the main payment method. Confirm whether it is Razorpay UPI or direct UPI/QR.
- Leave the minor issues as-is: T-004 cart race, T-002 stale "Free" test,
  T-005 clock-skew tracker tests. Do not fix them.
- All permissions granted for testing. Do not make unrelated product changes.

## What is already done

- Report: `PATH-TEST-REPORT.md` — 106 rows, 82 PASS / 3 FAIL / 21 BLOCKED.
- Findings: T-001 (merge savings), T-002 (stale offer test), T-003 (DB schema),
  T-004 (cart race), T-005 (stale tracker tests).
- E2E passed: `acceptance-payout.spec.ts` 6/6; `double-click-repro.spec.ts` 2/2;
  `failure-path-sweep-14.spec.ts` 1/1; `batch-posthoc-merge.spec.ts` Cases 3/4.
- Verification passed: `npm run lint` (0 errors), `npm run test` (2811/323),
  `npm run build`, `npm run verify:static` (11 gates), `npm run verify:clone`.
- Test DB migration applied manually this session:
  `supabase/migrations/20261101000002_order_pickup_codes.sql`.
  Now present: `public.order_pickup_codes`, `public.dispatch_pickup_order`,
  `public.order_return_otps`, `order_returns.handed_back_at`.
  The migration ledger is still inconsistent (max `20261004020000`); do not rely on it.
  Do not reapply unless an object is missing.
- Test project ref in `.env` is `xflxiilggdxwikndxnwq`; the plan's
  `klvrllsgmcgzohogcwxq` does not exist. Use the actual `.env`.

## Environment runbook

Hydrate `.env` first, then `.env.e2e` with override, in the SAME shell:

```powershell
$env:NODE_PATH='E:\desktop\go4bite\go4bite-code\node_modules'
Get-Content .env | ForEach-Object { if ($_ -match '^([^#][^=]+)=(.+)$') { Set-Item -Path "env:$($matches[1])" -Value $matches[2] } }
Get-Content .env.e2e | ForEach-Object { if ($_ -match '^([^#][^=]+)=(.+)$') { Set-Item -Path "env:$($matches[1])" -Value $matches[2] } }
```

- Final `JWT_SECRET` comes from `.env.e2e` (64 chars). `.env.e2e` has no Supabase creds;
  Supabase comes from `.env`.
- Playwright config: `$env:TEMP\opencode\pw-nodep.config.ts`.
- Run one Playwright process at a time. `--workers=1`.
- `--grep-invert` is broken in Playwright 1.59.1. Use `--grep` or `file:line`.
- Config webServers: :3000 reuse (dev server), :3001 keyless, :3002 license drill.
  Free :3000/:3001/:3002 before a run. The aborted run may have left :3001/:3002 running.
- Never pipe Playwright output through `Select-String`/`Out-String`; use `Tee-Object`.

## Remaining work, in order

### 1. Run the unblocked pickup/return E2E

The first attempt was aborted during server startup; no result yet.

```powershell
npx playwright test src/tests/e2e/order-lifecycle-hardening.spec.ts --config="$env:TEMP\opencode\pw-nodep.config.ts" --workers=1 --reporter=line
```

Focus:
- line 133: `stable pickup code: accept mints, rider reads the same code, owner dispatches`
- line 198: `rider with a pending return is shown the handback card`

If it fails, capture the exact step and whether it is product or test data.

### 2. Merge UI cleanup + batch spec

Implement the owner decision in the merge alert:
- `src/components/owner/OrderCard.tsx` around lines 334-340: remove the two explanation
  paragraphs. Keep the price line and Merge button.
- `src/app/actions/ownerActions.ts` around lines 1050/1062: remove the unused
  `ownerSaving` field/check if safe; keep the feasibility gate. Do not change payout math.
- Update `src/tests/e2e/batch-posthoc-merge.spec.ts` so Cases 1/2 assert the price line
  and Merge action, not `saves ₹N`. Keep Cases 3/4 as-is.

Then run the full spec:

```powershell
npx playwright test src/tests/e2e/batch-posthoc-merge.spec.ts --config="$env:TEMP\opencode\pw-nodep.config.ts" --workers=1 --reporter=line
```

This should unlock:
- line 346: `Case 1 (cont): rider sees ONE grouped trip card, owner dispatches, rider delivers both`
- line 508: `Case 1 (cont): payout disclosure matches the trip, settle writes it once`

### 3. Write and run the new path tests

Add specs under `src/tests/e2e/` using existing helpers/patterns. Run each solo.

- **Location denied / unsupported** — `context.clearPermissions()` and override
  `navigator.geolocation`; verify soft fallback, drag-pin still works, submit blocked
  until a real pin, restaurant pin never used silently.
- **Offline** — `context.setOffline(true)` on each page; verify clear handling, no cart
  wipe, no ghost "order placed".
- **Slow network** — CDP `Network.emulateNetworkConditions`; verify loaders, no double
  submit, no half-rendered checkout.
- **Old cached version** — simulate stale bundle/cache; verify clean failure or
  "refresh please", never silent corruption. If this is too fragile, mark it manual
  with a reason.
- **GPS refresh before settlement** — mock geolocation near the delivery pin; verify a
  fresh fix allows delivery and a bad/missing fix keeps the refusal. No real coordinate
  is needed.
- **Admin force out-for-delivery** — use the admin login helper; verify the in-person
  pickup stamp + `manual_dispatch` note and that the rider can still complete delivery.

### 4. Targeted integration rerun

Now that pickup-code schema exists, rerun the integration specs that were env-blocked:

```powershell
npx vitest run src/tests/integration/lifecycle/full-lifecycle.test.ts
npx vitest run src/tests/integration/cod/owner-lifecycle.test.ts
npx vitest run src/tests/integration/trial-polish-behavior.test.ts
```

If the license service is still unreachable, mark those as BLOCKED, not FAIL.

### 5. UPI decision

Ask the owner only this: Razorpay UPI or direct UPI/QR?

- Razorpay UPI: no product change. Run one test-mode UPI payment to prove capture,
  webhook, and refund. If test mode cannot simulate it, the owner does one small real payment.
- Direct UPI: current Razorpay verification does not apply. Scope the flow before coding.

### 6. Fresh clone drill

Needs a blank Supabase project. Ask the owner to create/provide one, or approve using an
existing blank project. Then apply `supabase/migrations/` + `docs/clone-config.sql` only,
and verify boot/menu/order. `verify:clone` already passed as a substitute.

## Update the report

After each run, update `PATH-TEST-REPORT.md`:
- Change BLOCKED to PASS/FAIL for the rows that now ran.
- Add a short note for the merge UI decision (T-001 is now a design cleanup, not a bug).
- Add new T-entries only for real product defects.
- Keep the final verification section current.

Update `todo.md` with anything still unfinished. Do not commit. Do not delete files.
Do not edit `.planning/`.
