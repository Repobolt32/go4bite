# Ship: Desktop + Android Builds and Trial Renewal Screen — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Packaging actually works (todo P1): Next `output: 'standalone'` on, copy step wired, Windows installer + rider APK build showing the onboarded restaurant's name. Plus todo P2: owner-facing "trial ended — pay ₹999" screen and an end-to-end trial lifecycle drill.

**Architecture:** Electron builds run a pre-step that produces the standalone server bundle and copies it before `electron-builder`; `.env` ships as an extraResource so the packaged app gets its restaurant name and server env (spec D9). Rider APK picks up the clone-renamed `strings.xml`. The admin login page swaps to a renewal card when the license state is `locked` (spec D8 — expiry-only ops, no badge).

**Tech Stack:** Next.js (conditional `output: 'standalone'`), electron-builder/NSIS, Capacitor + Gradle, Vitest (jsdom + integration drills).

**Spec:** `docs/superpowers/specs/2026-10-02-five-minute-onboarding.md` — decisions **D8** (trial = expiry-only + renewal card, no days-left badge), **D9** (standalone packaging).
**Depends on:** onboarding-pipeline plan (renamed `package.json`/`strings.xml`/`.env` exist in a clone).

## Global Constraints

- Server actions return `{ success, data?, error? }`; strict TS, no `any`.
- Template-DRIFT stays green: no hardcoded restaurant names — all branding from env.
- Every task ends green: `npm run build && npm run test && npm run lint`.
- Commit style: `type(scope): summary`.
- Android/Windows builds need local toolchains (JDK + Android SDK; electron-builder downloads NSIS). Record tool failures as blockers, do not claim success without artifacts.

---

## Task → Verification Criteria Map

VCs are defined in spec §9 (`docs/superpowers/specs/2026-10-02-five-minute-onboarding.md`).
Full gates VC-21…VC-24 run at the end of every task; Task 5 sweeps the remaining live
criteria and records the evidence table.

| Task | VCs verified |
|------|--------------|
| 1 | VC-17 |
| 2 | VC-18 (consumes VC-10/VC-11 clone renames from the onboarding-pipeline plan) |
| 3 | VC-19 |
| 4 | VC-20 (live drill — `npm run test:license` against the central license DB) |
| 5 | VC-21…VC-27 sweep; evidence table for VC-1…VC-27 |

---

### Task 1: Electron — turn on standalone packaging + wire the copy step

**Files:**
- Modify: `next.config.ts` (add conditional `output`)
- Create: `scripts/build-standalone.mjs`
- Modify: `package.json` (add `preelectron:build` script; `build.extraResources`)
- Test: `src/tests/unit/config/standaloneOutput.test.ts`

**Interfaces:**
- Consumes: `scripts/copy-standalone.js` (exists, unchanged), `electron/main.js:114-167` (spawns `electron/.next/standalone/server.js`, reads `process.resourcesPath/.env`).
- Produces: `npm run electron:build` = standalone `next build` → copy → `electron-builder --win`, installer named from `build.productName` (set per clone).

- [ ] **Step 1: Write the failing config test**

`src/tests/unit/config/standaloneOutput.test.ts`:

```ts
import { describe, it, expect, vi, afterEach } from 'vitest';

afterEach(() => vi.resetModules());

describe('next config standalone output (spec D9)', () => {
  it('enables output:standalone only when NEXT_OUTPUT=standalone', async () => {
    process.env.NEXT_OUTPUT = 'standalone';
    vi.resetModules();
    const mod = await import('../../../../next.config.ts');
    const cfg = (mod as { default: Record<string, unknown> }).default;
    expect(cfg.output).toBe('standalone');
    delete process.env.NEXT_OUTPUT;
  });

  it('keeps Vercel deploys on the default output', async () => {
    delete process.env.NEXT_OUTPUT;
    vi.resetModules();
    const mod = await import('../../../../next.config.ts');
    const cfg = (mod as { default: Record<string, unknown> }).default;
    expect(cfg.output).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/config/standaloneOutput.test.ts`
Expected: FAIL (`cfg.output` undefined in both cases)

- [ ] **Step 3: Enable conditional standalone output**

