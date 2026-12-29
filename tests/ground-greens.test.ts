// Putting greens of a recoloured ground without a ROM: colours, slot choice and the patch routines on the 68000 interpreter.
import { describe, it, expect } from 'vitest';
import { Cpu68k, type Bus68k } from '../src/core/preview/cpu68k';
import { P1Image } from '../src/core/rom/p1';
import { FreeSpaceAllocator } from '../src/core/rom/alloc';
import { encodePalette } from '../src/core/customassets/objects';
import { OVERHEAD_PALETTE_LIST_ADDR, PERSPECTIVE_PALETTE_LIST_ADDR, readPaletteRequestList } from '../src/core/gfx/palette';
import { COURSE_INDEX, HOLE_NUMBER } from '../src/core/patches/theme-hook';
import {
  GROUND_KINDS, groundColour, greenColour, perspectiveGreens, overheadGreens, puttPanel, puttRestoreList, greenSprites,
  greensSites, checkGreensSites, buildGreensCode, writeGreensPatch, writeTreePatch, TREE_ALLOC_SITES, MOUND_SITE, CUP_SITE, ROCK_SITE,
} from '../src/core/themes-custom';

const GRASS = { r: 0, g: 12, b: 2 }, GREEN = { r: 6, g: 18, b: 4 }, WATER = { r: 2, g: 10, b: 24 };
const pal = [{ r: 0, g: 0, b: 0 }, GRASS, GREEN, WATER, ...Array.from({ length: 12 }, () => ({ r: 1, g: 1, b: 1 }))];
function rom(): P1Image {
  const p = P1Image.fromFile(new Uint8Array(0x200000));
  const list = (at: number, pairs: number[][]) => { pairs.flat().forEach((v, i) => p.w16(at + 2 * i, v)); p.w16(at + 4 * pairs.length, 0xffff); };
  p.write(0xad730 + 2 * 64, encodePalette(pal));
  list(PERSPECTIVE_PALETTE_LIST_ADDR, [[0x10, 2], [0x1b, 2], [0x1d, 2]]);
  list(OVERHEAD_PALETTE_LIST_ADDR, [[0x10, 2], [0x11, 5], [0x18, 2], [0x1a, 2], [0x28, 0], [0x30, 2]]);
  for (const s of greensSites()) p.write(s.addr, s.original);
  for (const at of [...TREE_ALLOC_SITES, MOUND_SITE, CUP_SITE, ROCK_SITE]) { p.w16(at, 0x4eb9); p.w32(at + 2, 0xb9a22); }
  return p;
}

