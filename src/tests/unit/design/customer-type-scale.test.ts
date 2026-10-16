import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const card = readFileSync(resolve('src/components/MenuItemCard.tsx'), 'utf8');
const tabs = readFileSync(resolve('src/components/CategoryTabs.tsx'), 'utf8');

describe('customer surface — compact type scale', () => {
  it('MenuItemCard dish name uses the compact 15px size (not 17px)', () => {
    expect(card).toContain('text-[15px]');
    expect(card).not.toContain('text-[17px]');
  });

  it('MenuItemCard muted labels use 11px (not 10px)', () => {
    expect(card).not.toContain('text-[10px]');
  });

  it('CategoryTabs pills use the compact 13px size (not 14px)', () => {
    expect(tabs).toContain('text-[13px]');
    expect(tabs).not.toContain('text-[14px]');
  });
});
