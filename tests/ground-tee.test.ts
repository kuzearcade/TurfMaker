// Tee colours of a ground without a ROM: palettes, the patch code on the project's 68000 interpreter, tables.
import { describe, it, expect } from 'vitest';
import { Cpu68k, type Bus68k } from '../src/core/preview/cpu68k';
import { P1Image } from '../src/core/rom/p1';
import { FreeSpaceAllocator } from '../src/core/rom/alloc';
import { COURSE_INDEX, HOLE_NUMBER } from '../src/core/patches/theme-hook';
import { encodePalette } from '../src/core/customassets/objects';
import { paletteBankFor } from '../src/core/customassets/patches-objects';
import { readPaletteRequestList, PERSPECTIVE_PALETTE_LIST_ADDR } from '../src/core/gfx/palette';
import { GROUND_KINDS, groundPalette, otherColour, rockColour, teePalette, teeSites, writeTeeGround, TEE_LIST, TEE_PAD_SITE, TEE_SPRITE_SITES } from '../src/core/themes-custom';

const BASE = 0xad730, TABLE = 0xc0000, GREY = { r: 9, g: 9, b: 9 };
const pal = (g: number) => Array.from({ length: 16 }, (_, i) => i === 0 || i > 8 ? { ...GREY } : { r: 0, g: g + i, b: 1 });

/** Any bank, also those past the original palettes. */
const readPal = (p: P1Image, bank: number) => Array.from({ length: 16 }, (_, i) => ({ r: p.u8(BASE + bank * 64 + 4 * i), g: p.u8(BASE + bank * 64 + 4 * i + 1), b: p.u8(BASE + bank * 64 + 4 * i + 2) }));

function rom(): P1Image {
  const p = P1Image.fromFile(new Uint8Array(0x200000));
  for (const s of teeSites()) p.write(s.addr, s.original);
  const list = (at: number, v: number[]) => v.forEach((x, i) => p.w16(at + 2 * i, x));
  list(TEE_LIST, [0x18, 5, 0xffff]);
  list(PERSPECTIVE_PALETTE_LIST_ADDR, [0x10, 1, 0x18, 6, 0xffff]);
  [[5, 4], [6, 8], [TEE_SPRITE_SITES[0].bank, 2], [TEE_SPRITE_SITES[1].bank, 3]].forEach(([bank, g]) => p.write(BASE + bank! * 64, encodePalette(pal(g!))));
  p.w16(0xb9bde, 0x4e75); p.w16(0xb9a22, 0x4e75);     // the game's loader and allocator: rts
  return p;
}

function patched() {
  const base = rom(), image = rom(), pool = new FreeSpaceAllocator([{ start: 0xc1000, end: 0xc4000 }]);
  const alloc = (size: number, align: number, label: string) => pool.tryAlloc(size, align, label);
  const allocPalettes = (pals: ReturnType<typeof pal>[], label: string) => {
    const block = alloc(pals.length * 64 + 64, 16, label)!, at = block + ((BASE - block) % 64 + 64) % 64;
    pals.forEach((p, k) => image.write(at + 64 * k, encodePalette(p)));
    return pals.map((_, k) => paletteBankFor(at + 64 * k));
  };
  const t = new Uint8Array(128); t[2 * 32 + 7] = 1; t[32 + 3] = 2; image.write(TABLE, t);
  return { base, image, problem: writeTeeGround({ base, image, kinds: ['snow', 'dry'], table: TABLE, alloc, allocPalettes }) };
}