In `next.config.ts`, inside `const nextConfig: NextConfig = {` add as the first key:

```ts
const nextConfig: NextConfig = {
  // Spec D9: electron packaging needs the standalone server bundle; Vercel builds stay default.
  ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' as const } : {}),
  allowedDevOrigins: ['localhost:3000'],
  // ...existing config unchanged
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/tests/unit/config/standaloneOutput.test.ts && npm run build`
Expected: both green (plain `npm run build` unaffected — `output` stays unset).

- [ ] **Step 5: Wire the pre-build script**

Create `scripts/build-standalone.mjs`:

```js
#!/usr/bin/env node
// Spec D9: standalone bundle for electron-builder. Runs next build with
// NEXT_OUTPUT=standalone, then copies the bundle where electron/main.js expects it.
import { spawnSync } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const build = spawnSync(npm, ['run', 'build'], {
  stdio: 'inherit',
  env: { ...process.env, NEXT_OUTPUT: 'standalone' },
});
if (build.status !== 0) process.exit(build.status ?? 1);

const copy = spawnSync(process.execPath, ['scripts/copy-standalone.js'], { stdio: 'inherit' });
if (copy.status !== 0) process.exit(copy.status ?? 1);
```

In `package.json`:

- scripts: add `"preelectron:build": "node scripts/build-standalone.mjs"` (npm auto-runs it before `electron:build`).
- `build` block: change `"extraResources": []` to:

```json
"extraResources": [
  { "from": ".env", "to": ".env" }
]
```

- [ ] **Step 6: Fail-loud check on a template build**

Run: `npm run electron:build`
Expected: previously this produced a package with an empty/missing standalone dir (todo P0/P1 bug). Now: `next build` runs with standalone, `copy-standalone.js` succeeds, electron-builder emits `release/*.exe`. Confirm:

- `release/win-unpacked/resources/.env` exists
- `release/win-unpacked/resources/app.asar.unpacked/electron/.next/standalone/server.js` exists
- the installer exe name contains the current `build.productName` (template: `Resto Dashboard Setup`)

If electron-builder fails on a missing `.env`, create it from `.env.example` first and note the prerequisite in `docs/DEPLOY-CHECKLIST.md` (Task 4).

- [ ] **Step 7: Verify restaurant branding in the packaged app**

With `NEXT_PUBLIC_RESTO_NAME` set in `.env` (any test value; in a real clone it is the restaurant name):
run `release/win-unpacked/<productName>.exe` (or install) → confirm window title reads
`<Name> — Owner Dashboard` and tray tooltip `<Name> Owner Dashboard` (`electron/main.js:48,106`
read `process.env.NEXT_PUBLIC_RESTO_NAME` from `resources/.env`).
Manual step — record a screenshot in the task notes.

- [ ] **Step 8: Full gate + commit**

Run: `npm run build && npm run test && npm run lint` → green.

```bash
git add next.config.ts scripts/build-standalone.mjs package.json src/tests/unit/config
git commit -m "build(electron): standalone output + wired copy step + .env extraResource (spec D9)"
```

---

### Task 2: Android — re-sync config after clone + build the APK

**Files:**
- Modify: `docs/DEPLOY-CHECKLIST.md` (Android build section)
- No source changes expected — this task verifies the clone pipeline's `strings.xml` rename works end-to-end (onboarding-pipeline Task 5).

**Interfaces:**
- Consumes: clone-renamed `android/app/src/main/res/values/strings.xml` (`<Name> Rider`), clone-written `.env` (`CAPACITOR_SERVER_URL`, `CAPACITOR_APP_ID`).

- [ ] **Step 1: Confirm the toolchain**

Run: `java -version` and `echo %ANDROID_HOME%` (or `$ANDROID_HOME`).
Expected: JDK 17+ and Android SDK present. If missing → stop, report as an external blocker
(install Android Studio command-line tools); do not fake this task.

- [ ] **Step 2: Re-sync config in a clone**

In a cloned repo `../go4bite-<slug>` (from the onboarding plan):

```powershell
npm run build
npm run cap:sync
```

