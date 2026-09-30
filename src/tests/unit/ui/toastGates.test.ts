import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function stripComments(line: string): string {
  const normalized = line.replace(/\r$/, '');
  return normalized
    .replace(/\{\/\*.*?\*\/\s*$/, '')
    .replace(/\/\*.*?\*\//g, '')
    .replace(/\/\/.*/, '');
}

const SURFACES = [
  join(process.cwd(), 'src', 'components', 'admin'),
  join(process.cwd(), 'src', 'components', 'owner'),
  join(process.cwd(), 'src', 'components', 'rider'),
  join(process.cwd(), 'src', 'app', 'admin'),
  join(process.cwd(), 'src', 'app', 'rider'),
];

describe('BUG-025: admin/owner/rider surfaces use toasts, not alert()', () => {
  it('contains no live alert() calls', () => {
    const offenders: string[] = [];
    for (const dir of SURFACES) {
      for (const file of walk(dir)) {
        if (!/\.(tsx|ts)$/.test(file) || file.includes('.test.')) continue;
        const lines = readFileSync(file, 'utf8').split('\n');
        lines.forEach((line, i) => {
          if (/\balert\(/.test(stripComments(line))) {
            offenders.push(`${relative(process.cwd(), file)}:${i + 1}`);
          }
        });
      }
    }
    expect(offenders).toEqual([]);
  });

  it('toast infra exists and is wired into the root layout', () => {
    const provider = readFileSync(
      join(process.cwd(), 'src', 'components', 'ui', 'ToastProvider.tsx'),
      'utf8'
    );
    expect(provider).toContain('export function ToastProvider');
    expect(provider).toContain('export function useToast');
    const root = readFileSync(join(process.cwd(), 'src', 'app', 'layout.tsx'), 'utf8');
    expect(root).toContain('<ToastProvider>');
  });
});
