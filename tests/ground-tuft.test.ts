// Grass tuft under the golfer: palette and patch routine, without a ROM.
import { describe, it, expect } from 'vitest';
import { Cpu68k, type Bus68k } from '../src/core/preview/cpu68k';
import { P1Image } from '../src/core/rom/p1';
import { encodePalette } from '../src/core/customassets/objects';
import { COURSE_INDEX, HOLE_NUMBER } from '../src/core/patches/theme-hook';
import { buildTuftCode, tuftGround, tuftSiteOriginal, TUFT_PALETTE, TUFT_SITE, groundSites, GROUND_KINDS, PALETTE_ALLOC, otherColour } from '../src/core/themes-custom';

class FlatBus implements Bus68k {
  m = new Map<number, number>();
  r8(a: number) { return this.m.get(a) ?? 0; }
  r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); }
  w8(a: number, v: number) { this.m.set(a, v & 0xff); }
  w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); }
  put(a: number, b: Uint8Array) { b.forEach((v, i) => this.w8(a + i, v)); }
}

describe('grass tuft ground colours', () => {
  it('recolours every green shade and nothing else', () => {
    const p = P1Image.fromFile(new Uint8Array(0x200000));
    const pal = Array.from({ length: 16 }, (_, i) => i === 1 ? { r: 1, g: 9, b: 1 } : i === 2 ? { r: 18, g: 30, b: 13 } : { r: 20, g: 18, b: 16 });
    p.write(0xad730 + TUFT_PALETTE * 64, encodePalette(pal));
    for (const k of GROUND_KINDS) {
      const out = tuftGround(p, k);
      expect(out.slice(3)).toEqual(pal.slice(3).map(c => otherColour(k, c)));
      for (const i of [1, 2]) expect(out[i]!.g > out[i]!.r && out[i]!.g > out[i]!.b).toBe(false);
    }
  });
  it('the site calls the routine, which picks the palette by slot and hole and keeps the registers', () => {
    const site = groundSites().find(s => s.addr === TUFT_SITE)!, CODE = 0x1000, TABLE = 0x2000, BANKS = 0x2100;
    expect(site.original).toEqual(tuftSiteOriginal());
    const patched = site.replacement({ overhead: 0, strip: 0, cycle: 0, tuft: CODE, shore: 0 });
    expect(patched.length).toBe(site.original.length);
    for (const [slot, hole, bank] of [[1, 4, 0x4321], [1, 5, TUFT_PALETTE], [0, 4, TUFT_PALETTE]] as const) {
      const bus = new FlatBus(); bus.put(CODE, buildTuftCode(CODE, TABLE, BANKS)); bus.put(TUFT_SITE, patched);
      bus.w8(TABLE + 32 + 4, 1); bus.w16(BANKS + 2, TUFT_PALETTE); bus.w16(BANKS + 6, 0x4321); bus.w16(PALETTE_ALLOC, 0x4e75);
      bus.w16(COURSE_INDEX, slot); bus.w16(HOLE_NUMBER, hole);
      const cpu = new Cpu68k(bus); cpu.a[7] = 0x8000; cpu.a[0] = 0x1234; cpu.d[2] = 0x55; cpu.pc = TUFT_SITE;
      cpu.hook = pc => pc === TUFT_SITE + site.original.length;
      cpu.run(1000);
      expect([cpu.pc, cpu.d[1], cpu.d[2], cpu.a[0], cpu.a[7]]).toEqual([TUFT_SITE + 10, bank, 0x55, 0x1234, 0x8000]);
    }
  });
});
