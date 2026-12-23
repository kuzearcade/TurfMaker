/**
 * Derives the three pieces of hole data the behind-the-golfer 3D view reads, from the terrain map:
 *   - the fairway outline polygon (hole +0x0E, called "cupGrid" in src/core/course),
 *   - the water-crossing list (hole +0x0A, "markers"),
 *   - the 3D stamp objects: type 0 (green), type 1 (bunker) and type 2 (round pond).
 * See docs/format/scene3d.md for what each one does in the game and how the rules below were found.
 */
import type { CupGridPoint, MarkerEntry, HoleObject } from '../course/types';
import { buildSurfaceGrid, blobs, SAMPLE, type SurfaceFn, type SurfaceGrid, type MapLike } from './grid';

/** Surface classes (src/core/gfx/surface.ts SURFACE_NAMES). */
const S_FAIRWAY = 0, S_GREEN = 3, S_TEE = 4, S_OB = 5, S_WATER = 6, S_SEA = 7, S_BUNKER = 0xb;
const WATER = new Set([S_WATER, S_SEA]);

export const OBJ_GREEN = 0, OBJ_BUNKER = 1, OBJ_POND = 2, OBJ_TEE = 7;
export const SCENE3D_TYPES: ReadonlySet<number> = new Set([OBJ_GREEN, OBJ_BUNKER, OBJ_POND]);

/** Limits the game code imposes / the originals respect. */
export const OUTLINE_MAX_POINTS = 50;
const DEFAULT_FLAGS: Record<number, number> = { [OBJ_GREEN]: 0x14, [OBJ_BUNKER]: 0x04, [OBJ_POND]: 0x14 };

export interface Scene3dInput extends MapLike { objects: readonly HoleObject[] }

export interface Scene3dLists {
  cupGrid: CupGridPoint[];
  markers: MarkerEntry[];
  /** The hole's object list with every type 0/1/2 record replaced by generated ones. */
  objects: HoleObject[];
}

export interface Scene3dOptions {
  /** Smallest bunker (in 4x4-unit samples) that gets a bunker stamp. Default 4. */
  minBunker?: number;
  /** Shortest water crossing kept, in map units. Default 32. */
  minCrossing?: number;
}

const r16 = (v: number) => Math.round(v / 16) * 16;

// ---------------------------------------------------------------- outline polygon

/** Ramer-Douglas-Peucker on an open polyline. */
function simplify(pts: { x: number; y: number }[], eps: number): number[] {
  const keep = new Uint8Array(pts.length);
  if (pts.length) { keep[0] = 1; keep[pts.length - 1] = 1; }
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b <= a + 1) continue;
    const A = pts[a]!, B = pts[b]!;
    const dx = B.x - A.x, dy = B.y - A.y, len = Math.sqrt(dx * dx + dy * dy) || 1; // not Math.hypot: engines may differ in the last bit
    let best = -1, bd = -1;
    for (let i = a + 1; i < b; i++) {
      const P = pts[i]!;
      const d = Math.abs(dy * (P.x - A.x) - dx * (P.y - A.y)) / len;
      if (d > bd) { bd = d; best = i; }
    }
    if (bd > eps) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  const out: number[] = [];
  keep.forEach((k, i) => { if (k) out.push(i); });
  return out;
}

/** Is the first non-playing surface outward from (sx, sy) water (rather than out of bounds / map edge)? */
function waterOutside(g: SurfaceGrid, sx: number, sy: number, dir: -1 | 1): boolean {
  const y = Math.min(g.h - 1, Math.max(0, sy));
  for (let d = 1; d < 40; d++) {
    const x = sx + dir * d;
    if (x < 0 || x >= g.w) return false;
    const c = g.s[y * g.w + x]!;
    if (WATER.has(c)) return true;
    if (c === S_OB) return false;
  }
  return false;
}

