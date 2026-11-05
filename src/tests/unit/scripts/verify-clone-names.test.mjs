import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT = path.resolve(process.cwd(), 'scripts/verify-clone-names.mjs');
const dirs = [];

function makeCloneDir(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clone-verify-'));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'go4bite-spice-garden',
    build: { appId: 'com.spicegarden.dashboard', productName: 'Spice Garden Dashboard' },
  }));
  const env = {
    NEXT_PUBLIC_RESTO_NAME: 'Spice Garden',
    NEXT_PUBLIC_RESTO_ID: 'spice-garden',
    NEXT_PUBLIC_RESTO_LAT: '18.52',
    NEXT_PUBLIC_RESTO_LNG: '73.85',
    ADMIN_PASSWORD: 'correct-horse-battery',
    JWT_SECRET: 'a'.repeat(48),
    CRON_SECRET: 'b'.repeat(48),
    NEXT_PUBLIC_SUPABASE_URL: 'https://abcdefghijklm.supabase.co',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abcdefghijklmnop',
    SUPABASE_SECRET_KEY: 'sb_secret_abcdefghijklmnop',
    ...overrides,
  };
  fs.writeFileSync(path.join(dir, '.env'), Object.entries(env).map(([key, value]) => `${key}=${value}`).join('\n'));
  return dir;
}

function run(dir, env = {}) {
  return spawnSync(process.execPath, [SCRIPT], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, STRICT_CLONE_CHECK: 'true', ...env },
  });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('verify-clone-names', () => {
  it('passes a fully configured clone', () => {
    const result = run(makeCloneDir());
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('.env: OK');
  });

  it('fails on literal undefined values even without strict mode', () => {
    const result = run(makeCloneDir({ ADMIN_PASSWORD: 'undefined' }), { STRICT_CLONE_CHECK: '' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('ADMIN_PASSWORD');
  });

  it('fails on a non-supabase URL', () => {
    const result = run(makeCloneDir({ NEXT_PUBLIC_SUPABASE_URL: 'https://example.com' }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('NEXT_PUBLIC_SUPABASE_URL');
  });

  it('fails when publishable and secret keys are swapped', () => {
    const result = run(makeCloneDir({
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_abcdefghijklmnop',
      SUPABASE_SECRET_KEY: 'sb_publishable_abcdefghijklmnop',
    }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
    expect(result.stderr).toContain('SUPABASE_SECRET_KEY');
  });

  it('fails when the required env file is missing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clone-verify-'));
    dirs.push(dir);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'go4bite-spice-garden' }));
    const result = run(dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('.env not found');
  });
});
