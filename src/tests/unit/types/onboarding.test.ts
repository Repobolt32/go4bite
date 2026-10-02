import { describe, it, expect } from 'vitest';
import { validateOnboardingInput, slugifyResto } from '@/types/onboarding';

const valid = {
  slug: 'spice-garden', name: 'Spice Garden', tagline: 'Fresh & Fast', city: 'Pune',
  phone: '+919812345678', lat: 18.52, lng: 73.85, radiusKm: 7, trialDays: 7,
  adminPassword: 'correct-horse-battery', supabaseUrl: 'https://abc.supabase.co',
  supabasePublishableKey: 'pub', supabaseSecretKey: 'sec',
};

describe('validateOnboardingInput', () => {
  it('accepts a minimal valid payload', () => expect(validateOnboardingInput(valid)).toEqual([]));
  it('rejects bad slug', () =>
    expect(validateOnboardingInput({ ...valid, slug: 'Bad Slug!' })).toContain('slug'));
  it('rejects radius out of range', () =>
    expect(validateOnboardingInput({ ...valid, radiusKm: 51 })).toContain('radiusKm'));
  it('rejects trialDays < 1 or > 90', () => {
    expect(validateOnboardingInput({ ...valid, trialDays: 0 })).toContain('trialDays');
    expect(validateOnboardingInput({ ...valid, trialDays: 91 })).toContain('trialDays');
  });
  it('rejects non-https supabase url', () =>
    expect(validateOnboardingInput({ ...valid, supabaseUrl: 'http://x.co' })).toContain('supabaseUrl'));
  it('rejects short admin password', () =>
    expect(validateOnboardingInput({ ...valid, adminPassword: 'short' })).toContain('adminPassword'));
  it('rejects missing name', () =>
    expect(validateOnboardingInput({ ...valid, name: '' })).toContain('name'));
});

describe('slugifyResto', () => {
  it('lowercases and hyphenates', () => expect(slugifyResto('Spice Garden')).toBe('spice-garden'));
  it('strips invalid chars', () => expect(slugifyResto('Biryani & Co! 2024')).toBe('biryani-co-2024'));
});
