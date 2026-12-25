// Hole picture ground colours: palette rule, routine on the 68000 interpreter, patch writing (synthetic data only).
import { describe, it, expect } from 'vitest';
import { Cpu68k, type Bus68k } from '../src/core/preview/cpu68k';
import { P1Image } from '../src/core/rom/p1';
import { FreeSpaceAllocator } from '../src/core/rom/alloc';
import { encodePalette } from '../src/core/customassets/objects';
import { COURSE_INDEX, HOLE_NUMBER } from '../src/core/patches/theme-hook';
import { HOLE_PICTURE_PALETTE } from '../src/core/identity/tables';
import {
  GROUND_KINDS, otherColour, HOLE_PICTURE_SITE, buildHolePictureCode, checkHolePictureSite, holePictureGround, holePictureSiteBytes, writeHolePictureGround,
} from '../src/core/themes-custom';

class FlatBus implements Bus68k {
  m = new Map<number, number>();
  r8(a: number) { return this.m.get(a) ?? 0; }
  r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); }
  w8(a: number, v: number) { this.m.set(a, v & 0xff); }
  w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); }
}
const c = (r: number, g: number, b: number) => ({ r, g, b });
const pal = [c(0, 0, 0), c(18, 31, 1), c(14, 26, 1), c(10, 20, 0), c(3, 9, 0), c(28, 28, 20), c(6, 10, 26), c(20, 14, 6), ...Array.from({ length: 8 }, () => c(1, 1, 1))];
function rom(): P1Image {
  const p = P1Image.fromFile(new Uint8Array(0x200000));
  p.write(HOLE_PICTURE_SITE, holePictureSiteBytes());
  p.write(0xad730 + 64 * HOLE_PICTURE_PALETTE, encodePalette(pal));
  return p;
}

describe('hole picture ground colours', () => {
  it('recolours the ground; putting green, sand, water and earth stay', () => {
    for (const k of GROUND_KINDS) {
      const out = holePictureGround(rom(), k);
      out.forEach((v, i) => { if (i === 3 || i === 4) expect(v).not.toEqual(pal[i]); else expect(v).toEqual(i ? otherColour(k, pal[i]!) : pal[i]); });
    }
  });
  it('the routine asks for the bank of the hole and keeps the other registers', () => {
    const CODE = 0x1000, TABLE = 0x2000, BANKS = 0x2200;
    for (const [slot, hole, bank] of [[1, 5, 0x1234], [1, 6, HOLE_PICTURE_PALETTE]] as const) {
      const bus = new FlatBus();
      buildHolePictureCode(CODE, TABLE, BANKS).forEach((v, i) => bus.w8(CODE + i, v));
      bus.w8(TABLE + 32 + 5, 1); bus.w16(BANKS + 2, HOLE_PICTURE_PALETTE); bus.w16(BANKS + 6, 0x1234);
      bus.w16(COURSE_INDEX, slot); bus.w16(HOLE_NUMBER, hole);
      const cpu = new Cpu68k(bus); cpu.a[7] = 0x8000; cpu.a[0] = 0x4444; cpu.d[2] = 0x55; cpu.pc = CODE;
      cpu.hook = pc => pc === 0xb9a22;
      cpu.run(200);
      expect([cpu.pc, cpu.d[1], cpu.d[2], cpu.a[0], cpu.a[7]]).toEqual([0xb9a22, bank, 0x55, 0x4444, 0x8000]);
    }
  });
  it('writes the patch, refuses a foreign site and reports missing space', () => {
    const p = rom(), pool = new FreeSpaceAllocator([{ start: 0xc0000, end: 0xc1000 }]);
    const alloc = (size: number, align: number, label: string) => pool.tryAlloc(size, align, label);
    expect(() => checkHolePictureSite(p)).not.toThrow();
    expect(writeHolePictureGround(p, alloc, 0xc2000, [0x700])).toBe(true);
    expect(() => checkHolePictureSite(p)).toThrow(/79168/);
    const q = rom();
    expect(writeHolePictureGround(q, () => undefined, 0, [])).toBe(false);
    expect(() => checkHolePictureSite(q)).not.toThrow();
  });
});
