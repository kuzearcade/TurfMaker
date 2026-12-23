// Synthetic tests for course names and tile ownership (no ROM data).
import { P1Image } from '../src/core/rom/p1';
import { FreeSpaceAllocator } from '../src/core/rom/alloc';
import {
  writeBestScoreName, readBestScoreName, writeYardage, readYardage, formatYardage, holeYardage,
  encodeMemcardName, writeMemcardName, readMemcardName, NameError, BEST_SCORE_NAMES, MEMCARD_NAME_PTRS,
  longRefs, defaultIdentityAllocator,
} from '../src/core/identity';
import { bigGlyphTile, BIG_FONT_CHARS } from '../src/core/artgen/font';
import type { Hole } from '../src/core/course/types';

const blank = () => P1Image.fromFile(new Uint8Array(0x200000));

describe('best-score names', () => {
  it('writes 0xFE-terminated, 0xFF-padded records and reads them back', () => {
    const p = blank();
    writeBestScoreName(p, 1, 'WOODY');
    expect(readBestScoreName(p, 1)).toBe('WOODY');
    const b = BEST_SCORE_NAMES + 9;
    expect([5, 6, 7, 8].map(i => p.u8(b + i))).toEqual([0xfe, 0xff, 0xff, 0xff]);
    writeBestScoreName(p, 2, 'ABCDEFGH');
    expect(readBestScoreName(p, 2)).toBe('ABCDEFGH');
    expect(readBestScoreName(p, 1)).toBe('WOODY');
  });
  it('rejects bad names', () => {
    const p = blank();
    expect(() => writeBestScoreName(p, 0, '')).toThrow(NameError);
    expect(() => writeBestScoreName(p, 0, 'TOOLONGNAME')).toThrow(NameError);
    expect(() => writeBestScoreName(p, 0, 'lower')).toThrow(NameError);
  });
});

describe('memory-card names', () => {
  it('encodes big-font tile words ending in 0xFFFF', () => {
    expect(encodeMemcardName('AB', undefined)).toEqual([bigGlyphTile(0), bigGlyphTile(1), 0xffff]);
    expect(() => encodeMemcardName('A B', undefined)).toThrow(NameError);
    expect(encodeMemcardName('A B', 0xb5e)[1]).toBe(0xb5e);
  });
  it('rewrites in place when it fits and relocates when it does not', () => {
    const p = blank(); const s1 = new Uint8Array(0x20000); // all blank: every tile pair is a usable space
    p.w32(MEMCARD_NAME_PTRS, 0x86000);
    [bigGlyphTile(BIG_FONT_CHARS['U']!), bigGlyphTile(BIG_FONT_CHARS['S']!), bigGlyphTile(0), 0xffff].forEach((w, i) => p.w16(0x86000 + 2 * i, w));
    expect(readMemcardName(p, 0)).toBe('USA');
    expect(writeMemcardName(p, 0, 'ABC', s1)).toBe(0x86000);
    expect(readMemcardName(p, 0)).toBe('ABC');
    expect(() => writeMemcardName(p, 0, 'LONGER NAME', s1)).toThrow(NameError);
    const alloc = new FreeSpaceAllocator([{ start: 0xca000, end: 0xcb000 }]);
    const a = writeMemcardName(p, 0, 'LONGER NAME', s1, alloc);
    expect(a).toBe(0xca000);
    expect(p.u32(MEMCARD_NAME_PTRS)).toBe(0xca000);
    expect(readMemcardName(p, 0)).toBe('LONGER NAME');
  });
});

describe('yardage', () => {
  it('formats three characters with a leading space under 100', () => {
    expect(formatYardage(87)).toBe(' 87');
    expect(formatYardage(1234)).toBe('999');
    const p = blank();
    writeYardage(p, 3, 18, 456);
    expect(readYardage(p, 3, 18)).toBe('456');
  });
  it('estimates tee to pin distance in yards', () => {
    const h = { objects: [{ type: 7, flags: 0, x: 100, y: 900 }], pins: Array(8).fill({ x: 100, y: 100 }) } as unknown as Hole;
    expect(holeYardage(h)).toBe(200);
  });
});

describe('tile ownership helpers', () => {
  it('finds every reference to a long', () => {
    const p = blank();
    p.w32(0x1000, 0x9e33e); p.w32(0x250000, 0x9e33e);
    expect(longRefs(p, [0x9e33e]).get(0x9e33e)).toEqual([0x1000, 0x250000]);
  });
  it('builds the default allocator from the zero tail', () => {
    const p = blank(); p.w8(0x260000, 1);
    const a = defaultIdentityAllocator(p);
    const r = a.report().freeRanges;
    expect(r[0]!.start).toBeGreaterThan(0x260000);
    expect(r[0]!.end).toBe(0x300000);
  });
});
