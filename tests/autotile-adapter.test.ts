import { TileSet, createSurfacePainter, rowMajorGrid, type WordInfo } from '../src/core/autotile';
import { emptyHole } from '../src/core/model/course';

const info: WordInfo = {
  surface: (w, x) => ((w & 0x1fff) === 0x10 ? 0 : (w & 0x1fff) === 0x20 ? (x < 8 ? 0 : 1) : (w & 0x1fff) === 0x21 ? (x < 8 ? 1 : 0) : 1),
  pixels: () => new Uint8Array(768),
  slopes: () => [0, 0, 0, 0],
};

describe('editor adapter', () => {
  it('writes through the callback and follows invalidation', () => {
    const ts = new TileSet([0x10, 0x20, 0x21, 0x110], info);
    const g = new Uint16Array(16 * 16).fill(0x110);
    g[5] = 0x10; g[6] = 0x20; g[7] = 0x21; // every word appears in the "originals"
    ts.learn([{ course: 0, grid: rowMajorGrid(16, 16, g) }]);
    const sp = createSurfacePainter(ts, info);
    const hole = emptyHole(1, 16, 16); hole.terrain.fill(0x110);
    const writes: [number, number][] = [];
    sp.dab(hole, 8, 8, 2, 0, (k, v) => { writes.push([k, v]); hole.terrain[k] = v; });
    expect(writes.length).toBeGreaterThan(0);
    expect(hole.terrain[8 * 16 + 8]).toBe(0x10);
    expect(sp.surfaceAt(hole, 8.5, 8.5)).toBe(0);
    // external edit (undo): the painter re-reads targets
    for (const [k] of writes) hole.terrain[k] = 0x110;
    sp.invalidate(hole);
    expect(sp.surfaceAt(hole, 8.5, 8.5)).toBe(1);
  });
});
