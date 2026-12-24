import { encodeRle, decodeRle } from '../src/core/course/rle';
import { serializeHole, parseHoleBytes, holeBlockSize } from '../src/core/course/hole';
import { validateHole, normalizeObjectOrder } from '../src/core/course/limits';
import type { Hole } from '../src/core/course/types';
import { emptyHole } from '../src/core/model/course';
import { modelHoleToCore } from '../src/core/bridge/hole-bridge';

function synthHole(): Hole {
  const width = 8, height = 12;
  const map = new Uint16Array(width * height);
  for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) map[x * height + y] = y < 3 ? 0x500 + x : (x === 4 ? 0x10 : 0x22);
  return {
    flags: 1, par: 4, width, height, map,
    objects: [
      { type: 3, flags: 2, x: 0, y: 0 },
      { type: 0, flags: 4, x: 40, y: 30 },
      { type: 7, flags: 0x11, x: 64, y: 170 },
      { type: 10, flags: 2, x: 20, y: 60 },
      { type: 10, flags: 2, x: 90, y: 100 },
    ],
    cupGrid: [{ x: 30, y: 20, flag: false }, { x: 50, y: 22, flag: true }],
    markers: [{ a: 100, b: 140 }],
    pins: Array.from({ length: 8 }, (_, i) => ({ x: 40 + i, y: 30 })),
  };
}

describe('RLE', () => {
  it('uses the single-word form for runs of one and pairs for longer runs', () => {
    const b = encodeRle([5, 5, 5, 7, 9, 9]);
    expect(Array.from(b)).toEqual([0, 5, 0, 3, 0x80, 7, 0, 9, 0, 2, 0xff, 0xff]);
    expect(Array.from(decodeRle(b, 0).values)).toEqual([5, 5, 5, 7, 9, 9]);
  });
  it('splits runs longer than 65535', () => {
    const v = new Uint16Array(70000).fill(3);
    const b = encodeRle(v);
    expect(decodeRle(b, 0).values.length).toBe(70000);
  });
  it('rejects values with bit 15 set', () => {
    expect(() => encodeRle([0x8000])).toThrow();
  });
  it('detects overrun', () => {
    expect(() => decodeRle(encodeRle([1, 1, 1]), 0, 2)).toThrow();
  });
});

describe('hole block', () => {
  it('round-trips through serialize/parse at any even base', () => {
    const h = synthHole();
    const bytes = serializeHole(h, 0x30000);
    expect(bytes.length).toBe(holeBlockSize(h));
    const back = parseHoleBytes(bytes, 0x30000);
    expect(back).toEqual(h);
    expect(serializeHole(back, 0x30000)).toEqual(bytes);
  });
  it('validates a good hole without errors', () => {
    expect(validateHole(synthHole()).filter(i => i.level === 'error')).toEqual([]);
  });
  it('exports trees from top to bottom whatever order they were placed in', () => {
    const m = emptyHole(1, 40, 60); m.tee = { x: 300, y: 900 }; m.pins = [{ x: 300, y: 100 }];
    for (const y of [500, 200, 350]) m.objects.push({ asset: 'game:usa/obj/a', type: 0xa, flags: 0, x: y, y });
    const core = modelHoleToCore(m);
    expect(core.objects.filter(o => o.type === 0xa).map(o => [o.x, o.y])).toEqual([[200, 200], [350, 350], [500, 500]]);
    expect(validateHole(core).map(i => i.code)).not.toContain('y-order');
  });
  it('flags y-order, tee, mound and size problems', () => {
    const h = synthHole();
    h.objects[3]!.y = 500;
    h.objects.push({ type: 6, flags: 6, x: 1, y: 1 }, { type: 6, flags: 6, x: 2, y: 2 }, { type: 6, flags: 6, x: 3, y: 3 });
    const codes = validateHole(h).map(i => i.code);
    expect(codes).toContain('y-order');
    expect(codes).toContain('mounds');
    expect(codes).toContain('object-bounds');
    h.objects = normalizeObjectOrder(h.objects);
    expect(validateHole(h).map(i => i.code)).not.toContain('y-order');
  });
});
