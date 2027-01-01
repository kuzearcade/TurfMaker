import { describe, it, expect } from 'vitest';
import { withHillRings, hillRingIds, type HillRing } from '../src/core/course/hills';
import { withGreenRoom, crampedGreenEdges } from '../src/core/course/green-room';
import { modelHoleToCore } from '../src/core/bridge/hole-bridge';
import { validateHole } from '../src/core/course/limits';
import { emptyHole, type Hole } from '../src/core/model/course';

// made-up ring and surfaces: words below 16 are their own surface, word 20 is half fairway, half rough (more rough)
const ring: HillRing = { cells: [{ dx: -9, dy: 0, low: 1 }, { dx: 8, dy: 0, low: 2 }, { dx: 0, dy: 8, low: 3 }, { dx: 0, dy: -9, low: 4 }] };
const surface = (w: number, sx: number): number => (w === 20 ? (sx < 4 ? 0 : 1) : w & 0xf);
const hole = (width = 60): Hole => {
  const h = emptyHole(1, width, 100);
  for (let y = 2; y < 98; y++) for (let x = 2; x < width - 2; x++) h.terrain[y * width + x] = 1;
  h.tee = { x: 320, y: 1400 };
  h.pins = [{ x: 480, y: 400 }];
  h.objects = [
    { asset: 'game:usa/obj/3', type: 3, flags: 0, x: 480, y: 400 },
    { asset: 'game:usa/obj/7', type: 7, flags: 1, x: 320, y: 1400 },
    { asset: 'game:usa/obj/0', type: 0, flags: 4, x: 480, y: 400 },
  ];
  return h;
};
const at = (t: Uint16Array, x: number, y: number, w = 60) => t[y * w + x];

describe('hills from overhead', () => {
  it('lays the ring in the family of the surface below, and keeps water, bunkers and custom textures', () => {
    const h = hole();
    h.terrain[30 * 60 + 21] = 5; h.terrain[38 * 60 + 30] = 6; h.terrain[21 * 60 + 30] = 0x8040;
    const t = withHillRings(h.terrain, 60, 100, [{ x: 484, y: 477 }], ring, surface);
    expect([at(t, 21, 30), at(t, 38, 30), at(t, 30, 38), at(t, 30, 21)]).toEqual([0xf01, 0xe02, 6, 0x8040]);
    expect(h.terrain[30 * 60 + 38]).toBe(1);
  });
  it('a cell of two surfaces takes the larger one; ring cells already there stay', () => {
    const h = hole();
    h.terrain[30 * 60 + 21] = 20; h.terrain[30 * 60 + 38] = 0xd77;
    const t = withHillRings(h.terrain, 60, 100, [{ x: 480, y: 480 }], ring, surface);
    expect([at(t, 21, 30), at(t, 38, 30)]).toEqual([0xe01, 0xd77]);
  });
  it('does nothing without mounds, in the border, or inside a neighbouring hill', () => {
    const h = hole();
    expect(withHillRings(h.terrain, 60, 100, [], ring, surface)).toBe(h.terrain);
    expect(at(withHillRings(h.terrain, 60, 100, [{ x: 160, y: 480 }], ring, surface), 1, 30)).toBe(0);
    const t = withHillRings(h.terrain, 60, 100, [{ x: 400, y: 480 }, { x: 560, y: 480 }], ring, surface);
    expect([at(t, 33, 30), at(t, 26, 30), at(t, 16, 30)]).toEqual([1, 1, 0xe01]);
  });
  it('the export writes the ring and leaves the editor hole alone', () => {
    const h = hole(); h.mounds = [{ x: 480, y: 480 }];
    const before = h.terrain.slice();
    expect(modelHoleToCore(h, { hills: { ring, surface } }).map[21 * 100 + 30]).toBe(0xe01);
    expect(modelHoleToCore(h).map[21 * 100 + 30]).toBe(1);
    expect(h.terrain).toEqual(before);
  });
  it('reserves the ids of all three families', () => expect(hillRingIds(ring)).toEqual(expect.arrayContaining([0xd01, 0xe02, 0xf04])));
});

describe('room around the green', () => {
  const near = (x: number): Hole => { const h = hole(); h.objects[2]!.x = x; return h; };
  it('widens the map by repeating the last column, border and positions unchanged', () => {
    const h = near(60 * 16 - 224);
    h.terrain[40 * 60 + 57] = 7;
    const plain = modelHoleToCore(h), wide = modelHoleToCore(h, { greenRoom: true });
    expect([plain.width, wide.width, wide.map.length]).toEqual([60, 61, 6100]);
    expect([57, 58, 59, 60].map(x => wide.map[x * 100 + 40])).toEqual([7, 7, 0, 0]);
    expect(wide.objects).toEqual(plain.objects);
    expect(crampedGreenEdges(wide)).toEqual([]);
    expect(validateHole(plain).some(i => i.code === 'green-edge')).toBe(true);
    expect(validateHole(wide).some(i => i.code === 'green-edge')).toBe(false);
  });
  it('keeps a hole that has room, and one that would get too big', () => {
    const ok = modelHoleToCore(near(60 * 16 - 232));
    expect(withGreenRoom(ok)).toBe(ok);
    const big = { ...ok, width: 57, height: 195, map: new Uint16Array(57 * 195), objects: [{ type: 0, flags: 4, x: 57 * 16 - 224, y: 400 }] };
    expect(withGreenRoom(big)).toBe(big);
  });
  it('names the other edges', () => {
    const e = (x: number, y: number, flags = 4) => crampedGreenEdges({ width: 60, height: 100, objects: [{ type: 0, flags, x, y }] });
    expect([e(139, 400), e(400, 151), e(400, 160, 12), e(400, 160), e(400, 1433)]).toEqual([['left'], ['top'], ['top'], [], ['bottom']]);
  });
});
