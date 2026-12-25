// Lie picture colours (close-up after a shot, power gauge icon) on a synthetic program ROM.
import { describe, it, expect } from 'vitest';
import { Cpu68k, type Bus68k } from '../src/core/preview/cpu68k';
import { P1Image } from '../src/core/rom/p1';
import { FreeSpaceAllocator } from '../src/core/rom/alloc';
import { Asm } from '../src/core/patches/asm';
import { COURSE_INDEX, HOLE_NUMBER } from '../src/core/patches/theme-hook';
import { encodePalette } from '../src/core/customassets/objects';
import { paletteBankFor } from '../src/core/customassets/patches-objects';
import { readBankPalette, type Rgb5Color } from '../src/core/gfx/palette';
import {
  liePalette, lieSandPalette, nightColour, otherColour, isLieGrass, checkCloseup, buildCloseupCode, writeCloseupPatch, CLOSEUP_SITES, LIE_SCRIPTS, LIE_SCRIPT_SIZE, LIE_SCRIPT_COUNT,
  GREEN_SCRIPT, lieGreenPalette, FIX_BANK_OFFSET, ICON_PALETTE, BALL_LIE, GROUND_KINDS,
} from '../src/core/themes-custom';

// our own colours: three grass shades, a white ball with a green glow and a tinted shade, brown earth
const GRASS = [{ r: 12, g: 27, b: 12 }, { r: 6, g: 16, b: 4 }, { r: 0, g: 8, b: 0 }];
const WHITE = { r: 31, g: 31, b: 31 }, GLOW = { r: 25, g: 28, b: 24 }, SHADE = { r: 18, g: 21, b: 19 }, EARTH = { r: 20, g: 12, b: 4 };
const PAL: Rgb5Color[] = [{ r: 16, g: 0, b: 8 }, ...GRASS, WHITE, GLOW, SHADE, EARTH, ...Array.from({ length: 8 }, () => ({ r: 0, g: 0, b: 0 }))];
const lum = (c: Rgb5Color) => c.r + c.g + c.b;

function rom(): P1Image {
  const p = P1Image.fromFile(new Uint8Array(0x200000));
  for (const { addr, target } of Object.values(CLOSEUP_SITES)) { const a = new Asm(addr); a.jsr(target); p.write(addr, a.assemble().bytes); }
  for (let k = 0; k < LIE_SCRIPT_COUNT; k++) { const a = LIE_SCRIPTS + k * LIE_SCRIPT_SIZE; p.w16(a, 0x0100); p.w16(a + 2, k ? 9 : 8); p.w32(a + 6, 0x90000 + k); }
  p.w16(GREEN_SCRIPT, 0x0100); p.w16(GREEN_SCRIPT + 2, 10);
  for (const b of [8, 9, 10, FIX_BANK_OFFSET + ICON_PALETTE]) p.write(0xad730 + 64 * b, encodePalette(PAL));
  return p;
}

class FlatBus implements Bus68k {
  m = new Map<number, number>();
  r8(a: number) { return this.m.get(a) ?? 0; }
  r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); }
  w8(a: number, v: number) { this.m.set(a, v & 0xff); }
  w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); }
  put(a: number, b: Uint8Array) { b.forEach((v, i) => this.w8(a + i, v)); }
}

