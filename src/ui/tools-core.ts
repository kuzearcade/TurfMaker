/** Pure editing algorithms used by the tools (unit-tested, no DOM). */
import type { Hole, HoleObject } from '../core/model/course';
import { isManagedObject } from './objects';
import { TerrainBatch } from './commands';
import type { Clipboard } from './store';
import { cellIndex, inBounds, UNITS_PER_CELL } from './units';
import { shownAt } from '../core/course/height';

/** Cells covered by a round-ish brush of the given size centred on (cx, cy). */
export function brushCells(cx: number, cy: number, size: number): [number, number][] {
  const out: [number, number][] = [];
  const r = (size - 1) / 2;
  const x0 = Math.floor(cx - r), y0 = Math.floor(cy - r);
  for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) {
    if (size >= 3) { const dx = x - cx, dy = y - cy; if (dx * dx + dy * dy > (r + 0.5) * (r + 0.5)) continue; }
    out.push([x, y]);
  }
  return out;
}

/** Cells on the line between two cells (Bresenham), so fast strokes leave no gaps. */
export function lineCells(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const out: [number, number][] = [];
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy, x = x0, y = y0;
  for (;;) {
    out.push([x, y]);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return out;
}

/**
 * Optional surface-class painting (auto-tiling, src/core/autotile). When a SurfacePainter
 * is supplied (e.g. from Ports), terrain brushes can paint a surface class and let the
 * engine choose edge/corner words; without it the raw word paint below is used.
 */
export interface SurfacePainterPort {
  dab(hole: Hole, cx: number, cy: number, radius: number, cls: number, write: (index: number, word: number) => void): unknown;
}

/** Surface-class dab through a SurfacePainterPort; brush size in cells as for paintAt. */
export function paintSurfaceAt(batch: TerrainBatch, hole: Hole, painter: SurfacePainterPort, cx: number, cy: number, size: number, cls: number): void {
  painter.dab(hole, cx + 0.5, cy + 0.5, size / 2, cls, (k, v) => { batch.set(k, v); });
}

export function paintAt(batch: TerrainBatch, hole: Hole, cx: number, cy: number, size: number, value: number): void {
  for (const [x, y] of brushCells(cx, cy, size)) if (inBounds(hole, x, y)) batch.set(cellIndex(hole, x, y), value);
}

export function paintLine(batch: TerrainBatch, hole: Hole, ax: number, ay: number, bx: number, by: number, size: number, value: number): void {
  for (const [x, y] of lineCells(ax, ay, bx, by)) paintAt(batch, hole, x, y, size, value);
}

export function normRect(ax: number, ay: number, bx: number, by: number): { x0: number; y0: number; x1: number; y1: number } {
  return { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx) + 1, y1: Math.max(ay, by) + 1 };
}

export function fillRect(batch: TerrainBatch, hole: Hole, x0: number, y0: number, x1: number, y1: number, value: number): void {
  for (let y = Math.max(0, y0); y < Math.min(hole.height, y1); y++)
    for (let x = Math.max(0, x0); x < Math.min(hole.width, x1); x++) batch.set(cellIndex(hole, x, y), value);
}

/** 4-connected flood fill of the region sharing the start cell's value. */
export function floodFill(batch: TerrainBatch, hole: Hole, sx: number, sy: number, value: number, limit = 1 << 22): number {
  if (!inBounds(hole, sx, sy)) return 0;
  const target = hole.terrain[cellIndex(hole, sx, sy)];
  if (target === undefined || target === value) return 0;
  const seen = new Uint8Array(hole.width * hole.height);
  const stack = [sx, sy];
  let n = 0;
  while (stack.length && n < limit) {
    const y = stack.pop()!, x = stack.pop()!;
    if (!inBounds(hole, x, y)) continue;
    const k = cellIndex(hole, x, y);
    if (seen[k] || hole.terrain[k] !== target) continue;
    seen[k] = 1; batch.set(k, value); n++;
    stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
  }
  return n;
}

