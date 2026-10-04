# HANDOFF — next session starts here

**Status:** PLANNED, NOT STARTED. 2026-10-04, user approved 4 tasks.

**Repo:** branch `new`. Reskin DONE (5 commits: `f568e63`, `219d74f`, `891cb28`, `cb5b80f`, `f0cf09e`).
**Commit first:** uncommitted leftovers — `MostOrderedStrip.tsx`, `MostOrderedStrip.test.tsx`, `page.tsx` strip wiring, `globals.css` muted token `#8a857e`→`#6f6a63`.
**Never stage:** 4 dirty e2e specs, `scripts/clone.mjs`, `.tavily/`. No `git add -A`.
**Baseline:** 1798 passed / 13 skipped / 1 flaky (`rider/dashboard/page.test.tsx`, pre-existing).

**Business:** beta ₹999, max 5 restaurants, zero onboarded. No superadmin, no email/Resend, no Google Sheet, no multi-tenant yet. **No location/lat-lng field ever.**

## Tasks (in order)

1. **APK → GitHub Releases (~30 min)** — `.github/workflows/build-apk.yml:67-71,93-97` uses `upload-artifact@v4` with `retention-days: 7` (links die in 7 days). No Releases usage exists yet. APK is per-clone, so Releases = permanent links, not a public download page.
2. **Owner changes own password (~half day)** — `authActions.ts` only has `login:35` / `logout:88`, no settings page. Owner can never rotate the password. Add account section + `changePassword` action + tests (pattern: `resetRiderPassword` in `riderManagementActions.ts:177`).
3. **Branded intake form (~2 hrs)** — reuse `src/app/setup` + `OnboardingForm.tsx` (gate `src/lib/setupGate.ts:3-11`, writes `onboarding/<slug>.json` → `scripts/clone.mjs`). Brand it, remove password field, add name/address/phone/email/slug. ⚠ `clone-config.sql` still needs lat/lng manually — flag, don't re-add the field.
4. **`clones.md` (~10 min)** — private, not in git: name, slug, deploy URL, Supabase ref, date. Never passwords.

**Verify:** Tier 1 = `npm run lint` + touched tests. Vitest v4 has no `--workers`. PowerShell: `cmd 2>&1 | Out-File log.txt`.
