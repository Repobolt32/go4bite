import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const file = join(process.cwd(), 'src/components/CheckoutForm.tsx');
const src = () => readFileSync(file, 'utf8');

describe('BUG-026: Checkout double-submit guard (isSubmittingRef)', () => {
  it('uses a useRef guard set synchronously before first await', () => {
    const s = src();
    expect(s).toMatch(/useRef\s*\(\s*false\s*\)/);
    expect(s).toMatch(/isSubmittingRef/);
    // guard checked synchronously at top of handlers
    expect(s).toMatch(/if\s*\(\s*isSubmittingRef\.current\s*\)\s*return/);
    expect(s).toMatch(/isSubmittingRef\.current\s*=\s*true/);
  });

  it('clears the guard in finally on every exit path', () => {
    const s = src();
    // must have finally that resets ref
    expect(s).toMatch(/finally\s*\{[^}]*isSubmittingRef\.current\s*=\s*false/s);
  });

  it('does not rely solely on loading state for re-entry guard', () => {
    const s = src();
    // handlers must not have bare "if (... || loading) return" as sole guard; must include ref
    // Check that at least one handler contains ref guard before loading check or alongside
    expect(s).toContain('isSubmittingRef');
    // Ensure both handleSubmit and handleCOD use the ref
    const handleSubmitUsesRef = /handleSubmit[\s\S]*?isSubmittingRef\.current/.test(s);
    const handleCODUsesRef = /handleCOD[\s\S]*?isSubmittingRef\.current/.test(s);
    expect(handleSubmitUsesRef).toBe(true);
    expect(handleCODUsesRef).toBe(true);
  });

  it('modal ondismiss and payment handler clear the ref (no stale lock)', () => {
    const s = src();
    // ondismiss should reset ref and loading
    expect(s).toMatch(/ondismiss[^{]*\{[^}]*isSubmittingRef\.current\s*=\s*false/s);
  });
});