export function copyRegion(hole: Hole, r: { x0: number; y0: number; x1: number; y1: number }): Clipboard {
  const x0 = Math.max(0, r.x0), y0 = Math.max(0, r.y0), x1 = Math.min(hole.width, r.x1), y1 = Math.min(hole.height, r.y1);
  const w = Math.max(0, x1 - x0), h = Math.max(0, y1 - y0);
  const cells = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cells[y * w + x] = hole.terrain[cellIndex(hole, x0 + x, y0 + y)]!;
  const ux0 = x0 * UNITS_PER_CELL, uy0 = y0 * UNITS_PER_CELL, ux1 = x1 * UNITS_PER_CELL, uy1 = y1 * UNITS_PER_CELL;
  const objects = hole.objects
    .filter(o => o.x >= ux0 && o.x < ux1 && o.y >= uy0 && o.y < uy1)
    .map(o => { const c: Clipboard['objects'][number] = { asset: o.asset, flags: o.flags, dx: o.x - ux0, dy: o.y - uy0 }; if (o.type !== undefined) c.type = o.type; return c; });
  return { w, h, cells, objects };
}

export function mirrorClipboard(c: Clipboard, axis: 'x' | 'y'): Clipboard {
  const cells = new Uint16Array(c.cells.length);
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
    const sx = axis === 'x' ? c.w - 1 - x : x, sy = axis === 'y' ? c.h - 1 - y : y;
    cells[y * c.w + x] = c.cells[sy * c.w + sx]!;
  }
  const W = c.w * UNITS_PER_CELL, H = c.h * UNITS_PER_CELL;
  return { ...c, cells, objects: c.objects.map(o => ({ ...o, dx: axis === 'x' ? W - 1 - o.dx : o.dx, dy: axis === 'y' ? H - 1 - o.dy : o.dy })) };
}

/** Write clipboard terrain at cell (x, y); returns the objects to add (map units). */
export function pasteTerrain(batch: TerrainBatch, hole: Hole, c: Clipboard, x: number, y: number): HoleObject[] {
  for (let j = 0; j < c.h; j++) for (let i = 0; i < c.w; i++) {
    const tx = x + i, ty = y + j;
    if (inBounds(hole, tx, ty)) batch.set(cellIndex(hole, tx, ty), c.cells[j * c.w + i]!);
  }
  const ux = x * UNITS_PER_CELL, uy = y * UNITS_PER_CELL;
  return c.objects
    .map(o => { const n: HoleObject = { asset: o.asset, flags: o.flags, x: ux + o.dx, y: uy + o.dy }; if (o.type !== undefined) n.type = o.type; return n; })
    .filter(o => o.x >= 0 && o.y >= 0 && o.x < hole.width * UNITS_PER_CELL && o.y < hole.height * UNITS_PER_CELL);
}

export type Hit = { kind: 'object'; index: number } | { kind: 'pin'; index: number } | { kind: 'mound'; index: number } | { kind: 'tee' } | null;

/** Find what is under map point (ux, uy) within radius (map units). Topmost first. Things on raised ground are found where they are shown. */
export function hitTest(hole: Hole, ux: number, uy: number, radius: number, objRadius: (o: HoleObject) => number = () => radius): Hit {
  const d = (x: number, y: number) => Math.hypot(x - ux, y - uy);
  const up = (p: { x: number; y: number }) => { const s = shownAt(hole.mounds, p); return d(s.x, s.y); };
  if (up(hole.tee) <= radius) return { kind: 'tee' };
  for (let i = hole.pins.length - 1; i >= 0; i--) if (up(hole.pins[i]!) <= radius) return { kind: 'pin', index: i };
  for (let i = hole.mounds.length - 1; i >= 0; i--) if (d(hole.mounds[i]!.x, hole.mounds[i]!.y) <= radius) return { kind: 'mound', index: i };
  for (let i = hole.objects.length - 1; i >= 0; i--) { const o = hole.objects[i]!; if (isManagedObject(o)) continue; if (up(o) <= objRadius(o)) return { kind: 'object', index: i }; }
  return null;
}

/** Sort objects so the y-ordered types appear in ascending y (the game requires it). Stable. */
export function sortObjectsForGame(objects: HoleObject[], yOrdered: readonly number[]): HoleObject[] {
  const ordered = objects.filter(o => o.type !== undefined && yOrdered.includes(o.type)).sort((a, b) => a.y - b.y);
  let i = 0;
  return objects.map(o => (o.type !== undefined && yOrdered.includes(o.type) ? ordered[i++]! : o));
}
