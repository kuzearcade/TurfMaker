import { P1Image, P1_SIZE } from '../src/core/rom/p1';
import { FreeSpaceAllocator } from '../src/core/rom/alloc';
import {
  buildThemeCode, identityThemeTable, VISUAL_LOAD_SITES, VISUAL_CMP_SITES, MUSIC_LOAD_SITES, CodeBuf, moveWAbsToD,
  buildTreeHook, TREE_SITE, checkTreeSite, THEME_TABLE_SIZE,
} from '../src/core/patches';
import { applyThemes } from '../src/core/export/themes';
import { addCanopySites } from './patches-synth';

/** Synthetic image holding only the instruction forms the patches look for (no game data). */
function synthetic(): P1Image {
  const p = P1Image.fromFile(new Uint8Array(P1_SIZE));
  for (const s of [...VISUAL_LOAD_SITES, ...MUSIC_LOAD_SITES]) { const c = new CodeBuf(s.addr); moveWAbsToD(c, 0x10d4b8, s.reg); p.write(s.addr, c.bytes()); }
  for (const s of VISUAL_CMP_SITES) { p.w16(s.addr, 0x0c79); p.w16(s.addr + 2, s.k); p.w32(s.addr + 4, 0x10d4b8); }
  [0x3029, 0x0004, 0xb042, 0x6e00, 0x0040, 0x3801].forEach((w, i) => p.w16(TREE_SITE + 2 * i, w));
  addCanopySites(p);
  return p;
}
const hole = (types: number[]) => ({ objects: types.map(t => ({ type: t, flags: 0, x: 0, y: 0 })) }) as never;

describe('theme patch', () => {
  it('lays out tables then routines and patches every site with a jsr', () => {
    const t = buildThemeCode(0xcb000, identityThemeTable(), identityThemeTable());
    expect(t.bytes.length).toBeGreaterThan(2 * THEME_TABLE_SIZE);
    expect(Array.from(t.bytes.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(t.bytes[32]).toBe(1);
    expect(t.sites).toHaveLength(VISUAL_LOAD_SITES.length + VISUAL_CMP_SITES.length + MUSIC_LOAD_SITES.length);
    for (const s of t.sites) { expect(s.bytes[0]).toBe(0x4e); expect(s.bytes[1]).toBe(0xb9); }
    expect(t.sites.filter(s => s.bytes.length === 8).every(s => s.bytes[6] === 0x4e && s.bytes[7] === 0x71)).toBe(true);
  });
  it('applyThemes writes nothing when no themes are chosen', () => {
    const base = synthetic(), img = base.clone();
    const r = applyThemes(base, img, [{ slot: 0, holes: [hole([0xa])] }], new FreeSpaceAllocator([{ start: 0xcb000, end: 0xcc000 }]));
    expect(r.patches).toEqual([]);
    expect(img.bytes).toEqual(base.bytes);
  });
  it('per-hole visual theme installs the routines and fills the slot row', () => {
    const base = synthetic(), img = base.clone();
    const per = Array.from({ length: 18 }, (_, i) => (i % 2 ? 2 : 3));
    const r = applyThemes(base, img, [{ slot: 0, holes: [], theme: { visual: per } }], new FreeSpaceAllocator([{ start: 0xcb000, end: 0xcc000 }]));
    expect(r.issues.filter(i => i.level === 'error')).toEqual([]);
    expect(img.u8(0xcb000 + 1)).toBe(3);   // slot 0 hole 1
    expect(img.u8(0xcb000 + 2)).toBe(2);   // slot 0 hole 2
    expect(img.u8(0xcb000 + 32 + 5)).toBe(1); // slot 1 unchanged
    expect(img.u16(0x63f38)).toBe(0x4eb9);
    expect(img.u16(0x58862)).not.toBe(0x4eb9); // music untouched
  });
  it('rejects bad theme values and a ROM without the expected instruction', () => {
    const base = synthetic();
    expect(applyThemes(base, base.clone(), [{ slot: 1, holes: [], theme: { visual: 7 } }], new FreeSpaceAllocator([{ start: 0xcb000, end: 0xcc000 }])).issues[0]!.level).toBe('error');
    const bad = synthetic(); bad.w16(0x63f38, 0);
    expect(applyThemes(bad, bad.clone(), [{ slot: 1, holes: [], theme: { visual: 2 } }], new FreeSpaceAllocator([{ start: 0xcb000, end: 0xcc000 }])).issues.some(i => i.code === 'theme-site')).toBe(true);
  });
  it('per-slot tables copy the chosen course entry', () => {
    const base = synthetic(); base.w16(0x77662 + 2 * 3, 0x1234);
    const img = base.clone();
    applyThemes(base, img, [{ slot: 0, holes: [], theme: { voice: 3 } }], new FreeSpaceAllocator([{ start: 0xcb000, end: 0xcc000 }]));
    expect(img.u16(0x77662)).toBe(0x1234);
  });
});

describe('tree patch', () => {
  it('hook table maps tree types to their own shapes', () => {
    const h = buildTreeHook(0xcb400);
    expect(h.bytes[16 + 4]).toBe(4); expect(h.bytes[16 + 5]).toBe(8); expect(h.bytes[16 + 0xa]).toBe(0xc);
    expect(Array.from(h.site.bytes)).toEqual([0x4e, 0xb9, 0x00, 0x0c, 0xb4, 0x00, 0x6e, 0x00, 0x00, 0x40, 0x4e, 0x71]);
  });
  it('is installed only for mixed tree types and picks the main type for the slot', () => {
    const base = synthetic(), img = base.clone();
    const r = applyThemes(base, img, [{ slot: 1, holes: [hole([0xa, 0xa, 5])] }], new FreeSpaceAllocator([{ start: 0xcb000, end: 0xcc000 }]));
    expect(r.patches.some(p => p.startsWith('tree'))).toBe(true);
    expect(img.u16(TREE_SITE)).toBe(0x4eb9);
    expect(img.u16(0x5a194 + 2)).toBe(0xa);
    expect(r.patches.some(p => p.startsWith('canopy'))).toBe(true);
    expect(img.u32(0x584de + 2)).not.toBe(0x809c0);
    expect(() => checkTreeSite(base)).not.toThrow();
  });
});
