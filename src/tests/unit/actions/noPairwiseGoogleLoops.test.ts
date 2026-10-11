import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

describe('no per-pair Google loops (BUG-061)', () => {
  const ownerActions = read('../../../../src/app/actions/ownerActions.ts');
  const riderActions = read('../../../../src/app/actions/riderActions.server.ts');

  it('ownerActions no longer calls getGoogleMapsRouteData pairwise', () => {
    expect(ownerActions).not.toMatch(/getGoogleMapsRouteData\s*\(/);
  });

  it('riderActions no longer calls getGoogleMapsRouteData pairwise', () => {
    expect(riderActions).not.toMatch(/getGoogleMapsRouteData\s*\(/);
  });

  it('both batch paths route through resolveBatchGate', () => {
    expect(ownerActions).toMatch(/resolveBatchGate\(/);
    expect(riderActions).toMatch(/resolveBatchGate\(/);
  });
});
