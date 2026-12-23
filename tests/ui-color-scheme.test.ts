import { describe, it, expect } from 'vitest';
import { parsePref, resolveScheme, nextPref, readPref, writePref, SCHEME_KEY, SCHEME_PREFS } from '../src/ui/color-scheme';

class Mem { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); } }

describe('colour scheme', () => {
  it('auto follows the system setting; explicit choices win', () => {
    expect(resolveScheme('auto', true)).toBe('dark');
    expect(resolveScheme('auto', false)).toBe('light');
    expect(resolveScheme('light', true)).toBe('light');
    expect(resolveScheme('dark', false)).toBe('dark');
  });
  it('parses unknown or missing values as auto', () => {
    expect(parsePref(null)).toBe('auto');
    expect(parsePref('blue')).toBe('auto');
    expect(parsePref('light')).toBe('light');
    expect(parsePref('dark')).toBe('dark');
  });
  it('cycles Auto -> Light -> Dark -> Auto', () => {
    expect(SCHEME_PREFS).toEqual(['auto', 'light', 'dark']);
    expect(nextPref('auto')).toBe('light');
    expect(nextPref('light')).toBe('dark');
    expect(nextPref('dark')).toBe('auto');
  });
  it('persists the choice', () => {
    const s = new Mem();
    expect(readPref(s)).toBe('auto');
    writePref('dark', s);
    expect(s.getItem(SCHEME_KEY)).toBe('dark');
    expect(readPref(s)).toBe('dark');
    s.setItem(SCHEME_KEY, 'garbage');
    expect(readPref(s)).toBe('auto');
  });
  it('survives storage that throws', () => {
    const bad = { getItem(): string | null { throw new Error('blocked'); }, setItem(): void { throw new Error('blocked'); } };
    expect(readPref(bad)).toBe('auto');
    expect(() => writePref('light', bad)).not.toThrow();
  });
  it('index.html applies the same key before first paint', async () => {
    const { readFileSync } = await import('node:fs');
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html).toContain("localStorage.getItem('" + SCHEME_KEY + "')");
    expect(html).toContain('prefers-color-scheme: dark');
  });
});
