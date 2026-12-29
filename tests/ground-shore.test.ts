// Far bank of a water crossing at the horizon: palettes and patch routine, without a ROM.
import { describe, it, expect } from 'vitest';
import { Cpu68k, type Bus68k } from '../src/core/preview/cpu68k';
import { P1Image } from '../src/core/rom/p1';
import { encodePalette } from '../src/core/customassets/objects';
import { COURSE_INDEX, HOLE_NUMBER } from '../src/core/patches/theme-hook';
import { buildShoreCode, shoreGround, shoreCall, groundSites, groundColour, GROUND_KINDS, SHORE_LISTS, SHORE_SITE, SHORE_BANK_BASE } from '../src/core/themes-custom';

class FlatBus implements Bus68k {
  m = new Map<number, number>();
  r8(a: number) { return this.m.get(a) ?? 0; }
  r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); }
  w8(a: number, v: number) { this.m.set(a, v & 0xff); }
  w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); }
  put(a: number, b: Uint8Array) { b.forEach((v, i) => this.w8(a + i, v)); }
}
const LOADER = 0xb9cb6;

describe('far bank ground colours', () => {
  it('recolours the backdrop colour of all four distances', () => {
    const p = P1Image.fromFile(new Uint8Array(0x200000)), green = { r: 6, g: 13, b: 3 };
    for (let i = 0; i < 4; i++) {
      p.write(SHORE_LISTS + 6 * i, new Uint8Array([0, 0xff, 0, 0x20 + i, 0xff, 0xff]));
      p.write(0xad730 + (SHORE_BANK_BASE + 0x20 + i) * 64, encodePalette(Array.from({ length: 16 }, (_, c) => c === 15 ? green : { r: 0, g: 0, b: 0 })));
    }
    for (const k of GROUND_KINDS) {
      const out = shoreGround(p, k);
      expect(out.map(o => o.offset)).toEqual([2, 8, 14, 20]);
      for (const o of out) { expect(o.palette[15]).toEqual(groundColour(k, green)); expect(o.palette[15]).not.toEqual(green); }
    }
  });
  it('the site calls the routine, which moves the list pointer by slot and hole', () => {
    const site = groundSites().find(s => s.addr === SHORE_SITE)!, CODE = 0x1000, TABLE = 0x2000, OFFSETS = 0x2100, COPY = 0x3000;
    expect(site.original).toEqual(shoreCall(LOADER));
    const patched = site.replacement({ overhead: 0, strip: 0, cycle: 0, tuft: 0, shore: CODE });
    expect(patched.length).toBe(site.original.length);
    for (const [slot, hole, to] of [[1, 4, COPY + 6], [1, 5, SHORE_LISTS + 6], [0, 4, SHORE_LISTS + 6]] as const) {
      const bus = new FlatBus(); bus.put(CODE, buildShoreCode(CODE, TABLE, OFFSETS)); bus.put(SHORE_SITE, patched);
      const off = (COPY - SHORE_LISTS) >>> 0; bus.w8(TABLE + 32 + 4, 1); bus.w16(OFFSETS + 4, off >>> 16); bus.w16(OFFSETS + 6, off & 0xffff); bus.w16(LOADER, 0x4e75);
      bus.w16(COURSE_INDEX, slot); bus.w16(HOLE_NUMBER, hole);
      const cpu = new Cpu68k(bus); cpu.a[7] = 0x8000; cpu.a[0] = SHORE_LISTS + 6; cpu.pc = SHORE_SITE;
      cpu.hook = pc => pc === SHORE_SITE + site.original.length;
      cpu.run(1000);
      expect([cpu.pc, cpu.a[0], cpu.a[7]]).toEqual([SHORE_SITE + 6, to, 0x8000]);
    }
  });
});
