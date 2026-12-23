/**
 * Hole yardage along the playing line. Golf yardage is measured from the tee along the line of
 * play (the middle of the fairway around doglegs) to the green, not as the crow flies. We find
 * the cheapest path over the hole's surface map from the tee to the middle of the pin positions,
 * where fairway, green and tee are cheap, rough a little dearer and hazards / out of bounds much
 * dearer, then measure that path's real length (4 map units per yard, 16 per cell).
 */
import { dhypot } from '../artgen/detmath';
import type { P1Image } from '../rom/p1';
import type { Hole } from '../course/types';
import { cellSurface } from '../gfx/surface';
import { placeholderSurface } from '../customassets/terrain';

/** Cost per cell length by surface code (see gfx/surface.ts). */
export const DEFAULT_COSTS: Record<number, number> = {
  // tuned against the 72 original holes (mean error 6.5 yards, straight line 9.3)
  0: 1, 3: 1, 4: 1,            // fairway, green, tee
  1: 2, 8: 2,                  // rough, hard surface (cart path, bridge)
  0xb: 1.7, 2: 1.5,            // bunker, heavy rough / tree areas
  6: 2, 7: 4, 5: 4,            // water hazard, water out of play, out of bounds
};

// 16-neighbourhood: king moves plus knight moves (smoother angles than 8 directions)
const MOVES: [number, number][] = [];
for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
  if (!dx && !dy) continue;
  if (Math.abs(dx) === 2 && Math.abs(dy) === 2) continue;
  if ((Math.abs(dx) === 2 && dy === 0) || (Math.abs(dy) === 2 && dx === 0)) continue;
  MOVES.push([dx, dy]);
}

class Heap {
  private k: number[] = []; private v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p]! <= key) break; k[i] = k[p]!; v[i] = v[p]!; i = p; }
    k[i] = key; v[i] = val;
  }
  pop(): [number, number] {
    const k = this.k, v = this.v; const rk = k[0]!, rv = v[0]!;
    const lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      let i = 0; const n = k.length;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1]! < k[c]!) c++; if (k[c]! >= lk) break; k[i] = k[c]!; v[i] = v[c]!; i = c; }
      k[i] = lk; v[i] = lv;
    }
    return [rk, rv];
  }
}

export interface PlayingLine { yards: number; straightYards: number; path: { x: number; y: number }[] }

/** Cell (column-major map) surface codes for a hole. */
export function holeSurfaces(p1: P1Image, h: Hole): Uint8Array {
  const n = h.width * h.height, out = new Uint8Array(n), memo = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const w = h.map[i]!; let s = memo.get(w);
    if (s === undefined) { s = placeholderSurface(w) ?? cellSurface(p1, w); memo.set(w, s); }
    out[i] = s;
  }
  return out;
}

/** Tee position and the middle of the pin positions (map units). */
export function teeAndPinCentre(h: Hole): { tee: { x: number; y: number }; pin: { x: number; y: number } } | undefined {
  const t = h.objects.find(o => o.type === 7);
  if (!t || !h.pins.length) return undefined;
  return { tee: { x: t.x, y: t.y }, pin: { x: h.pins.reduce((s, p) => s + p.x, 0) / h.pins.length, y: h.pins.reduce((s, p) => s + p.y, 0) / h.pins.length } };
}

export function playingLine(p1: P1Image, h: Hole, surfaces = holeSurfaces(p1, h), COST: Record<number, number> = DEFAULT_COSTS): PlayingLine | undefined {
  const tp = teeAndPinCentre(h); if (!tp) return undefined;
  const W = h.width, H = h.height;
  const cell = (v: number, max: number) => Math.max(0, Math.min(max - 1, Math.floor(v / 16)));
  const sx = cell(tp.tee.x, W), sy = cell(tp.tee.y, H), gx = cell(tp.pin.x, W), gy = cell(tp.pin.y, H);
  const straightYards = dhypot(tp.pin.x - tp.tee.x, tp.pin.y - tp.tee.y) / 4;
  const n = W * H, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1);
  const idx = (x: number, y: number) => x * H + y;
  const cost = (i: number) => COST[surfaces[i]!] ?? 3;
  // par 3s are played straight at the green: the yardage is the carry
  if (h.par <= 3) return { yards: straightYards, straightYards, path: [tp.tee, tp.pin] };
  const start = idx(sx, sy), goal = idx(gx, gy);
  dist[start] = 0;
  const heap = new Heap(); heap.push(0, start);
  while (heap.size) {
    const [d, i] = heap.pop();
    if (d > dist[i]!) continue;
    if (i === goal) break;
    const x = Math.floor(i / H), y = i % H;
    // A*-free Dijkstra, the maps are small (<13k cells)
    for (const [dx, dy] of MOVES) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const j = idx(X, Y);
      const len = dhypot(dx, dy);
      const nd = d + len * (cost(i) + cost(j)) / 2;
      if (nd < dist[j]!) { dist[j] = nd; prev[j] = i; heap.push(nd, j); }
    }
  }
  if (!isFinite(dist[goal]!)) return { yards: straightYards, straightYards, path: [tp.tee, tp.pin] };
  // path in map units: tee -> cell centres -> pin
  const cells: number[] = [];
  for (let i = goal; i >= 0; i = prev[i]!) { cells.push(i); if (i === start) break; }
  cells.reverse();
  const pts = [tp.tee, ...cells.slice(1, -1).map(i => ({ x: Math.floor(i / H) * 16 + 8, y: (i % H) * 16 + 8 })), tp.pin];
  // string pulling: drop points while the straight segment stays on cheap ground
  const cheap = (a: { x: number; y: number }, b: { x: number; y: number }, limit: number) => {
    const steps = Math.ceil(dhypot(b.x - a.x, b.y - a.y) / 8);
    for (let s = 1; s < steps; s++) {
      const t = s / steps, X = cell(a.x + (b.x - a.x) * t, W), Y = cell(a.y + (b.y - a.y) * t, H);
      if (cost(idx(X, Y)) > limit) return false;
    }
    return true;
  };
  const pulled = [pts[0]!];
  let k = 0;
  while (k < pts.length - 1) {
    let far = k + 1;
    const limit = Math.max(1.6, ...pts.slice(k, k + 2).map(p => cost(idx(cell(p.x, W), cell(p.y, H)))));
    for (let m = pts.length - 1; m > k + 1; m--) if (cheap(pts[k]!, pts[m]!, limit)) { far = m; break; }
    pulled.push(pts[far]!); k = far;
  }
  let len = 0;
  for (let i = 1; i < pulled.length; i++) len += dhypot(pulled[i]!.x - pulled[i - 1]!.x, pulled[i]!.y - pulled[i - 1]!.y);
  return { yards: Math.max(straightYards, len / 4), straightYards, path: pulled };
}

/** Default yardage for the hole intro board: the playing-line length, rounded. */
export function fairwayYardage(p1: P1Image, h: Hole): number {
  return Math.round(playingLine(p1, h)?.yards ?? 0);
}