Expected: Capacitor sync succeeds; `android/app/src/main/assets/public/index.html` (or the
configured `webDir` from `capacitor.config.ts`) refreshed; no error about missing web dir.
If `cap:sync` requires a `webDir` that `next build` does not produce, set `webDir` in
`capacitor.config.ts` to the directory the build actually emits (check `capacitor.config.ts:webDir`
and the build output) — this is a legitimate fix, keep it template-neutral.

- [ ] **Step 3: Build the APK**

```powershell
cd android
.\gradlew.bat assembleRelease
```

Expected: `android/app/build/outputs/apk/release/app-release.apk`.
If release signing is not configured in `android/app/build.gradle`, run
`.\gradlew.bat assembleDebug` instead and note in the checklist that release signing is a
follow-up (check `signingConfigs` first — many Capacitor templates sign release with the debug keystore, in which case release works as-is).

- [ ] **Step 4: Verify the restaurant name inside the APK**

Preferred (build-tools installed):

```powershell
& "$env:ANDROID_HOME\build-tools\<version>\aapt.exe" dump badging .\app\build\outputs\apk\release\app-release.apk | Select-String "application-label|package:"
```

Expected: `application-label='<Name> Rider'` and `package='com.resto.rider'` (spec D5: package id intentionally shared across clones).
Fallback if aapt unavailable: unzip the APK and confirm `res/values/strings.xml` is compiled
(absent in binary form) — in that case assert on the source `strings.xml` (already covered by
`STRICT_CLONE_CHECK=true node scripts/verify-clone-names.mjs`) and mark the APK-level check
as tool-blocked in the checklist.

- [ ] **Step 5: Sideload smoke test (manual)**

Install the APK on a device/emulator → launcher label shows `<Name> Rider` → login → an
order appears (rider flow unchanged). Record the result; if no device is available, mark as
pending-manual — do not claim done.

- [ ] **Step 6: Document the runbook**

Append to `docs/DEPLOY-CHECKLIST.md`:

```markdown
## Rider APK (per clone)
1. Clone must have `.env` with `CAPACITOR_SERVER_URL=https://<deploy>` (written by `npm run clone` if deployUrl was supplied — otherwise set it now).
2. `npm run build && npm run cap:sync`
3. `cd android && ./gradlew assembleRelease` (Windows: `.\gradlew.bat`)
4. Verify label: aapt dump badging → `<Restaurant> Rider`; package stays `com.resto.rider` (spec D5).
5. Sideload to the rider's phone; uninstall/reinstall if a previous restaurant's APK used the same package id.
```

- [ ] **Step 7: Commit**

```bash
git add docs/DEPLOY-CHECKLIST.md capacitor.config.ts
git commit -m "docs(android): APK build + name verification runbook (spec D5)"
```

(Only stage `capacitor.config.ts` if Step 2 required the `webDir` fix.)

---

### Task 3: Owner-facing trial-ended renewal screen

**Files:**
- Create: `src/components/admin/RenewalCard.tsx`
- Modify: `src/app/admin/login/page.tsx` (swap in the card when license is locked)
- Modify: `.env.example` (append `NEXT_PUBLIC_RENEWAL_UPI=`)
- Test: `src/tests/unit/components/RenewalCard.test.tsx`, `src/tests/unit/app/adminLoginPage.test.tsx`

**Interfaces:**
- Consumes: `getPublicLicenseState(): Promise<{ locked: boolean }>` (`src/app/actions/licenseActions.ts` — exists), `NEXT_PUBLIC_PLATFORM_WHATSAPP` (exists), new `NEXT_PUBLIC_RENEWAL_UPI`.
- Produces: renewal UI shown on `/admin/login` whenever `locked === true` (grace period still allows login — `locked` is false during grace, so behavior is unchanged there).

- [ ] **Step 1: Write the failing RenewalCard test**

`src/tests/unit/components/RenewalCard.test.tsx`:

```tsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import RenewalCard from '@/components/admin/RenewalCard';

