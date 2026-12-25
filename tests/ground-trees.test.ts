// Tree colours on holes with a ground: palettes, bank lists and the patch code (run on the project's 68000 interpreter). No ROM.
import { describe, it, expect } from 'vitest';
import { Cpu68k, type Bus68k } from '../src/core/preview/cpu68k';
import { P1Image } from '../src/core/rom/p1';
import { COURSE_INDEX, HOLE_NUMBER } from '../src/core/patches/theme-hook';
import { Asm } from '../src/core/patches/asm';
import { buildCanopyHook } from '../src/core/patches/canopy-hook';
import {
  GROUND_KINDS, treePalette, treeMapPalette, leafColour, buildTreeCode, encodeTreeLists, checkTreeSites, canopyLoadSite, writeTreePatch,
  TREE_ALLOC_SITES, CANOPY_LOAD_SITE, CANOPY_BUILD_CALL, CANOPY_BUILD,
  otherColour,
} from '../src/core/themes-custom';

const ALLOC = 0xb9a22, LOADER = 0xb9bde;
const jsr = (at: number, to: number) => { const a = new Asm(at); a.jsr(to); return a.assemble().bytes; };
/** Only the calls the patch replaces, encoded with our assembler. */
function rom(): P1Image {
  const p = P1Image.fromFile(new Uint8Array(0x200000));
  for (const s of TREE_ALLOC_SITES) p.write(s, jsr(s, ALLOC));
  p.write(CANOPY_LOAD_SITE, jsr(CANOPY_LOAD_SITE, LOADER));
  p.write(CANOPY_BUILD_CALL, jsr(CANOPY_BUILD_CALL, CANOPY_BUILD));
  return p;
}
class Bus implements Bus68k {
  m = new Map<number, number>();
  r8(a: number) { return this.m.get(a) ?? 0; }
  r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); }
  w8(a: number, v: number) { this.m.set(a, v & 0xff); }
  w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); }
  put(a: number, b: Uint8Array) { b.forEach((v, i) => this.w8(a + i, v)); }
}

