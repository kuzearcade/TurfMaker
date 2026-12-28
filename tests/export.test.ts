import { originalHoleToModel, modelHoleToCore, columnToRowMajor, rowToColumnMajor, gameObjectAssetId, parseGameObjectAssetId, BridgeError } from '../src/core/bridge';
import { serializeHole } from '../src/core/course/hole';
import type { Hole as CoreHole } from '../src/core/course/types';
import { inferTreeType, validateAssignments } from '../src/core/export';
import { emptyHole } from '../src/core/model/course';

function synthHole(): CoreHole {
  const width = 5, height = 7;
  const map = new Uint16Array(width * height);
  for (let i = 0; i < map.length; i++) map[i] = (i * 13) & 0x7fff;
  return {
    flags: 1, par: 4, width, height, map,
    objects: [
      // everything stands on the mound, so every record has the raised flag (bit 3), as in the originals
      { type: 3, flags: 8, x: 0, y: 0 }, { type: 1, flags: 0xc, x: 10, y: 20 }, { type: 7, flags: 0x19, x: 40, y: 90 },
      { type: 0xa, flags: 8, x: 30, y: 10 }, { type: 6, flags: 6, x: 50, y: 50 }, { type: 0xa, flags: 8, x: 31, y: 60 },
    ],
    cupGrid: [{ x: 5, y: 6, flag: true }, { x: 7, y: 8, flag: false }],
    markers: [{ a: 100, b: 200 }],
    pins: Array.from({ length: 8 }, (_, i) => ({ x: 20 + i, y: 30 + i })),
  };
}

describe('bridge', () => {
  it('transposes terrain', () => {
    const col = new Uint16Array([1, 2, 3, 4, 5, 6]); // width 2, height 3: column 0 = 1,2,3
    const row = columnToRowMajor(col, 2, 3);
    expect(Array.from(row)).toEqual([1, 4, 2, 5, 3, 6]);
    expect(Array.from(rowToColumnMajor(row, 2, 3))).toEqual(Array.from(col));
  });
  it('asset ids', () => {
    expect(gameObjectAssetId(0, 0xa)).toBe('game:usa/obj/a');
    expect(parseGameObjectAssetId('game:australia/obj/4')).toEqual({ course: 3, type: 4 });
    expect(parseGameObjectAssetId('user:x')).toBeUndefined();
  });
  it('original -> model -> core is lossless', () => {
    const h = synthHole();
    const m = originalHoleToModel(h, 3, 0);
    expect(m.tee).toEqual({ x: 40, y: 90 });
    expect(m.mounds).toEqual([{ x: 50, y: 50 }]);
    const back = modelHoleToCore(m);
    expect(serializeHole(back, 0x1000)).toEqual(serializeHole(h, 0x1000));
  });
  it('moves tee and mounds from the model fields', () => {
    const m = originalHoleToModel(synthHole(), 1, 0);
    m.tee = { x: 1, y: 2 }; m.mounds = [{ x: 3, y: 4 }, { x: 5, y: 6 }];
    const c = modelHoleToCore(m);
    expect(c.objects.find(o => o.type === 7)).toMatchObject({ x: 1, y: 2 });
    expect(c.objects.filter(o => o.type === 6).map(o => [o.x, o.y])).toEqual([[3, 4], [5, 6]]);
    m.mounds = [];
    expect(modelHoleToCore(m).objects.some(o => o.type === 6)).toBe(false);
  });
  it('builds a valid core hole from an empty editor hole', () => {
    const m = emptyHole(1, 8, 8);
    m.pins = [{ x: 16, y: 16 }];
    m.tee = { x: 64, y: 100 };
    const c = modelHoleToCore(m);
    expect(c.objects[0]!.type).toBe(3);
    expect(c.objects[1]).toMatchObject({ type: 7, x: 64, y: 100 });
    expect(c.pins).toHaveLength(8);
  });
  it('reports unexportable custom objects and missing pins', () => {
    const m = emptyHole(2, 8, 8);
    m.objects.push({ asset: 'user:palm', flags: 0, x: 1, y: 1 });
    expect(() => modelHoleToCore(m)).toThrow(BridgeError);
    try { modelHoleToCore(m); } catch (e) { expect((e as BridgeError).problems.length).toBe(2); }
  });
});

describe('export planning helpers', () => {
  it('infers tree types', () => {
    expect(inferTreeType([synthHole()])).toEqual({ type: 0xa, mixed: false });
    const h2 = synthHole(); h2.objects.push({ type: 4, flags: 0, x: 1, y: 99 });
    expect(inferTreeType([h2]).mixed).toBe(true);
  });
  it('validates assignments', () => {
    const holes = Array.from({ length: 18 }, synthHole);
    expect(validateAssignments([{ slot: 0, holes }]).filter(i => i.level === 'error')).toEqual([]);
    const errs = validateAssignments([{ slot: 0, holes }, { slot: 0, holes: holes.slice(1) }, { slot: 5, holes }]);
    expect(errs.map(e => e.code)).toEqual(expect.arrayContaining(['slot-twice', 'hole-count', 'slot']));
    const bad = { slot: 1, holes, specials: { bands: [{ hole: 19, yLo: 0, yHi: 1 }], cliffs: [], waterfalls: [], contest: [1, 2] } };
    expect(validateAssignments([bad]).map(e => e.code)).toEqual(expect.arrayContaining(['special-hole', 'contest']));
  });
});
