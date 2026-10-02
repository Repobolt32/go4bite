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