describe('lie picture colours', () => {
  it('recolours the grass, keeps the ball and lets it stand out', () => {
    expect([...GRASS, WHITE, GLOW, SHADE, EARTH].map(isLieGrass)).toEqual([true, true, true, false, false, false, false]);
    for (const k of GROUND_KINDS) {
      const o = liePalette(k, PAL);
      expect([o[0], o[4], o[6], o[7]]).toEqual([PAL[0], WHITE, SHADE, EARTH]);
      const s = lieSandPalette(k, PAL);
      expect([s[4], s[5], s[6]]).toEqual([WHITE, GLOW, SHADE]);
      expect(s[7]).toEqual(otherColour(k, EARTH));
      expect(o[5]).toEqual({ r: 28, g: 28, b: 28 });
      expect(lum(o[1]!)).toBeGreaterThan(lum(o[2]!)); expect(lum(o[2]!)).toBeGreaterThan(lum(o[3]!));
      expect(lum(WHITE) - lum(o[1]!)).toBeGreaterThanOrEqual(12);
    }
  });
  it('the routines pick the script copy and the icon palette by slot, hole and lie, and preserve registers', () => {
    const CODE = 0x1000, TABLE = 0x2000, DELTAS = 0x2100, ICONS = 0x2200, GREENS = 0x2300;
    const c = buildCloseupCode(CODE, TABLE, DELTAS, GREENS, ICONS, 1);
    const run = (entry: number, stop: number, o: { slot: number; hole: number; lie?: number; a0?: number; d2?: number }) => {
      const bus = new FlatBus(); bus.put(CODE, c.bytes);
      bus.w8(TABLE + 2 * 32 + 7, 1); bus.w16(DELTAS + 6, 0x1000); bus.w16(ICONS + 2, ICON_PALETTE); bus.w16(ICONS + 6, 0x4321); bus.w16(ICONS + 10, ICON_PALETTE); bus.w16(ICONS + 14, 0x4444);
      bus.w16(GREENS, GREEN_SCRIPT >> 16); bus.w16(GREENS + 2, GREEN_SCRIPT); bus.w16(GREENS + 6, 0x7000);
      bus.w16(COURSE_INDEX, o.slot); bus.w16(HOLE_NUMBER, o.hole); bus.w16(BALL_LIE, o.lie ?? 0);
      const cpu = new Cpu68k(bus); cpu.a[7] = 0x8000; cpu.a[0] = o.a0 ?? 0x77; cpu.d[1] = 3; cpu.d[2] = o.d2 ?? 0x55; cpu.d[3] = 0xffff; cpu.pc = entry;
      let hit = false; cpu.hook = pc => (hit = pc === stop); cpu.run(1000);
      expect(hit).toBe(true); expect(cpu.a[7]).toBe(0x8000); expect(cpu.d[3]).toBe(0xffff);
      return cpu;
    };
    const script = (slot: number, hole: number, a0: number) => { const r = run(c.script, CLOSEUP_SITES.script.target, { slot, hole, a0 }); expect(r.d[2]).toBe(0x55); return r.a[0]! >>> 0; };
    expect(script(2, 7, LIE_SCRIPTS + 10)).toBe(LIE_SCRIPTS + 10 + 0x1000);
    expect(script(2, 8, LIE_SCRIPTS + 10)).toBe(LIE_SCRIPTS + 10);
    expect(script(2, 7, LIE_SCRIPTS + LIE_SCRIPT_SIZE * LIE_SCRIPT_COUNT)).toBe(LIE_SCRIPTS + LIE_SCRIPT_SIZE * LIE_SCRIPT_COUNT); // sand and the rest
    expect([script(2, 7, GREEN_SCRIPT), script(2, 8, GREEN_SCRIPT)]).toEqual([0x7000, GREEN_SCRIPT]);
    const icon = (hole: number, lie: number, d2: number) => { const r = run(c.icon, CLOSEUP_SITES.icon.target, { slot: 2, hole, lie, d2 }); expect([r.d[1], r.a[0]]).toEqual([3, 0x77]); return r.d[2]; };
    expect([0, 1, 2, 5].map(l => icon(7, l, ICON_PALETTE))).toEqual([0x4321, 0x4321, 0x4321, 0x4321]);
    expect([3, 4].map(l => icon(7, l, ICON_PALETTE))).toEqual([0x4444, 0x4321]);
    expect(icon(8, 3, ICON_PALETTE)).toBe(ICON_PALETTE);
    expect(icon(7, 11, 4)).toBe(4);
    expect(icon(8, 0, ICON_PALETTE)).toBe(ICON_PALETTE);
  });
  it('writes script copies with recoloured palettes; the originals stay; foreign code is refused', () => {
    const base = rom(), image = rom(), pool = new FreeSpaceAllocator([{ start: 0xc0000, end: 0xc4000 }]), labels: string[] = [];
    let next = 0xad730 + 64 * 1500;
    const ctx = {
      base, image, kinds: ['snow', 'desert'] as const, table: 0xc8000,
      alloc: (n: number, al: number, l: string) => { labels.push(l); return pool.tryAlloc(n, al, l); },
      allocPalettes: (ps: Rgb5Color[][]) => ps.map(p => { image.write(next, encodePalette(p)); next += 64; return paletteBankFor(next - 64); }),
    };
    expect(checkCloseup(base)).toBeUndefined();
    expect(writeCloseupPatch(ctx)).toBeUndefined();
    expect(labels).toContain('ground lie scripts desert');
    const size = LIE_SCRIPT_SIZE * LIE_SCRIPT_COUNT;
    expect(Array.from(image.slice(LIE_SCRIPTS, size))).toEqual(Array.from(base.slice(LIE_SCRIPTS, size)));
    expect(Array.from(image.slice(0xad730 + 1500 * 64, 64))).toEqual(Array.from(encodePalette(liePalette('snow', readBankPalette(base, 8)))));
    for (const s of Object.values(CLOSEUP_SITES)) { expect(image.u16(s.addr)).toBe(0x4eb9); expect(image.u32(s.addr + 2)).toBeGreaterThanOrEqual(0xc0000); }
    expect(writeCloseupPatch({ ...ctx, alloc: () => undefined })).toMatch(/no program ROM space/);
    const odd = rom(); odd.w16(CLOSEUP_SITES.icon.addr, 0x4e71);
    expect(writeCloseupPatch({ ...ctx, base: odd })).toMatch(/0x56a8e/);
    // the putting green: palette, then a jump behind the original script's own palette
    expect(Array.from(image.slice(0xad730 + 1503 * 64, 64))).toEqual(Array.from(encodePalette(lieGreenPalette('snow', readBankPalette(base, 10)))));
    const script = rom(); script.w16(LIE_SCRIPTS, 0x0200);
    expect(checkCloseup(script)).toMatch(/scripts/);
  });
});
