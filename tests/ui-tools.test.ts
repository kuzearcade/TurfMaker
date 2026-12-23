import { emptyHole } from '../src/core/model/course';
import { TerrainBatch } from '../src/ui/commands';
import { brushCells, lineCells, floodFill, fillRect, copyRegion, mirrorClipboard, pasteTerrain, hitTest, sortObjectsForGame, normRect } from '../src/ui/tools-core';

describe('tool algorithms', () => {
  it('brush sizes', () => {
    expect(brushCells(5, 5, 1)).toEqual([[5, 5]]);
    expect(brushCells(5, 5, 2).length).toBe(4);
    expect(brushCells(5, 5, 3).length).toBe(9);
    expect(brushCells(5, 5, 5).length).toBeLessThan(25); // rounded
  });
  it('line has no gaps', () => {
    const l = lineCells(0, 0, 5, 2);
    expect(l[0]).toEqual([0, 0]); expect(l[l.length - 1]).toEqual([5, 2]);
    for (let i = 1; i < l.length; i++) expect(Math.max(Math.abs(l[i]![0] - l[i - 1]![0]), Math.abs(l[i]![1] - l[i - 1]![1]))).toBe(1);
  });
  it('flood fill stays inside a region', () => {
    const h = emptyHole(1, 6, 6);
    const b0 = new TerrainBatch(0, h); fillRect(b0, h, 0, 2, 6, 3, 9); // wall across row 2
    const b = new TerrainBatch(0, h);
    expect(floodFill(b, h, 0, 0, 5)).toBe(12);
    expect(h.terrain[0]).toBe(5); expect(h.terrain[3 * 6]).toBe(0); expect(h.terrain[2 * 6]).toBe(9);
    expect(floodFill(new TerrainBatch(0, h), h, 0, 0, 5)).toBe(0);
  });
  it('copy, mirror and paste', () => {
    const h = emptyHole(1, 4, 4);
    h.terrain.set([1, 2, 0, 0, 3, 4, 0, 0]);
    h.objects.push({ asset: 'game:x', type: 4, flags: 0, x: 4, y: 20 });
    const cb = copyRegion(h, normRect(0, 0, 1, 1));
    expect(Array.from(cb.cells)).toEqual([1, 2, 3, 4]);
    expect(cb.objects).toEqual([{ asset: 'game:x', type: 4, flags: 0, dx: 4, dy: 20 }]);
    const m = mirrorClipboard(cb, 'x');
    expect(Array.from(m.cells)).toEqual([2, 1, 4, 3]);
    expect(m.objects[0]!.dx).toBe(27);
    const b = new TerrainBatch(0, h);
    const objs = pasteTerrain(b, h, m, 2, 2);
    expect(h.terrain[2 * 4 + 2]).toBe(2); expect(h.terrain[3 * 4 + 3]).toBe(3);
    expect(objs).toEqual([{ asset: 'game:x', type: 4, flags: 0, x: 59, y: 52 }]);
    // pasting partly outside clips
    expect(pasteTerrain(new TerrainBatch(0, h), h, m, 3, 3).length).toBe(0);
  });
  it('hit test prefers tee, then pins, mounds, objects', () => {
    const h = emptyHole(1, 8, 8);
    h.tee = { x: 10, y: 10 }; h.pins.push({ x: 50, y: 50 }); h.objects.push({ asset: 'a', flags: 0, x: 52, y: 52 });
    expect(hitTest(h, 11, 11, 4)).toEqual({ kind: 'tee' });
    expect(hitTest(h, 51, 51, 4)).toEqual({ kind: 'pin', index: 0 });
    expect(hitTest(h, 54, 54, 3)).toEqual({ kind: 'object', index: 0 });
    expect(hitTest(h, 100, 100, 4)).toBeNull();
  });
  it('sorts y-ordered object types only', () => {
    const objs = [{ asset: 'a', type: 4, flags: 0, x: 0, y: 30 }, { asset: 'b', type: 3, flags: 0, x: 0, y: 5 }, { asset: 'c', type: 5, flags: 0, x: 0, y: 10 }];
    expect(sortObjectsForGame(objs, [4, 5]).map(o => o.asset)).toEqual(['c', 'b', 'a']);
  });
});