describe('tree colours', () => {
  const TRUNK = { r: 20, g: 15, b: 8 }, SHADE = { r: 1, g: 9, b: 1 };
  const pal = [{ r: 0, g: 0, b: 0 }, SHADE, { r: 12, g: 24, b: 6 }, { r: 6, g: 15, b: 3 }, { r: 2, g: 7, b: 1 }, TRUNK, ...Array.from({ length: 10 }, () => TRUNK)];
  it('recolours leaves from dark to light and leaves trunks alone', () => {
    const sum = (c: { r: number; g: number; b: number }) => c.r + c.g + c.b;
    for (const kind of GROUND_KINDS) for (const floor of [0, 0.3]) {
      const out = treePalette(kind, pal, 2, 8, [], floor);
      expect(out.slice(5)).toEqual(pal.slice(5).map(c => otherColour(kind, c)));
      if (kind === 'moonlit') expect(out[1]!.b).toBeGreaterThan(out[1]!.g); else expect(out[1]).toEqual(SHADE); // no green shadows by night
      expect(sum(out[2]!)).toBeGreaterThan(sum(out[3]!));
      expect(sum(out[3]!)).toBeGreaterThan(sum(out[4]!));
      for (const c of out) for (const v of [c.r, c.g, c.b]) { expect(Number.isInteger(v)).toBe(true); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(31); }
    }
    expect(treePalette('snow', pal, 2, 8, [1])[1]).not.toEqual(SHADE);
    expect(treeMapPalette('snow', 0x0c, pal)).toEqual(treeMapPalette('snow', 5, pal));
    expect(treeMapPalette('snow', 5, pal)!.slice(5)).toEqual(pal.slice(5));
    expect(treeMapPalette('snow', 0x0e, pal)).toBeUndefined();
    expect(sum(leafColour('snow', pal[2]!))).toBeGreaterThan(sum(leafColour('snow', pal[4]!)));
  });

  const CODE = 0x1000, TABLE = 0x2000, LISTS = 0x2100, CUSTOM = 0x5000;
  const code = buildTreeCode(CODE, TABLE, LISTS, [ALLOC, CUSTOM]);
  function start(entry: number, hole: number, bank: number, a0: number) {
    const bus = new Bus(); bus.put(CODE, code.bytes);
    bus.put(LISTS, encodeTreeLists(LISTS, [[[0x30, 0x1111], [0, 0x2222]], [[0x30, 0x3333]]]));
    bus.w8(TABLE + 2 * 32 + 7, 1); bus.w8(TABLE + 2 * 32 + 8, 2);
    bus.w16(COURSE_INDEX, 2); bus.w16(HOLE_NUMBER, hole);
    const cpu = new Cpu68k(bus); cpu.a[7] = 0x8000; cpu.a[0] = a0; cpu.d[1] = bank; cpu.d[2] = 0x55; cpu.pc = entry;
    return { bus, cpu };
  }
  it('gives a tree the palette of its hole and passes on to the next patch', () => {
    for (const [i, target] of [ALLOC, CUSTOM].entries()) for (const [hole, bank, want] of [[7, 0x30, 0x1111], [7, 0, 0x2222], [7, 0x4a, 0x4a], [8, 0x30, 0x3333], [9, 0x30, 0x30]] as const) {
      const { cpu } = start(code.entries[i]!, hole, bank, 0x1234);
      cpu.hook = pc => pc === target;
      cpu.run(1000);
      expect(cpu.pc).toBe(target);
      expect([cpu.d[1]! & 0xffff, cpu.d[2], cpu.a[0], cpu.a[7]]).toEqual([want, 0x55, 0x1234, 0x8000]);
    }
  });
  it('loads the canopy palette into the slot the game asked for', () => {
    for (const [hole, want] of [[7, 0x1111], [9, 0x30]] as const) {
      const { bus, cpu } = start(code.canopy, hole, 0, 0x4000);
      [0x2f, 0x30, 0xffff].forEach((v, i) => bus.w16(0x4000 + 2 * i, v));
      bus.w16(LOADER, 0x4e75); bus.w16(0x8002, 0x6000);                  // loader: rts; return address
      let list: number[] = [];
      cpu.hook = pc => { if (pc === LOADER) list = [0, 2, 4].map(o => bus.r16(cpu.a[0]! + o)); return pc === 0x6000; };
      cpu.run(1000);
      expect(cpu.pc).toBe(0x6000);
      expect(list).toEqual([0x2f, want, 0xffff]);
      expect([cpu.a[0], cpu.a[7], cpu.d[2]]).toEqual([0x4004, 0x8004, 0x55]);
    }
  });
  it('patches every site, keeps the custom object hooks and follows the mixed-tree canopy patch', () => {
    const p = rom(); expect(() => checkTreeSites(p)).not.toThrow();
    let next = 0xd0000; const alloc = (n: number) => { const a = next; next += (n + 1) & ~1; return a; };
    p.write(0x3100, jsr(0x3100, 0xe0000));                                // a custom object hook
    const canopy = buildCanopyHook(0xe1000); p.write(0xe1000, canopy.bytes);
    for (const s of canopy.sites) p.write(s.addr, s.bytes);
    const site = canopyLoadSite(p)!; expect(site).toBeGreaterThan(0xe1000);
    expect(writeTreePatch(p, 0x2000, [[[0x30, 0x1111]]], alloc)).toBe(true);
    for (const s of TREE_ALLOC_SITES) expect(p.u32(s + 2)).toBeGreaterThanOrEqual(0xd0000);
    expect(p.u32(p.u32(0x3102) + 6)).toBe(0xe0000);                       // bsr translate / jmp target
    expect(p.u32(site + 2)).toBeGreaterThanOrEqual(0xd0000);
    expect(p.u32(CANOPY_LOAD_SITE + 2)).toBe(LOADER);
    expect(() => checkTreeSites(p)).toThrow(/0x3100/);
    expect(writeTreePatch(rom(), 0, [[]], () => undefined)).toBe(false);
    const q = rom(); q.write(0x67dae, jsr(0x67dae, ALLOC));               // other scenery sharing the routine
    expect(writeTreePatch(q, 0x2000, [[]], alloc, [...TREE_ALLOC_SITES, 0x67dae])).toBe(true);
    expect(q.u32(q.u32(0x67db0) + 6)).toBe(ALLOC);
  });
});
