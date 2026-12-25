// Ground colours of the clubhouse picture and the reaction screen: synthetic data only (no ROM needed).
import { describe, it, expect } from 'vitest';
import { Cpu68k, type Bus68k } from '../src/core/preview/cpu68k';
import { P1Image } from '../src/core/rom/p1';
import { COURSE_INDEX, HOLE_NUMBER } from '../src/core/patches/theme-hook';
import { encodePalette } from '../src/core/customassets/objects';
import { groundColour } from '../src/core/themes-custom/ground';
import {
  buildHouseCode, houseSites, checkHouseSites, houseGround, houseLawnIndex, roofSnow, snowLeaf, pictureLeaf, roofPalette, SNOW_PALETTE,
  HOUSE_PALETTES, HOUSE_TREE_PALETTES, LAWN_RECORD, POSE_LISTS, POSE_LAWN_LIST,
} from '../src/core/themes-custom/ground-house';

class FlatBus implements Bus68k {
  m = new Map<number, number>();
  r8(a: number) { return this.m.get(a) ?? 0; }
  r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); }
  w8(a: number, v: number) { this.m.set(a, v & 0xff); }
  w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); }
  w32(a: number, v: number) { this.w16(a, v >>> 16); this.w16(a + 2, v & 0xffff); }
  put(a: number, b: Uint8Array) { b.forEach((v, i) => this.w8(a + i, v)); }
}
const T = { ground: 0x2000, swaps: 0x2100, lawns: 0x2110, roofs: 0x2120 };

describe('clubhouse and reaction screen patch', () => {
  /** Ground 1 on slot 2 hole 7: bank 0x222 -> 0x4000, its own lawn record, a roof on slot 2. */
  function start(entry: 'alloc' | 'lawn' | 'children' | 'pose', slot: number, hole: number, set: (c: Cpu68k, b: FlatBus) => void = () => {}) {
    const { bytes, hooks } = buildHouseCode(0x1000, T), bus = new FlatBus();
    bus.put(0x1000, bytes);
    bus.w8(T.ground + 2 * 32 + 7, 1);
    bus.w32(T.swaps, 0x3000); bus.w32(T.swaps + 4, 0x3010);
    bus.w16(0x3000, 0xffff);
    [0x111, 0x3fff, 0x222, 0x4000, 0xffff].forEach((v, i) => bus.w16(0x3010 + 2 * i, v));
    bus.w32(T.lawns, LAWN_RECORD); bus.w32(T.lawns + 4, 0x3100);
    bus.w32(T.roofs + 4 * (4 + 2), 0x3200);
    for (const a of [0xb9bde, 0xb9a22, 0x4c6, 0x73760]) bus.w16(a, 0x4e75);
    bus.w16(COURSE_INDEX, slot); bus.w16(HOLE_NUMBER, hole);
    bus.w32(0x8000, 0x7000); bus.w16(0x7000, 0x4e71);                 // return address
    const cpu = new Cpu68k(bus); cpu.a[7] = 0x8000; cpu.pc = hooks[entry]; set(cpu, bus);
    const calls: { pc: number; a0: number; a1: number; a5: number; d1: number; list: number[] }[] = [];
    let done = false;
    cpu.hook = pc => {
      if ([0xb9bde, 0xb9a22, 0x4c6, 0x73760].includes(pc)) calls.push({ pc, a0: cpu.a[0]! >>> 0, a1: cpu.a[1]! >>> 0, a5: cpu.a[5]! >>> 0, d1: cpu.d[1]! & 0xffff, list: [0, 2, 4].map(o => bus.r16((cpu.a[0]! >>> 0) + o)) });
      return done = pc === 0x7000;
    };
    cpu.run(3000);
    expect(done).toBe(true); expect(cpu.a[7]).toBe(0x8004);
    return { cpu, calls };
  }
  it('swaps a palette on holes with a ground only, and keeps the other registers', () => {
    const set = (c: Cpu68k) => { c.d[1] = 0x222; c.d[2] = 5; c.d[3] = 6; c.a[0] = 0x55; };
    const on = start('alloc', 2, 7, set);
    expect(on.calls.map(c => [c.pc, c.d1])).toEqual([[0xb9a22, 0x4000]]);
    expect([on.cpu.d[2], on.cpu.d[3], on.cpu.a[0]]).toEqual([5, 6, 0x55]);
    expect(start('alloc', 2, 8, set).calls[0]!.d1).toBe(0x222);
    expect(start('alloc', 2, 7, c => { c.d[1] = 0x333; }).calls[0]!.d1).toBe(0x333);
  });
  it('picks the lawn record and adds the roof snow sprite', () => {
    expect(start('lawn', 2, 7).cpu.a[5]! >>> 0).toBe(0x3100);
    expect(start('lawn', 1, 7).cpu.a[5]! >>> 0).toBe(LAWN_RECORD);
    const on = start('children', 2, 7).calls;
    expect(on.map(c => c.pc)).toEqual([0x4c6, 0x4c6]);
    expect(on[0]!.a1).toBe(0x78ab0);
    expect(start('children', 2, 1).calls.map(c => c.a1)).toEqual([0x78ab0]);
    // the added sprite's first state loads the record of its slot
    const snow = start('alloc', 2, 7, c => { c.pc = on[1]!.a1; }).calls;
    expect(snow.map(c => [c.pc, c.a5])).toEqual([[0x73760, 0x3200]]);
  });
  it('loads the reaction screen lists through the swaps', () => {
    const list = (c: Cpu68k, b: FlatBus) => { [0x10, 0x222, 0x11, 0x333, 0xffff].forEach((v, i) => b.w16(0x5000 + 2 * i, v)); c.a[0] = 0x5000; };
    expect(start('pose', 2, 7, list).calls.map(c => c.list)).toEqual([[0x10, 0x4000, 0xffff], [0x11, 0x333, 0xffff]]);
    expect(start('pose', 0, 7, list).calls.map(c => c.list)).toEqual([[0x10, 0x222, 0xffff], [0x11, 0x333, 0xffff]]);
  });
  it('sites keep their size and are checked', () => {
    const p = P1Image.fromFile(new Uint8Array(0x200000));
    expect(() => checkHouseSites(p)).toThrow(/clubhouse/);
    for (const s of houseSites()) { p.write(s.addr, s.original); expect(s.replacement({ alloc: 1, lawn: 2, children: 3, pose: 4 }).length).toBe(s.original.length); }
    expect(() => checkHouseSites(p)).not.toThrow();
  });
});