export function fairwayOutline(g: SurfaceGrid, minBlob = 16): CupGridPoint[] {
  // ignore specks of fairway
  const fw = blobs(g, new Set([S_FAIRWAY]), minBlob);
  if (!fw.length) return [];
  const mask = new Uint8Array(g.w * g.h);
  for (const b of fw) for (const k of b.cells) mask[k] = 1;
  const rowsPer = 16 / SAMPLE;
  const rows: { y: number; l: number; r: number; sy: number }[] = [];
  for (let sy = 0; sy < g.h; sy += rowsPer) {
    let l = -1, r = -1;
    for (let x = 0; x < g.w; x++) if (mask[sy * g.w + x]) { if (l < 0) l = x; r = x; }
    if (l >= 0) rows.push({ y: sy * SAMPLE, l, r, sy });
  }
  if (!rows.length) return [];
  const first = rows[0]!, last = rows[rows.length - 1]!;
  const left = rows.map(r => ({ x: r.l * SAMPLE, y: r.y, sx: r.l, sy: r.sy }));
  const right = rows.map(r => ({ x: (r.r + 1) * SAMPLE, y: r.y, sx: r.r, sy: r.sy })).reverse();
  const top = { x: Math.round((first.l + first.r + 1) * SAMPLE / 2), y: first.y };
  const bottom = { x: Math.round((last.l + last.r + 1) * SAMPLE / 2), y: last.y + 16 };
  const lf = left.map(p => waterOutside(g, p.sx, p.sy, -1));
  const rf = right.map(p => waterOutside(g, p.sx, p.sy, 1));
  // simplify each run of equally-flagged edge points on its own, so a flag change always keeps a vertex
  const chain = (pts: typeof left, fl: boolean[], eps: number): CupGridPoint[] => {
    const out: CupGridPoint[] = [];
    for (let a = 0; a < pts.length;) {
      let b = a; while (b + 1 < pts.length && fl[b + 1] === fl[a]) b++;
      for (const i of simplify(pts.slice(a, b + 1), eps)) { const p = pts[a + i]!; out.push({ x: p.x, y: p.y, flag: fl[a]! }); }
      a = b + 1;
    }
    return out;
  };
  for (let eps = 3; ; eps += 1) {
    const l = chain(left, lf, eps), r = chain(right, rf, eps);
    if (l.length + r.length + 2 <= OUTLINE_MAX_POINTS || eps > 400) {
      return [{ ...top, flag: false }, ...l, { ...bottom, flag: false }, ...r].slice(0, OUTLINE_MAX_POINTS);
    }
  }
}

// ---------------------------------------------------------------- water crossings

/**
 * Water crossings: y ranges (16-unit rows) where water lies across the line of play AND fills at least 40%
 * of the row. The line of play runs from the green stamp through the middle of the fairway/green/tee rows
 * down to the tee; rows with none of those are interpolated. Round-pond prefabs are drawn as stamps and
 * are left out. Rows past the tee are ignored.
 */
export function waterCrossings(g: SurfaceGrid, green: { x: number; y: number } | undefined, teeY: number | undefined,
  ponds: readonly { x: number; y: number }[], minLen = 32): MarkerEntry[] {
  const s = g.s.slice();
  for (const p of ponds) {
    for (let y = Math.max(0, (p.y - 72) >> 2); y < Math.min(g.h, (p.y + 72) >> 2); y++)
      for (let x = Math.max(0, (p.x - 72) >> 2); x < Math.min(g.w, (p.x + 72) >> 2); x++)
        if (WATER.has(s[y * g.w + x]!)) s[y * g.w + x] = 1;
  }
  const gx = green ? green.x / SAMPLE : g.w / 2, gy = green ? green.y / SAMPLE : 0;
  const cen = new Float64Array(g.h).fill(NaN);
  for (let y = 0; y < g.h; y++) {
    let l = -1, r = -1;
    for (let x = 0; x < g.w; x++) { const c = s[y * g.w + x]!; if (c === S_FAIRWAY || c === S_GREEN || c === S_TEE) { if (l < 0) l = x; r = x; } }
    if (l >= 0 && y >= gy) cen[y] = (l + r + 1) / 2;
  }
  const known: number[] = [];
  for (let y = 0; y < g.h; y++) if (!Number.isNaN(cen[y]!)) known.push(y);
  const lineX = (y: number): number => {
    if (y < gy || !known.length) return gx;
    if (!Number.isNaN(cen[y]!)) return cen[y]!;
    let lo = -1, hi = -1;
    for (const k of known) { if (k < y) lo = k; else if (k > y) { hi = k; break; } }
    if (lo < 0) return cen[hi]!;
    if (hi < 0) return cen[lo]!;
    return cen[lo]! + (cen[hi]! - cen[lo]!) * (y - lo) / (hi - lo);
  };
  const yEnd = teeY !== undefined ? Math.min(g.h * SAMPLE, teeY + 16) : g.h * SAMPLE;
  const out: MarkerEntry[] = [];
  let cur: [number, number] | undefined;
  for (let y = 0; y < yEnd; y += 16) {
    let wet = 0, tot = 0;
    for (let yy = y >> 2; yy < Math.min(g.h, (y >> 2) + 4); yy++) {
      const c = Math.floor(lineX(yy));
      for (let x = c - 4; x <= c + 4; x++) if (x >= 0 && x < g.w) { tot++; if (WATER.has(s[yy * g.w + x]!)) wet++; }
    }
    // ...and the row as a whole must be at least 40% water (inside the 32-unit map border)
    let rw = 0, rt = 0;
    for (let yy = y >> 2; yy < Math.min(g.h, (y >> 2) + 4); yy++) for (let x = 8; x < g.w - 8; x++) { rt++; if (WATER.has(s[yy * g.w + x]!)) rw++; }
    if (tot && wet * 2 > tot && rw >= 0.4 * rt) {
      if (cur && y - cur[1] <= 16) cur[1] = y + 16;
      else { if (cur) out.push({ a: cur[0], b: cur[1] }); cur = [y, y + 16]; }
    } else if (cur && y - cur[1] >= 16) { out.push({ a: cur[0], b: cur[1] }); cur = undefined; }
  }
  if (cur) out.push({ a: cur[0], b: cur[1] });
  return out.filter(m => m.b - m.a >= minLen);
}