describe('RenewalCard', () => {
  it('asks for ₹999 with a UPI deep link when UPI is configured', () => {
    render(<RenewalCard upiId="owner@upi" platformWhatsApp="919999999999" />);
    expect(screen.getByText(/₹999/)).toBeInTheDocument();
    const upi = screen.getByRole('link', { name: /pay with upi/i });
    expect(upi.getAttribute('href')).toContain('upi://pay?pa=owner@upi&am=999');
  });

  it('offers WhatsApp renewal when platform whatsapp is set', () => {
    render(<RenewalCard upiId="" platformWhatsApp="919999999999" />);
    const wa = screen.getByRole('link', { name: /whatsapp/i });
    expect(wa.getAttribute('href')).toContain('https://wa.me/919999999999');
    expect(wa.getAttribute('href')).toContain(encodeURIComponent('renew'));
  });

  it('renders without links when neither is configured', () => {
    render(<RenewalCard upiId="" platformWhatsApp="" />);
    expect(screen.getByText(/trial (has )?ended|subscription/i)).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/components/RenewalCard.test.tsx`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement `RenewalCard`**

```tsx
'use client';

export default function RenewalCard({ upiId, platformWhatsApp }: { upiId: string; platformWhatsApp: string }) {
  const upiHref = upiId
    ? `upi://pay?pa=${encodeURIComponent(upiId)}&am=999&tn=${encodeURIComponent('Go4Bite subscription renewal')}`
    : '';
  const waHref = platformWhatsApp
    ? `https://wa.me/${platformWhatsApp}?text=${encodeURIComponent('I have paid ₹999 — please reactivate my subscription.')}`
    : '';

  return (
    <div className="bg-white/[0.03] backdrop-blur-2xl border border-white/10 p-8 rounded-[2.5rem] shadow-2xl space-y-6 text-center">
      <h2 className="text-2xl font-black text-white">Trial ended</h2>
      <p className="text-gray-400 text-sm">
        Your subscription has expired. Pay <span className="text-white font-bold">₹999</span> to
        continue taking orders — everything resumes automatically after payment.
      </p>
      {upiHref && (
        <a href={upiHref} className="block w-full py-4 rounded-2xl bg-primary text-white font-black" data-testid="upi-link">
          Pay ₹999 with UPI
        </a>
      )}
      {waHref && (
        <a href={waHref} target="_blank" rel="noopener noreferrer" className="block text-green-400 underline text-sm" data-testid="wa-link">
          WhatsApp us after paying
        </a>
      )}
      {!upiHref && !waHref && (
        <p className="text-gray-500 text-xs">Contact support to renew.</p>
      )}
    </div>
  );
}
```

(Adjust the heading text matcher if the test regex needs both "Trial ended" and "subscription" — keep exactly the strings asserted.)

- [ ] **Step 4: Write the failing login-page test**

`src/tests/unit/app/adminLoginPage.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const licenseState = vi.fn();
vi.mock('@/app/actions/licenseActions', () => ({ getPublicLicenseState: (...a: unknown[]) => licenseState(...a) }));
vi.mock('@/app/actions/authActions', () => ({ login: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import AdminLoginPage from '@/app/admin/login/page';

describe('AdminLoginPage license states', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the renewal card when locked', async () => {
    licenseState.mockResolvedValue({ locked: true });
    render(<AdminLoginPage />);
    await waitFor(() => expect(screen.getByText(/trial ended/i)).toBeInTheDocument());
    expect(screen.queryByLabelText(/security password/i)).not.toBeInTheDocument();
  });

  it('shows the password form when not locked', async () => {
    licenseState.mockResolvedValue({ locked: false });
    render(<AdminLoginPage />);
    await waitFor(() => expect(screen.getByText(/enter the secret key/i)).toBeInTheDocument());
  });
});
```

(`Security Password` is the existing input's label text — if the current markup has no label
association, add `aria-label="Security Password"` to the input while editing the page; that is
also an accessibility win.)

- [ ] **Step 5: Run test to verify it fails**

Run: `npx vitest run src/tests/unit/app/adminLoginPage.test.tsx`
Expected: FAIL (page never calls `getPublicLicenseState`)

- [ ] **Step 6: Wire the page**

In `src/app/admin/login/page.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { getPublicLicenseState } from '@/app/actions/licenseActions';
import RenewalCard from '@/components/admin/RenewalCard';

const [locked, setLocked] = useState<boolean | null>(null);

useEffect(() => {
  getPublicLicenseState().then(s => setLocked(s.locked)).catch(() => setLocked(false));
}, []);
```

Render rules: while `locked === null` show nothing/form skeleton (keep it simple — render the
form but disabled is acceptable); once `locked === true`, replace the form card with:

```tsx
<RenewalCard
  upiId={process.env.NEXT_PUBLIC_RENEWAL_UPI || ''}
  platformWhatsApp={process.env.NEXT_PUBLIC_PLATFORM_WHATSAPP || ''}
/>
```

Keep the page header/branding. Also add to `.env.example` (license block, after `NEXT_PUBLIC_PLATFORM_WHATSAPP`):

```
# UPI VPA for the ₹999 renewal deep link on /admin/login when the trial is locked (spec D8)
NEXT_PUBLIC_RENEWAL_UPI=
```

- [ ] **Step 7: Full gate + commit**

Run: `npm run build && npm run test && npm run lint` → green.

```bash
git add src/components/admin/RenewalCard.tsx src/app/admin/login/page.tsx .env.example src/tests/unit
git commit -m "feat(trial): owner renewal card on /admin/login when license locked (spec D8)"
```

---

### Task 4: Trial lifecycle drill (expiry → lock → renewal surface)

**Files:**
- Create: `src/tests/integration/license/trial-lifecycle.drill.test.ts`
- Modify: `docs/owner-test-checklist.md` (append the manual trial drill)

**Interfaces:**
- Consumes: `createOrder` (`src/app/actions/orderActions.ts`), `login` (`src/app/actions/authActions.ts`), `getPublicLicenseState` (`licenseActions.ts`), `getLicenseState` (`src/lib/license.ts`), central `restaurants` row (live, via `supabaseAdmin` on `NEXT_PUBLIC_LICENSE_URL` + `CENTRAL_SUPABASE_SERVICE_ROLE_KEY` — same pattern as `src/tests/integration/license/locked-createorder.drill.test.ts`).

- [ ] **Step 1: Read the existing drill pattern**

Open `src/tests/integration/license/locked-createorder.drill.test.ts` and mirror its setup:
env assertions (fails loudly when license env is absent), central-row save/restore in
`afterAll`, mocked customer auth via `vi.mock('@/lib/auth')`, order cleanup (delete
`order_items` then `orders`). Reuse its `input` builder shape for a COD order.

- [ ] **Step 2: Write the drill**

`src/tests/integration/license/trial-lifecycle.drill.test.ts` (structure):

```ts
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
// ...same auth mocks + env guards as locked-createorder.drill.test.ts

// helpers (from @supabase/supabase-js against NEXT_PUBLIC_LICENSE_URL + CENTRAL key):
// getRow() / setExpiry(date: string | null)  -> update restaurants set plan_expiry where restaurant_id = NEXT_PUBLIC_RESTO_ID

describe('Trial lifecycle (spec §7: expiry-only ops)', () => {
  let originalExpiry: string | null = null;

  beforeAll(async () => { /* load row, save originalExpiry, ensure active=true */ });
  afterAll(async () => { /* restore originalExpiry + active, delete any created order */ });

  it('expiry +7 → license active → COD order succeeds', async () => {
    await setExpiry(daysFromNow(7));
    expect(await getLicenseState()).toBe('active');
    const result = await createOrder(makeCodInput());
    expect(result.success).toBe(true);
    // cleanup this order (items + order) immediately
  });

  it('expiry -5 (past 3-day grace) → locked → order refused with license message', async () => {
    await setExpiry(daysFromNow(-5));
    expect(await getLicenseState()).toBe('locked');
    const result = await createOrder(makeCodInput());
    expect(result.success).toBe(false);
    expect(result.error).toContain('temporarily unavailable');
  });

  it('locked → admin login refused AND public state reports locked (drives renewal card)', async () => {
    // still locked from previous step
    const loginResult = await login(process.env.ADMIN_PASSWORD || '');
    expect(loginResult.success).toBe(false);
    expect(await getPublicLicenseState()).toEqual({ locked: true });
  });

  it('renewed (+30) → active again → login works', async () => {
    await setExpiry(daysFromNow(30));
    expect(await getLicenseState()).toBe('active');
    const loginResult = await login(process.env.ADMIN_PASSWORD || '');
    expect(loginResult.success).toBe(true);
  });
});
```

Notes for the implementer:
- `getLicenseState()` caches `active/grace/fail_open` for 6h but **never caches `locked`**
  (`src/lib/license.ts` B1) — still set `LICENSE_CACHE_TTL_MS=0` (or the test's documented
  override from `src/tests/unit/lib/license.test.ts:108`) before each assertion to avoid a
  stale `active` from the first step leaking into the second.
- `createOrder` needs an available `menu_items` row + open operating hours (see
  `src/tests/integration/cod/offline-restaurant.test.ts` beforeAll) — copy that pre-check.
- Grace boundary: expiry is parsed as IST end-of-day; use −5 days to be safely past
  `GRACE_DAYS = 3`.

- [ ] **Step 3: Run the drill**

Run: `npm run test:license`
Expected: PASS against the live central license DB. This is the todo's
"set expiry +7 → order works → expiry passes → ordering locked" proof.

- [ ] **Step 4: Manual owner-facing check + checklist doc**

Append to `docs/owner-test-checklist.md`:

```markdown
## Trial lock (spec D8)
1. Set your central license plan_expiry to yesterday-5 → open /admin/login → "Trial ended" card with ₹999 UPI + WhatsApp (no password form).
2. Customer link shows the existing lock/call-us screen.
3. Restore plan_expiry = today+30 → /admin/login works again immediately (no cache wait > TTL; hard-refresh).
Decision: no "days left" badge — expiry-only ops + master tracker (spec D8).
```

- [ ] **Step 5: Full gate + commit**

Run: `npm run build && npm run test && npm run lint` → green (drill is excluded from the unit run by `vitest.config.ts` — that is expected).

```bash
git add src/tests/integration/license/trial-lifecycle.drill.test.ts docs/owner-test-checklist.md
git commit -m "test(trial): end-to-end expiry → lock → renewal-surface drill (spec D8)"
```

---

### Task 5: Definition-of-done sweep

**Files:** possibly `docs/DEPLOY-CHECKLIST.md`, `docs/handover-electron-implementation.md:29-30`

- [ ] **Step 1: Run the whole verification protocol**

```powershell
npm run lint
npm run build
npm run test
npm run test:cod:unit
python .opencode/scripts/checklist.py .
```
Expected: all green (per AGENTS.md verification protocol).

- [ ] **Step 2: Walk the todo "Definition of done" checklist**

- [ ] Fill form → clone → live link in under 5 minutes (onboarding plan Tasks 1-6)
- [ ] Customer browse + COD checkout + tracking (existing suite green)
- [ ] Owner login → orders → accept/prepare/dispatch (existing suite green)
- [ ] Desktop installer + rider APK show the right restaurant name (this plan Tasks 1-2)
- [ ] Trial locks ordering after expiry (this plan Task 4)

Record any item that cannot be verified here as an explicit known limitation — never as done.

- [ ] **Step 3: Fix stale docs referencing the retired toggle**

- `docs/handover-electron-implementation.md:29` says OnlineToggle writes
  `restaurant_settings.online_status` → change to `app_settings.delivery_enabled` (spec D1).
- Re-run `npm run test` after doc edits if any code-adjacent file changed.

- [ ] **Step 4: Commit**

```bash
git add docs/
git commit -m "docs: DOD sweep — trial drill checklist + retired toggle references"
```

---

## Self-review notes

- Spec coverage: D8 → Tasks 3-4 (renewal card, drill, no-badge decision recorded in spec §4
  and owner checklist); D9 → Task 1; todo P1 Electron items (standalone setting, copy step,
  installer with restaurant name) → Task 1; todo P1 Android items (re-sync, APK, name) → Task 2;
  todo P2 (owner trial screen, end-to-end trial confirmation, badge decision) → Tasks 3-4.
- Type consistency: `getPublicLicenseState(): Promise<{ locked: boolean }>` used unchanged;
  `RenewalCard({ upiId, platformWhatsApp })` signature identical in test and page wiring.
- Placeholders: none — every step carries runnable code or an exact command with expected output.
