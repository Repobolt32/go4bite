# Independent security & QA review — payout date + printer wired

**How to use this file:** give this file to the reviewer agent (e.g. "read
`docs/2026-10-18-independent-review-prompt.md` and perform the review exactly as
instructed"). The whole file is the prompt. It is self-contained.

---

You are an independent security and QA reviewer. Your job is to try to break the work
described below and report real, evidence-backed issues. You have read-only access to
the repo.

Repo: `/home/ubuntu/go4bite-new`
Branch: `master`
Commit range to review: `fd9b0b8..310a27f`
(`fd9b0b8` = baseline docs commit; the 14 commits after it are the work)
Head: `310a27f`

## IMPORTANT RULES

- Do NOT edit files, do NOT commit, do NOT push, do NOT install or upgrade packages.
- You may run read-only commands: `git show/diff/log`, `npm run lint`,
  `npx vitest run <files>`, `npm run test`, `npm run build`, `node --check`,
  `npm audit --omit=dev`.
- Do NOT run `npm run electron:build` (known to fail on this Linux/ARM64 host). Inspect
  the existing `release/` artifact instead.
- Report only what you can prove. Include the exact command/output or file:line for each
  finding. Say clearly whether an issue is introduced by this work or pre-existing.
- Distinguish "theoretical" from "exploitable in this app". If a finding requires an
  attacker who already has local admin or physical access, say so.

## WHAT WAS BUILT (plain English)

This is a restaurant ordering app (Next.js) with an Electron desktop wrapper.

**Feature 1 — "Next payout" line**

- The rider earnings screen now shows one line: "Next payout: <date>".
- The payout weekday comes from the env var `NEXT_PUBLIC_PAYOUT_WEEKDAY` (default Thursday).
- The date is calculated in IST (`Asia/Kolkata`), always the NEXT occurrence in the future
  (if today is payout day, it rolls to next week).
- It is display-only. No payout engine, ledger, or database change.

**Feature 2 — printer connection setting**

- Admin printer settings now offer two modes: Wireless and Wired.
- Wireless = network printer at a configured IP, port 9100. This path must be completely
  unchanged from before.
- Wired = USB printer already installed in Windows; the app refers to it by its exact
  Windows printer name and prints through the Windows print spooler using the
  `@thesusheer/electron-printer` native driver.
- Settings are saved as JSON in Electron's userData folder, now shaped
  `{ connectionType: "wireless"|"wired", ip?, printerName? }`. Old `{ ip }` configs must
  keep working (auto-migrated in memory).
- "Test Print" works in both modes.
- Errors must be actionable and never silent: wireless says "Printer offline at
  `<ip>:9100` ...", wired names the printer and says it is not reachable, unknown errors
  fall back to "Print failed: ...".
- After review, wired generic errors were changed to name the printer, and an empty
  caller-supplied config now fails fast instead of silently reusing the saved config.

## FILES TO FOCUS ON

- `src/lib/payout.ts`, `src/tests/unit/lib/payout.test.ts`,
  `src/tests/unit/payoutConfig.test.ts`
- `src/components/rider/EarningsView.tsx` (+ test)
- `.env.example`
- `electron/printer/printReceipt.js` (core printer logic)
- `electron/main.js`, `electron/preload.js` (IPC boundary)
- `src/components/admin/PrinterSettingsPanel.tsx` (+ test)
- `package.json`, `package-lock.json`
- `KNOWN-BUGS.md`

Do NOT expect changes in `electron/printer/bill.js`, `kot.js`, `format.js`,
`billMath.js` — prove they are untouched and that ESC/POS output is unchanged.

## HUNT FOR THESE SPECIFICALLY

### A. Electron / IPC security (highest priority)

1. The renderer can call `window.electronAPI.testPrint(config)`,
   `setPrintConfig(config)`, and `getPrintConfig()`. Treat the renderer as potentially
   compromised (XSS).
   - Can a malicious renderer write an arbitrary config or print arbitrary data?
   - Can `printerName` or `ip` reach a shell, a path, or a native API in a dangerous way?
   - Is there any path traversal, command injection, or SSRF-like abuse (e.g. pointing the
     wireless printer at an arbitrary host/port)?
   - Does `testPrint` accept a config object that bypasses validation?
2. Electron hardening: check `webPreferences` (`contextIsolation`, `nodeIntegration`,
   `sandbox`) and note that `main.js` appends `--no-sandbox` and `--disable-gpu-sandbox`.
   Assess the real impact and whether it is pre-existing or introduced here.
3. Error messages: `friendlyError` includes the raw native error string. Does it leak
   local paths/usernames or other sensitive host info to the UI?
4. Config file handling: malformed JSON, symlinks/TOCTOU, permissions, concurrent writes
   (double-click Save/Test Print).

### B. Printer correctness

5. Wireless behavior must be byte-identical to baseline (compare `printReceipt.js` with
   `fd9b0b8`/`63fbcbb`). Any accidental change in message, timeout, width, or printer type?
6. `validateIp` only checks the shape `x.x.x.x` — test `999.999.999.999`, `0.0.0.0`,
   `127.0.0.1`, leading zeros. Decide whether this matters.
7. Legacy configs: `{ ip }`, bare string, null, blank, unknown `connectionType`. Does
   anything crash or silently disable printing?
8. No silent failures: prove `printReceipt()` and `testPrint()` always resolve
   `{ ok: false, error: string }` and never throw, including when Electron's `app` is
   unavailable, the driver is missing, or the printer is offline.
9. Missing driver / printer renamed / printer unplugged: is the user message genuinely
   actionable? Does the empty-config path avoid reusing a stale saved config?

### C. Payout date correctness

10. Try to make `getNextPayoutDate` return a past date, today's date, or the wrong day:
    IST midnight boundaries, month/year rollover, leap day, invalid weekday values (e.g.
    99, -1, NaN), null/undefined `now`.
11. Parse env values: `""`, `"   "`, `"Thursday"`, `"THURSDAY"`, `"thursday"`, `"4"`,
    `"04"`, `"4.0"`, `"9"`, `"funday"`, emoji. Does whitespace-only silently mean Sunday?
    Is that acceptable?
12. `formatPayoutDate`: empty, invalid, `"2026-13-99"`. Must never throw.
13. The C4 test is a source-regex gate that bans `=== 0..6` in `payout.ts`. Try to bypass
    it with a hardcoded weekday written another way (switch, lookup table, coercion). Is
    the gate actually meaningful?

### D. Supply chain / packaging

14. `@thesusheer/electron-printer`: inspect `package.json`/lockfile/`node_modules`. Check
    integrity hashes, transitive deps, postinstall scripts, and the bundled win32 native
    binaries. It was installed on Linux with `--ignore-scripts`; reason about what runs on
    a Windows install. Do not install anything.
15. Check `release/win-arm64-unpacked` for unintended content: `.env` files, source maps,
    secrets, dev dependencies, or paths that should not ship. The `files` allowlist was
    changed to explicitly include the driver; verify `asarUnpack` and the allowlist agree.
16. `npm audit --omit=dev` (report only; do not fix).

### E. Template / repo hygiene

17. Grep the changed files for restaurant-specific names, coordinates, IDs, URLs, or other
    hardcoded tenant values (the template must stay restaurant-neutral).
18. Check whether any test is a tautology, over-mocked (asserting mocks instead of real
    behavior), or missing the negative case that matters.
19. Note anything odd in git history (e.g. scratch/report files that were committed then
    removed).

## KNOWN IMPERFECTIONS (confirm severity; don't just repeat them)

- `parsePayoutWeekday('   ')` returns 0 (Sunday), not the Thursday default.
- `validateIp` does not range-check octets.
- The C4 source gate only bans one literal pattern.
- The printer settings tests do not assert `aria-pressed` / disabled states / error toasts.
- The final fix-wave commit accidentally included a scratch report; it was untracked in
  `310a27f` (still in history, not in the tree).
- `release/` artifacts exist from a partially successful Windows build.

## OUTPUT FORMAT

1. **Executive summary:** is this safe to merge? Biggest risk in one paragraph.
2. **Findings**, ordered by severity (Critical / High / Medium / Low / Info). For each:
   - file:line (or command)
   - what is wrong
   - impact / realistic attack or failure scenario
   - proof (command + output, or exact code path)
   - recommended fix
   - introduced by this work or pre-existing
3. **Verified-safe checklist:** what you tried that did NOT break, and how you proved it.
4. **Test/verification gaps** you found.
5. **Anything you declined to judge** and why.

Be adversarial but accurate. No vague findings, no invented CVEs, no "looks fine" without
evidence.
