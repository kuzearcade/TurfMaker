import { existsSync, readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
// @ts-expect-error plain JS module without types
import { trivialWindow, RomIndex } from '../tools/audit-lib.mjs';

const bytes = (a: number[]) => new Uint8Array(a);
function rand(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n); let x = seed >>> 0;
  for (let i = 0; i < n; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; out[i] = x >>> 24; }
  return out;
}

describe('ROM audit window filters', () => {
  it('skips arithmetic progressions', () => {
    expect(trivialWindow(bytes(Array.from({ length: 16 }, (_, i) => (0xf0 + 3 * i) & 255)), 0)).toBe(true);   // byte stride, wraps
    const words = [0x10fe, 0x10ff, 0x1080, 0x1181, 0x1182, 0x1183, 0x1184, 0x1185];                        // low byte wraps/carries
    expect(trivialWindow(bytes(words.flatMap(w => [w >> 8, w & 255])), 0)).toBe(true);
    expect(trivialWindow(bytes(words.flatMap(w => [w & 255, w >> 8])), 0)).toBe(true);                      // little endian
    const w2 = Array.from({ length: 9 }, (_, i) => 0x0100 + 0x0120 * i);                                   // constant word stride
    expect(trivialWindow(bytes(w2.flatMap(w => [w >> 8, w & 255])).subarray(1), 0)).toBe(true);            // odd phase
  });
  it('skips alphabet and digit runs', () => {
    // built at run time so this file itself holds no text the audit could match
    const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    const b64 = [...range(65, 90), ...range(97, 122), ...range(48, 57), 43, 47];
    expect(trivialWindow(bytes(b64.slice(20, 36)), 0)).toBe(true);    // upper -> lower
    expect(trivialWindow(bytes(b64.slice(46, 62)), 0)).toBe(true);    // lower -> digits
    expect(trivialWindow(bytes(b64.slice(48, 64)), 0)).toBe(true);    // digits -> +/
    const order = [3, 11, 0, 7, 14, 2, 9, 5, 12, 1, 15, 8, 4, 10, 6, 13];
    const shuffled = order.map(i => b64[i]!);
    expect(trivialWindow(bytes(shuffled), 0)).toBe(false);
  });
  it('skips mostly-zero windows and 32-bit counters', () => {
    const counter = Array.from({ length: 4 }, (_, i) => [0, 0, 0, i + 1]).flat();
    expect(trivialWindow(bytes(counter), 0)).toBe(true);
    const d = Array.from({ length: 4 }, (_, i) => { const v = 0x12345678 + 0x01020304 * i; return [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; }).flat();
    expect(trivialWindow(bytes(d), 0)).toBe(true);
  });
  it('keeps ordinary data', () => {
    expect(trivialWindow(rand(16, 7), 0)).toBe(false);
  });
  it('still finds a planted copy', () => {
    const rom = rand(1 << 16, 1234);
    const idx = new RomIndex(16); idx.add('fake.p1', rom);
    const host = rand(5000, 99);
    host.set(rom.subarray(0x2345, 0x2345 + 24), 1000);
    const m = idx.findMatch(host);
    expect(m).not.toBeNull();
    expect(m.rom).toBe('fake.p1');
    expect(idx.findMatch(rand(5000, 98))).toBeNull();
    // a planted counting table or alphabet is not reported
    const gen = new Uint8Array(4096); gen.set(Array.from({ length: 64 }, (_, i) => i), 100);
    const idx2 = new RomIndex(16); idx2.add('table', gen.subarray(96, 200));
    expect(idx2.findMatch(Uint8Array.from({ length: 64 }, (_, i) => i))).toBeNull();
  });
  const ROM = process.env.NTM_ROM ?? 'mame_roms/turfmast.zip';
  it.skipIf(!existsSync(ROM))('catches a run copied from the real ROM (read at test time, never stored)', () => {
    const z = unzipSync(new Uint8Array(readFileSync(ROM)));
    const p1 = Object.entries(z).find(([n]) => /p1\.p1$/i.test(n))![1];
    const idx = new RomIndex(); idx.add('p1', p1);
    const host = rand(4096, 5);
    let at = 0x40000; while (trivialWindow(p1, at) || trivialWindow(p1, at + 8)) at += 8;
    host.set(p1.subarray(at, at + 24), 777);
    expect(idx.findMatch(host)?.rom).toBe('p1');
  });
});
