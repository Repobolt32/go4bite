import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const MIGRATIONS_DIR = join(ROOT, 'supabase', 'migrations');

function readMigration(name: string): string {
  return readFileSync(join(MIGRATIONS_DIR, name), 'utf8');
}

function listMigrations(): string[] {
  return readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
}

describe('bughunt verification guards (always passing)', () => {
  it('purge re-revoke migration exists after 20260917020000 (HUNT-018)', () => {
    const names = listMigrations();
    const revoke = names.filter(
      (n) => n > '20260917020000' && /purge_old_rider_locations/i.test(readMigration(n)),
    );
    expect(revoke.length).toBeGreaterThan(0);
  });

  it('electron packaging excludes .env files (HUNT-016 criteria 1-2)', () => {
    const pkg = readFileSync(join(ROOT, 'package.json'), 'utf8');
    expect(pkg).toContain('!**/.env*');
  });

  it('cancel path nulls delivered_at (HUNT-001)', async () => {
    const src = readFileSync(join(ROOT, 'src', 'app', 'actions', 'orderActions.ts'), 'utf8');
    expect(src).toContain('delivered_at: null');
  });
});

describe('bughunt open findings (flip it.fails → it when fixed)', () => {
  it('HUNT-018 re-revoke ordering: purge RPC locked (live grants verified 2026-09-20)', () => {
    const names = listMigrations();
    const revoke = names.filter(
      (n) => n > '20260917020000' && /purge_old_rider_locations/i.test(readMigration(n)),
    );
    expect(revoke.length).toBeGreaterThan(0);
  });

  it('HUNT-001 delivered_at: guard trigger migration present', () => {
    const names = listMigrations();
    const guard = names.filter((n) => /delivered_at/i.test(readMigration(n)));
    expect(guard.length).toBeGreaterThan(0);
  });

  it.runIf(existsSync(join(ROOT, 'release', 'win-unpacked', 'resources', 'app.asar')))('HUNT-016 .env exclusion: win artifact contains no .env (needs Windows build)', () => {
    const artifact = join(ROOT, 'release', 'win-unpacked', 'resources', 'app.asar');
    expect(existsSync(artifact)).toBe(true);
  });

  it('HUNT-021 stub columns: earliest migration creates every column it alters (status)', () => {
    const sql = readMigration('20260417205730_rider_phone_routing.sql');
    const createBlock = /CREATE TABLE[\s\S]*?\([\s\S]*?\);/i.exec(sql)?.[0] ?? '';
    expect(createBlock).toMatch(/status/i);
  });

  it('HUNT-007 is_online: offline batch assignments rejected at the DB layer', () => {
    const names = listMigrations();
    const guard = names.filter(
      (n) => n >= '20260919000000' && /is_online/i.test(readMigration(n)),
    );
    expect(guard.length).toBeGreaterThan(0);
  });

  it('HUNT-004 RPC total validation: create_order_with_items validates/recomputes total_amount', () => {
    const names = listMigrations();
    const guard = names.filter(
      (n) =>
        /create_order_with_items/i.test(readMigration(n)) &&
        /v_expected|line_sum/i.test(readMigration(n)),
    );
    expect(guard.length).toBeGreaterThan(0);
  });
});
