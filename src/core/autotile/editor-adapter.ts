/**
 * Adapter for the editor UI (src/ui): one TerrainPainter per hole, writing through a
 * callback so the UI can record undo steps (e.g. TerrainBatch.set). Holes use the
 * editor model's row-major terrain (index = y * width + x).
 */
import type { Hole } from '../model/course';
import type { TileSet, WordInfo } from './tileset';
import { TerrainPainter, type PaintOptions, type LayoutOptions } from './painter';
import type { CellChange, Style } from './solver';
import type { WordGrid } from './grid';

export type CellWriter = (index: number, word: number) => void;

export interface SurfacePainter {
  /** round brush dab: centre and radius in cells (fractional allowed), cls = game surface code */
  dab(hole: Hole, cx: number, cy: number, radius: number, cls: number, write: CellWriter, opts?: PaintOptions): CellChange[];
  /** whole cells (rectangle tool) */
  cells(hole: Hole, cells: Iterable<[number, number]>, cls: number, write: CellWriter, opts?: PaintOptions): CellChange[];
  /** flood fill from a cell (fills the connected area of the same surface) */
  fill(hole: Hole, x: number, y: number, cls: number, write: CellWriter, opts?: PaintOptions): CellChange[];
  /** green slope brush: direction 0..15 (16 steps = 360 degrees), strength 0..3 */
  slope(hole: Hole, cx: number, cy: number, radius: number, dir: number, strength: number, write: CellWriter, opts?: PaintOptions): CellChange[];
  /**
   * a whole hole at once: surface codes at SAMPLES x SAMPLES per cell and slope bytes
   * (direction << 4 | strength) at 2 x 2 per cell, both row-major
   */
  layout(hole: Hole, surface: Uint8Array, slope: Uint8Array, write: CellWriter, opts?: LayoutOptions): CellChange[];
  /** call after the terrain changed outside the painter (undo/redo, paste, raw word brush, resize) */
  invalidate(hole: Hole, region?: { x0: number; y0: number; x1: number; y1: number }): void;
  /** surface code under a sub-cell point (eyedropper for surface brushes); x, y in cells */
  surfaceAt(hole: Hole, x: number, y: number): number;
  style: Style;
}

export function createSurfacePainter(ts: TileSet, info: WordInfo): SurfacePainter {
  const painters = new WeakMap<Hole, { p: TerrainPainter; w: number; h: number; buf: Uint16Array }>();
  let writer: CellWriter = () => {};
  const self: SurfacePainter = {
    style: 'mix',
    dab: (hole, cx, cy, r, cls, write, opts) => run(hole, write, p => p.paintCircle(cx, cy, r, cls, opts)),
    cells: (hole, cells, cls, write, opts) => run(hole, write, p => p.paintCells(cells, cls, opts)),
    fill: (hole, x, y, cls, write, opts) => run(hole, write, p => p.fill(Math.floor(x * 8) + 4, Math.floor(y * 8) + 4, cls, opts)),
    slope: (hole, cx, cy, r, dir, s, write, opts) => run(hole, write, p => p.paintSlope(cx, cy, r, dir, s, opts)),
    layout: (hole, surface, slope, write, opts) => run(hole, write, p => p.paintLayout(surface, slope, opts)),
    invalidate: (hole, region) => {
      const e = painters.get(hole);
      if (!e) return;
      if (e.w !== hole.width || e.h !== hole.height || e.buf !== hole.terrain) { painters.delete(hole); return; }
      const r = region ?? { x0: 0, y0: 0, x1: hole.width, y1: hole.height };
      e.p.resync(r.x0, r.y0, r.x1, r.y1);
    },
    surfaceAt: (hole, x, y) => {
      const p = get(hole).p;
      return p.sampleAt(Math.min(p.sampleWidth - 1, Math.max(0, Math.floor(x * 8))), Math.min(p.sampleHeight - 1, Math.max(0, Math.floor(y * 8))));
    },
  };
  function get(hole: Hole) {
    let e = painters.get(hole);
    if (!e || e.w !== hole.width || e.h !== hole.height || e.buf !== hole.terrain) {
      const grid: WordGrid = {
        width: hole.width, height: hole.height,
        get: (x, y) => hole.terrain[y * hole.width + x]!,
        set: (x, y, w) => writer(y * hole.width + x, w),
      };
      e = { p: new TerrainPainter(ts, info, grid), w: hole.width, h: hole.height, buf: hole.terrain };
      painters.set(hole, e);
    }
    e.p.style = self.style;
    return e;
  }
  function run(hole: Hole, write: CellWriter, f: (p: TerrainPainter) => CellChange[]): CellChange[] {
    const e = get(hole);
    writer = write;
    try { return f(e.p); } finally { writer = () => {}; }
  }
  return self;
}