describe('putting greens of a ground', () => {
  it('differ from the ground around them and keep their shading order', () => {
    for (const k of GROUND_KINDS) {
      const a = greenColour(k, { r: 7, g: 20, b: 5 }), b = groundColour(k, { r: 0, g: 15, b: 3 });
      expect(Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b)).toBeGreaterThan(3);
      let last = -1;
      for (let g = 6; g <= 22; g += 2) { const c = greenColour(k, { r: 0, g, b: 0 }), v = c.r + c.g + c.b; expect(v).toBeGreaterThan(last); last = v; }
    }
  });
  it('recolours green slots only; edge slots mix ground and green', () => {
    const p = rom();
    expect(perspectiveGreens(p, 'snow', PERSPECTIVE_PALETTE_LIST_ADDR).map(g => g.slot)).toEqual([0x1b, 0x1d]);
    const over = overheadGreens(p, 'snow');
    expect(over.map(g => g.slot)).toEqual([0x18, 0x1a]);
    expect(over[0]!.palette.slice(1, 4)).toEqual([groundColour('snow', GRASS), greenColour('snow', GREEN), WATER]);
    expect(over[1]!.palette.slice(1, 4)).toEqual([greenColour('snow', GRASS), greenColour('snow', GREEN), WATER]);
    expect(puttPanel(p, 'dry').map(g => g.slot)).toEqual([0x30]);
    expect(greenSprites(p, 'desert').map(x => x.bank)).toEqual([0x0a, 0x04, 0x02, 0x6d, 0x16, 0x249]);
  });
  it('the putting screen gets every overhead ground slot back, never the sky', () => {
    expect(puttRestoreList(rom(), [[0x10, 100], [0x10, 101]], [[0x30, 102]])).toEqual([[0x10, 101], [0x11, 5], [0x18, 2], [0x1a, 2], [0x30, 102]]);
  });
  it('the routines follow the hole; other holes load what the game loads', () => {
    const p = rom(), TABLE = 0xc0000; p.w8(TABLE + 2 * 32 + 7, 1);
    const pool = new FreeSpaceAllocator([{ start: 0xc1000, end: 0xc2000 }]);
    expect(() => checkGreensSites(p)).not.toThrow();
    expect(writeGreensPatch(p, (n, a, l) => pool.tryAlloc(n, a, l), TABLE, [{ rough: [[0x1a, 300]], putt: [[0x10, 301]] }])).toBe(true);
    // far greens and mounds go through the shared scenery routine
    expect(writeTreePatch(p, TABLE, [[[4, 302], [2, 303]]], (n, a, l) => pool.tryAlloc(n, a, l), [...TREE_ALLOC_SITES, MOUND_SITE, CUP_SITE])).toBe(true);
    expect(() => checkGreensSites(p)).toThrow(/putting green/);
    for (const a of [0xb9bde, 0xb9a22, 0x63f38, 0x5922e]) p.w16(a, 0x4e75);
    const run = (site: number, hole: number, d1 = 0) => {
      const ram = new Map<number, number>();
      const bus: Bus68k = {
        r8: a => (a < 0x100000 ? p.u8(a) : ram.get(a) ?? 0), r16: a => (bus.r8(a) << 8) | bus.r8(a + 1),
        w8: (a, v) => { ram.set(a, v & 0xff); }, w16: (a, v) => { bus.w8(a, v >> 8); bus.w8(a + 1, v); },
      };
      bus.w16(COURSE_INDEX, 2); bus.w16(HOLE_NUMBER, hole);
      const cpu = new Cpu68k(bus); cpu.a[7] = 0x10f000; cpu.pc = site; cpu.d[1] = d1; cpu.d[2] = 0x55; cpu.a[0] = 0x1234;
      const calls: [number, number][] = [], lists: number[][][] = [];
      cpu.hook = pc => {
        if (pc === 0xb9bde) { const l = p.u16(cpu.a[0]!) === 0xffff ? [] : readPaletteRequestList(p, cpu.a[0]!); lists.push(l.map(x => [x.slot, x.bank])); }
        if ([0xb9a22, 0x63f38, 0x5922e].includes(pc)) calls.push([pc, cpu.d[1]! & 0xffff]);
        return pc === site + 6;
      };
      cpu.run(5000);
      expect(cpu.pc).toBe(site + 6); expect(cpu.a[7]).toBe(0x10f000);
      return { cpu, calls, lists };
    };
    expect(run(0x5924e, 7).lists[1]).toEqual([[0x1a, 300]]);
    expect(run(0x5924e, 8).lists[1]).toEqual([]);
    const putt = run(0x6ee54, 7);
    expect(putt.lists).toEqual([[[0x10, 301]]]);
    expect(putt.calls.map(c => c[0])).toEqual([0x63f38, 0x5922e]);
    for (const site of [0x678a2, 0x67dae, CUP_SITE]) for (const [hole, bank, want] of [[7, 4, 302], [7, 2, 303], [7, 0x108, 0x108], [8, 4, 4]] as const) {
      const { cpu, calls } = run(site, hole, bank);
      expect(calls).toEqual([[0xb9a22, want]]);
      expect([cpu.d[2], cpu.a[0]]).toEqual([0x55, 0x1234]);
    }
    expect(buildGreensCode(0, 0, 0, 0).bytes.length).toBeLessThan(400);
  });
});