// ---------------------------------------------------------------- stamps

function inheritFlags(old: readonly HoleObject[], type: number, box: { x0: number; y0: number; x1: number; y1: number }): number {
  const o = old.find(o => o.type === type && o.x >= box.x0 - 16 && o.x < box.x1 + 16 && o.y >= box.y0 - 16 && o.y < box.y1 + 16);
  return o ? o.flags : DEFAULT_FLAGS[type]!;
}

export function stampObjects(g: SurfaceGrid, old: readonly HoleObject[], minBunker = 4): HoleObject[] {
  const out: HoleObject[] = [];
  const greens = blobs(g, new Set([S_GREEN]), 4).sort((a, b) => b.area - a.area);
  const gr = greens[0];
  if (gr) {
    const prev = old.find(o => o.type === OBJ_GREEN);
    out.push({ type: OBJ_GREEN, flags: prev ? prev.flags : DEFAULT_FLAGS[OBJ_GREEN]!, x: r16(gr.cx), y: r16(gr.cy) });
  } else {
    // no green in the map: keep whatever green record there was
    for (const o of old) if (o.type === OBJ_GREEN) out.push({ ...o });
  }
  const bunkers = blobs(g, new Set([S_BUNKER]), minBunker).sort((a, b) => a.cy - b.cy || a.cx - b.cx);
  for (const b of bunkers) out.push({ type: OBJ_BUNKER, flags: inheritFlags(old, OBJ_BUNKER, b), x: r16(b.cx), y: r16(b.cy) });
  for (const b of blobs(g, WATER, 4)) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0, fill = b.area * SAMPLE * SAMPLE / (w * h);
    if (w >= 120 && w <= 136 && h >= 120 && h <= 136 && fill > 0.7 && fill < 0.9) {
      out.push({ type: OBJ_POND, flags: inheritFlags(old, OBJ_POND, b), x: r16((b.x0 + b.x1) / 2), y: r16((b.y0 + b.y1) / 2) });
    }
  }
  return out;
}

// ---------------------------------------------------------------- all together

/** A copy of a ROM hole with its 3D lists (outline, crossings, stamp objects) regenerated from its map. */
export function withGeneratedScene3d<T extends Scene3dInput & { cupGrid: CupGridPoint[]; markers: MarkerEntry[]; objects: HoleObject[] }>(hole: T, surf: SurfaceFn, opts: Scene3dOptions = {}): T {
  const g = generateScene3d(hole, surf, opts);
  return { ...hole, cupGrid: g.cupGrid, markers: g.markers, objects: g.objects };
}

export function generateScene3d(hole: Scene3dInput, surf: SurfaceFn, opts: Scene3dOptions = {}): Scene3dLists {
  const g = buildSurfaceGrid(hole, surf);
  const stamps = stampObjects(g, hole.objects, opts.minBunker ?? 4);
  const green = stamps.find(o => o.type === OBJ_GREEN);
  const tee = hole.objects.find(o => o.type === OBJ_TEE);
  const markers = waterCrossings(g, green, tee?.y, stamps.filter(o => o.type === OBJ_POND), opts.minCrossing ?? 32);
  const cupGrid = fairwayOutline(g);
  // splice the stamps in where the first old stamp record was (or at the end)
  const at = hole.objects.findIndex(o => SCENE3D_TYPES.has(o.type));
  const rest = hole.objects.filter(o => !SCENE3D_TYPES.has(o.type)).map(o => ({ ...o }));
  const idx = at < 0 ? rest.length : hole.objects.slice(0, at).filter(o => !SCENE3D_TYPES.has(o.type)).length;
  const objects = [...rest.slice(0, idx), ...stamps, ...rest.slice(idx)];
  return { cupGrid, markers, objects };
}
