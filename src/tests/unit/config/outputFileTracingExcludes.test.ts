import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const nextConfig = readFileSync(resolve(__dirname, '../../../../next.config.ts'), 'utf8');

describe('outputFileTracingExcludes (BUG-062)', () => {
  it('is configured as a top-level option with an all-routes key', () => {
    expect(nextConfig).toMatch(/outputFileTracingExcludes\s*:\s*\{/);
    expect(nextConfig).toMatch(/'\*'\s*:\s*\[/);
  });

  it('excludes every non-runtime tree', () => {
    for (const dir of ['supabase', 'docs', '.planning', 'scripts', 'src/tests', 'tests', 'android', 'electron', 'public', 'playwright-report', 'test-results']) {
      expect(nextConfig).toContain(`'${dir}/**'`);
    }
  });
});