describe('clubhouse colours', () => {
  const Z = { r: 0, g: 0, b: 0 }, LAWN = { r: 2, g: 12, b: 0 }, WALL = { r: 8, g: 14, b: 9 }, LEAF = { r: 15, g: 22, b: 7 }, DARK = { r: 1, g: 5, b: 1 }, TRUNK = { r: 14, g: 11, b: 6 }, SKY = { r: 9, g: 20, b: 30 };
  const pal = (...c: { r: number; g: number; b: number }[]) => [Z, ...c, ...Array.from({ length: 15 - c.length }, () => TRUNK)];
  function rom() {
    const p = P1Image.fromFile(new Uint8Array(0x200000));
    const bank = (n: number, c: ReturnType<typeof pal>) => p.write(0xad730 + 64 * n, encodePalette(c));
    bank(10, pal(WALL, LAWN)); bank(11, pal(LAWN, LEAF, DARK)); bank(12, pal(SKY, LEAF)); bank(13, pal(LAWN)); bank(14, pal(LAWN, WALL));
    for (let s = 0; s < 4; s++) { p.w16(HOUSE_PALETTES + 2 * s, 10); p.w16(HOUSE_TREE_PALETTES + 2 * s, 11); p.w32(POSE_LISTS + 4 * s, 0x5000); }
    p.w16(0x5002, 12); p.w16(POSE_LAWN_LIST + 2, 13); p.w16(LAWN_RECORD + 10, 14);
    return p;
  }
  it('recolours the lawn everywhere, trees and hills, never walls, trunks or sky', () => {
    const p = rom(), at = (k: 'snow' | 'desert') => new Map(houseGround(p, p, k).swaps.map(s => [s.bank, s.palette]));
    const snow = at('snow'), desert = at('desert');
    expect(houseLawnIndex(pal(WALL, LAWN))).toBe(2);
    for (const [k, m] of [['snow', snow], ['desert', desert]] as const) {
      expect(m.get(10)!.slice(1, 4)).toEqual([WALL, groundColour(k, LAWN), TRUNK]);
      expect(m.get(11)![1]).toEqual(groundColour(k, LAWN));
      expect(m.get(13)![1]).toEqual(groundColour(k, LAWN));
    }
    expect(snow.get(11)!.slice(2, 5)).toEqual([snowLeaf(LEAF), DARK, TRUNK]);
    expect(desert.get(11)!.slice(2, 5)).toEqual([LEAF, DARK].map(c => pictureLeaf('desert', c)).concat(TRUNK));
    expect(snow.get(12)!.slice(1, 3)).toEqual([SKY, snowLeaf(LEAF)]);
    expect(desert.get(12)!.slice(1, 3)).toEqual([SKY, pictureLeaf('desert', LEAF)]);
  });
  it('by night the walls and the sky are dark too, and the roof snow is blue', () => {
    const p = rom(), m = new Map(houseGround(p, p, 'moonlit').swaps.map(s => [s.bank, s.palette]));
    const sum = (c: { r: number; g: number; b: number }) => c.r + c.g + c.b;
    expect(m.get(10)![2]).toEqual(groundColour('moonlit', LAWN));
    expect(sum(m.get(10)![3]!)).toBeLessThan(sum(TRUNK));
    expect(sum(m.get(12)![1]!)).toBeLessThan(sum(SKY) / 2);
    expect(roofPalette('snow')).toEqual(SNOW_PALETTE);
    expect(sum(roofPalette('moonlit')[5]!)).toBeLessThan(sum(SNOW_PALETTE[5]!));
  });
  it('roof snow covers roof shades inside the outline only', () => {
    const orange = { r: 28, g: 18, b: 8 }, dark = { r: 20, g: 12, b: 3 }, p = pal(orange, dark, WALL);
    const img = { width: 176, height: 80, px: new Uint8Array(176 * 80) };
    img.px[10 * 176 + 5] = 1; img.px[10 * 176 + 6] = 2; img.px[10 * 176 + 7] = 3; img.px[70 * 176 + 5] = 1;
    const s = roofSnow(img, p, 0)!;
    expect([5, 6, 7].map(x => s.px[10 * 176 + x])).toEqual([5, 1, 0]);
    expect(s.px[70 * 176 + 5]).toBe(0);
    expect(roofSnow({ ...img, px: new Uint8Array(176 * 80) }, p, 0)).toBeUndefined();
  });
});
