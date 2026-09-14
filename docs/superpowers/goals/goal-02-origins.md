# Goal 2 — Env-Driven Origins (next.config, electron, capacitor) + `.env.example`

**Wave:** 1 (no dependencies — run in parallel with Goals 1, 3, 4, 6)

## Objective

Remove every baked deployment domain (`<DEPLOY-DOMAIN>.vercel.app`, `192.168.29.229`, `trycloudflare`) from `next.config.ts`, `electron/main.js`, and the Capacitor config so each restaurant deploy is configured purely by env vars. Document all new vars in `.env.example`.

## Execute

Follow **Task 2 (lines 237–354)** of `docs/superpowers/plans/2026-09-12-multi-restaurant-template.md` step by step. Do not skip steps. Full spec context: `docs/superpowers/specs/2026-09-12-multi-restaurant-template-design.md`.

## Constraints

- TypeScript strict, no `any`. Placeholders only — never commit real credentials.
- Touch ONLY the files in Task 2's **Files** block.
- **Pre-approved deletion:** `capacitor.config.json` → replaced by `capacitor.config.ts` with all fields preserved (approved in the design spec, §5). This is the ONLY file this goal may delete. Anything else → stop and report.
- `.env.example` additions are APPENDED to the existing `# Restaurant config` section — do not rewrite other sections. (Goal 4 owns the `NEXT_PUBLIC_LICENSE_*` lines' semantics; keep the exact names from Task 2 Step 4 so both goals agree.)

## Verification criteria (all must pass — show command output as evidence)

1. `npm run lint` → exit 0.
2. `npm run build` → succeeds.
3. Baked-domain sweep — run and show empty output:
   ```powershell
   Select-String -Pattern "goodrest-claude|192\.168\.29\.229|trycloudflare" next.config.ts, electron/main.js, capacitor.config.ts
   ```
4. `Test-Path capacitor.config.json` → False; `Test-Path capacitor.config.ts` → True, and the `.ts` preserves the old file's `webDir`/`server.cleartext` values.
5. `Select-String -Pattern "NEXT_PUBLIC_RESTO_NAME|NEXT_PUBLIC_ALLOWED_ORIGINS|NEXT_PUBLIC_LICENSE_URL|CAPACITOR_APP_ID" .env.example` → all present with placeholder (non-secret) values.
6. `git log --oneline -1` shows `feat: env-driven allowed origins, electron title/URL, capacitor config`, and `git status --porcelain` is clean.

## Success criteria

- `next.config.ts` server-action origins + all 7 rider CSP entries derive from `NEXT_PUBLIC_ALLOWED_ORIGINS` (comma-separated), keeping the localhost/`*.vercel.app` dev defaults.
- Electron window title/tray tooltip show the restaurant name; prod URL comes from `ELECTRON_SERVER_URL`.
- Rider APK identity/URL comes from `CAPACITOR_APP_ID` / `CAPACITOR_SERVER_URL`.
