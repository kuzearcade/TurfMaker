/**
 * Surface sample grid for a hole: surface class per 4x4 map-unit sample (4 samples per cell side),
 * built from the terrain map with the game's own surface query (src/core/gfx/surface).
 */
import type { P1Image } from '../rom/p1';
import { surfaceAt } from '../gfx/surface';
import { placeholderSurface } from '../customassets/terrain';

export const SAMPLE = 4; // map units per sample
export const PER_CELL = 16 / SAMPLE;

export interface SurfaceGrid {
  /** samples across (x) and along (y) */
  w: number; h: number;
  /** surface class per sample, row-major (index = y * w + x) */
  s: Uint8Array;
}

/** Minimal hole shape needed here (column-major map like src/core/course Hole). */
export interface MapLike { width: number; height: number; map: Uint16Array }

/** Surface lookup function: terrain word + position inside the 16x16 cell -> surface class. */
export type SurfaceFn = (word: number, sx: number, sy: number) => number;

export function romSurfaceFn(p1: P1Image): SurfaceFn {
  const cache = new Map<number, Uint8Array>();
  return (word, sx, sy) => {
    // custom texture placeholders (editor model words) are their surface over the whole cell
    const ps = placeholderSurface(word);
    if (ps !== undefined) return ps;
    const id = word & 0x1fff;
    let t = cache.get(id);
    if (!t) {
      t = new Uint8Array(PER_CELL * PER_CELL);
      for (let y = 0; y < PER_CELL; y++) for (let x = 0; x < PER_CELL; x++) t[y * PER_CELL + x] = surfaceAt(p1, id, x * SAMPLE + 2, y * SAMPLE + 2);
      cache.set(id, t);
    }
    return t[((sy >> 2) & 3) * PER_CELL + ((sx >> 2) & 3)]!;
  };
}

export function buildSurfaceGrid(hole: MapLike, surf: SurfaceFn): SurfaceGrid {
  const w = hole.width * PER_CELL, h = hole.height * PER_CELL;
  const s = new Uint8Array(w * h);
  for (let cx = 0; cx < hole.width; cx++) for (let cy = 0; cy < hole.height; cy++) {
    const word = hole.map[cx * hole.height + cy]!;
    for (let j = 0; j < PER_CELL; j++) for (let i = 0; i < PER_CELL; i++) {
      s[(cy * PER_CELL + j) * w + cx * PER_CELL + i] = surf(word, i * SAMPLE, j * SAMPLE);
    }
  }
  return { w, h, s };
}

export interface Blob {
  surface: number;
  /** sample count */
  area: number;
  /** centroid in map units */
  cx: number; cy: number;
  /** bounding box in map units (inclusive min, exclusive max) */
  x0: number; y0: number; x1: number; y1: number;
  /** sample indices (row-major) */
  cells: Int32Array;
}

/** 4-connected components of the samples whose class is in `classes`. */
export function blobs(g: SurfaceGrid, classes: ReadonlySet<number>, minArea = 1): Blob[] {
  const seen = new Uint8Array(g.w * g.h);
  const out: Blob[] = [];
  const stack: number[] = [];
  for (let i = 0; i < g.s.length; i++) {
    if (seen[i] || !classes.has(g.s[i]!)) continue;
    const cells: number[] = [];
    stack.push(i); seen[i] = 1;
    while (stack.length) {
      const k = stack.pop()!; cells.push(k);
      const x = k % g.w, y = (k / g.w) | 0;
      const nb = [x > 0 ? k - 1 : -1, x < g.w - 1 ? k + 1 : -1, y > 0 ? k - g.w : -1, y < g.h - 1 ? k + g.w : -1];
      for (const n of nb) if (n >= 0 && !seen[n] && classes.has(g.s[n]!)) { seen[n] = 1; stack.push(n); }
    }
    if (cells.length < minArea) continue;
    let sx = 0, sy = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const k of cells) { const x = k % g.w, y = (k / g.w) | 0; sx += x; sy += y; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    out.push({ surface: g.s[cells[0]!]!, area: cells.length, cx: (sx / cells.length + 0.5) * SAMPLE, cy: (sy / cells.length + 0.5) * SAMPLE,
      x0: x0 * SAMPLE, y0: y0 * SAMPLE, x1: (x1 + 1) * SAMPLE, y1: (y1 + 1) * SAMPLE, cells: Int32Array.from(cells) });
  }
  return out;
}