/** Run from a site until the rts of the caller; reports the calls into the loader / allocator. */
function run(image: P1Image, at: number, slot: number, n: number, flags = 1) {
  const ram = new Map<number, number>();
  const bus: Bus68k = {
    r8: a => ram.get(a) ?? (a < 0x100000 ? image.u8(a) : 0), r16: a => (bus.r8(a) << 8) | bus.r8(a + 1),
    w8: (a, v) => { ram.set(a, v & 0xff); }, w16: (a, v) => { bus.w8(a, v >> 8); bus.w8(a + 1, v); },
  };
  bus.w16(COURSE_INDEX, slot); bus.w16(HOLE_NUMBER, n); bus.w8(0x100001, flags);
  const cpu = new Cpu68k(bus);
  const sp = 0x108000;
  bus.w16(sp, 0x0010); bus.w16(sp + 2, 0x9000);        // return address 0x109000
  cpu.a[7] = sp; cpu.a[0] = 0x100000; cpu.d[2] = 0x55; cpu.pc = at;
  const lists: number[] = [], banks: number[] = [];
  let end = false;
  cpu.hook = pc => {
    if (pc === 0xb9bde) lists.push(cpu.a[0]! >>> 0);
    if (pc === 0xb9a22) banks.push(cpu.d[1]! & 0xffff);
    end = pc === 0x109000 || (banks.length > 0 && pc !== 0xb9a22);
    return end;
  };
  cpu.run(1000);
  expect(end).toBe(true);
  return { lists, banks, d2: cpu.d[2], a0: cpu.a[0]! >>> 0 };
}

describe('tee colours', () => {
  it('follow the ground, apart from the fairway, and keep other colours', () => {
    for (const k of GROUND_KINDS) {
      const p = pal(8), tee = teePalette(k, p), fairway = groundPalette(k, p)!;
      expect(tee.slice(9)).toEqual(p.slice(9).map(c => otherColour(k, c)));
      expect(teePalette(k, p, true).slice(9)).toEqual(p.slice(9).map(c => rockColour(k, c)));
      for (let i = 1; i <= 8; i++) { expect(tee[i]).not.toEqual(p[i]); expect(tee[i]).not.toEqual(fairway[i]); }
      for (let i = 2; i <= 8; i++) expect(tee[i]!.g).toBeGreaterThanOrEqual(tee[i - 1]!.g);
    }
  });
  it('pad: own list per ground for both kinds of tee; the game\'s behaviour on other holes', () => {
    const { image, problem } = patched();
    expect(problem).toBeUndefined();
    const plain = run(image, TEE_PAD_SITE, 2, 7), flagged = run(image, TEE_PAD_SITE, 2, 7, 0x11), dry = run(image, TEE_PAD_SITE, 1, 3);
    const loaded = (r: { lists: number[] }) => { expect(r.lists.length).toBe(1); const [e, ...more] = readPaletteRequestList(image, r.lists[0]!); expect(more).toEqual([]); expect(e!.slot).toBe(0x18); return readPal(image, e!.bank); };
    expect(loaded(plain)).toEqual(teePalette('snow', pal(4)));
    expect(loaded(flagged)).toEqual(teePalette('snow', pal(8)));
    expect(loaded(dry)).toEqual(teePalette('dry', pal(4)));
    expect(run(image, TEE_PAD_SITE, 0, 1).lists).toEqual([TEE_LIST]);
    expect(readPaletteRequestList(image, run(image, TEE_PAD_SITE, 0, 1, 0x11).lists[0]!)).toEqual([]);
  });
  it('overhead sprites: own palette per ground, registers kept', () => {
    const { image } = patched();
    teeSites().slice(1).forEach((s, i) => {
      const bank = TEE_SPRITE_SITES[i]!.bank;
      expect(run(image, s.addr, 0, 1)).toMatchObject({ banks: [bank], d2: 0x55, a0: 0x100000 });
      const snow = run(image, s.addr, 2, 7);
      expect(snow).toMatchObject({ d2: 0x55, a0: 0x100000 });
      expect(readPal(image, snow.banks[0]!)).toEqual(teePalette('snow', pal(2 + i), i === 1));
    });
  });
  it('refuses a ROM with other instructions at a site', () => {
    const base = rom(); base.w16(TEE_PAD_SITE, 0x4e71);
    expect(writeTeeGround({ base, image: rom(), kinds: ['snow'], table: TABLE, alloc: () => TABLE, allocPalettes: () => [] })).toMatch(/0x618c0/);
  });
});
