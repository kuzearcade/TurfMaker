/**
 * Auto-tiling solver: picks terrain words for a region of cells so that their
 * surface masks match a target surface grid (4x4 samples per cell) and their
 * edges join cleanly with the neighbours.
 *
 * Cost of word w at a cell = data (surface pixels that disagree with the target)
 *   + prior (rarely used words cost more; per-course style)
 *   + slope (green slope direction/strength vs target, where a target is set)
 *   + seams with the 4 neighbours (surface edge disagreement, colour jump across
 *     the edge normalised by the originals' typical seam, minus a bonus for
 *     pairs the original courses actually use).
 * Minimised with a few sweeps of iterated conditional modes over a small
 * candidate list per cell, which is fast enough for interactive painting.
 */
import { TileSet, pairKey, FLAG_MASK, SAMPLES, BLOCK, NB } from './tileset';
import type { WordGrid } from './grid';
import { decodeSlope, slopeCost } from './slope';

export { SAMPLES };
export const SLOPE_SAMPLES = 2;    // slope samples per cell side (quadrants)
export const KEEP = 255;           // "no target here, keep what is there"

export type Style = number | 'mix'; // course index 0..3 to prefer that course's words, or 'mix'

export interface SolveWeights { prior: number; surfaceSeam: number; colourSeam: number; adjacency: number; slope: number; keep: number; partners: number; partnerSlack: number }
export const DEFAULT_WEIGHTS: SolveWeights = { prior: 6, surfaceSeam: 6, colourSeam: 10, adjacency: 4, slope: 24, keep: 1, partners: 8, partnerSlack: 12 };

export interface SolveOptions { style?: Style; weights?: Partial<SolveWeights>; candidates?: number; sweeps?: number; preserveFlags?: boolean }

export interface Targets {
  /** (width*SAMPLES) x (height*SAMPLES) surface codes, KEEP = no target */
  surface: Uint8Array;
  /** (width*2) x (height*2) raw slope bytes, KEEP = no target */
  slope: Uint8Array;
}

export interface CellChange { x: number; y: number; word: number; old: number }

export function emptyTargets(width: number, height: number): Targets {
  return { surface: new Uint8Array(width * height * NB).fill(KEEP), slope: new Uint8Array(width * height * 4).fill(KEEP) };
}

export class Solver {
  private priorCache = new Map<string, Float32Array>();
  private seamCaches = new Map<string, Map<number, number>>();
  private bitsCache = new Map<number, number>();
  private seamCache(W: SolveWeights): Map<number, number> {
    const k = W.surfaceSeam + '/' + W.colourSeam + '/' + W.adjacency;
    let c = this.seamCaches.get(k);
    if (!c || c.size > 4_000_000) { c = new Map(); this.seamCaches.set(k, c); }
    if (this.bitsCache.size > 4_000_000) this.bitsCache = new Map();
    return c;
  }
  constructor(readonly ts: TileSet) {}

  prior(style: Style): Float32Array {
    const key = String(style);
    let p = this.priorCache.get(key);
    if (p) return p;
    const ts = this.ts, n = ts.n;
    p = new Float32Array(n);
    const src = style === 'mix' ? ts.freq : ts.freqCourse.subarray(style * n, style * n + n);
    let total = 0; for (let i = 0; i < n; i++) total += src[i]!;
    let totalAll = 0; for (let i = 0; i < n; i++) totalAll += ts.freq[i]!;
    for (let i = 0; i < n; i++) {
      // blend with the all-course frequency so words new to the style are possible but discouraged
      const f = (src[i]! + 0.02 * ts.freq[i]! * (total / Math.max(1, totalAll)) + 0.01) / (total + 1);
      p[i] = -Math.log(f);
    }
    // normalise: best word costs 0
    let min = Infinity; for (let i = 0; i < n; i++) if (p[i]! < min) min = p[i]!;
    for (let i = 0; i < n; i++) p[i] = (p[i]! - min) / 4;
    this.priorCache.set(key, p);
    return p;
  }

  /**
   * Solve cells in [x0,x1) x [y0,y1) of the grid against targets. Cells outside
   * the region are fixed neighbours. Writes the grid and returns the changes.
   */
  solve(grid: WordGrid, targets: Targets, x0: number, y0: number, x1: number, y1: number, opts: SolveOptions = {}): CellChange[] {
    const ts = this.ts;
    const W: SolveWeights = { ...DEFAULT_WEIGHTS, ...opts.weights };
    const K = opts.candidates ?? 16;
    const sweeps = opts.sweeps ?? 3;
    const prior = this.prior(opts.style ?? 'mix');
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(grid.width, x1); y1 = Math.min(grid.height, y1);
    const rw = x1 - x0, rh = y1 - y0;
    if (rw <= 0 || rh <= 0) return [];
    const cand: Int32Array[] = new Array(rw * rh);
    const unary: Float32Array[] = new Array(rw * rh);
    const cellInfo: ({ tb: Uint8Array; counts: Map<number, number>; nonKeep: number; slopeT: number[]; anySlope: boolean; cur: number; best: number; extra: Map<number, number> } | null)[] = new Array(rw * rh).fill(null);
    const fullPx = BLOCK * BLOCK;
    const unaryOf = (ci: NonNullable<(typeof cellInfo)[number]>, i: number): number => {
      let d = 0;
      const a = ts.surfA[i]!, b = ts.surfB[i]!;
      if (a === b) d = fullPx * (ci.nonKeep - (ci.counts.get(a) ?? 0));
      else for (let k = 0; k < NB; k++) {
        const t = ci.tb[k]!;
        if (t === KEEP) continue;
        const ca = ts.blockA[i * NB + k]!;
        d += t === a ? fullPx - ca : t === b ? ca : fullPx;
      }
      if (ci.anySlope) for (let q = 0; q < 4; q++) {
        const t = ci.slopeT[q]!;
        if (t === KEEP) continue;
        d += W.slope * slopeCost(decodeSlope(ts.slope[i * 4 + q]!), decodeSlope(t));
      }
      let u = d + W.prior * prior[i]!;
      if (i === ci.cur) u -= W.keep;
      return u;
    };
    const assign = new Int32Array(rw * rh).fill(-1);
    const oldWords = new Uint16Array(rw * rh);
    const sw = grid.width * SAMPLES;
    for (let cy = 0; cy < rh; cy++) for (let cx = 0; cx < rw; cx++) {
      const x = x0 + cx, y = y0 + cy, r = cy * rw + cx;
      const old = grid.get(x, y); oldWords[r] = old;
      const cur = ts.index(old);
      const counts = new Map<number, number>();
      const tb = new Uint8Array(NB);
      let any = false;
      for (let by = 0; by < SAMPLES; by++) for (let bx = 0; bx < SAMPLES; bx++) {
        const t = targets.surface[(y * SAMPLES + by) * sw + x * SAMPLES + bx]!;
        tb[by * SAMPLES + bx] = t;
        if (t !== KEEP) { any = true; counts.set(t, (counts.get(t) ?? 0) + 1); }
      }
      const slopeT: number[] = [];
      for (let q = 0; q < 4; q++) slopeT.push(targets.slope[(y * SLOPE_SAMPLES + (q >> 1)) * grid.width * SLOPE_SAMPLES + x * SLOPE_SAMPLES + (q & 1)]!);
      const anySlope = slopeT.some(v => v !== KEEP);
      if (!any && !anySlope) { cand[r] = cur >= 0 ? Int32Array.of(cur) : new Int32Array(0); unary[r] = new Float32Array(cand[r]!.length); assign[r] = cur; continue; }
      const order = [...counts.entries()].sort((p, q) => q[1] - p[1] || p[0] - q[0]).map(e => e[0]);
      const pool = new Set<number>();
      if (cur >= 0 && ts.auto[cur]) pool.add(cur);
      const t1 = order[0], t2 = order[1];
      const addList = (l: Int32Array | undefined) => { if (l) for (const i of l) pool.add(i); };
      if (t1 !== undefined) {
        addList(ts.fills.get(t1));
        if (t2 !== undefined) { addList(ts.pairs.get(pairKey(t1, t2))); addList(ts.fills.get(t2)); }
        if (order.length > 2) addList(ts.pairs.get(pairKey(t1, order[2]!)));
        if (!ts.fills.get(t1)) for (const [k, l] of ts.pairs) if ((k >> 8) === t1 || (k & 255) === t1) addList(l);
      } else if (cur < 0) {
        // slope-only target on an unknown word: nothing to choose from
      }
      // top-K selection by unary cost (insertion into a small sorted array)
      const topI = new Int32Array(K), topU = new Float32Array(K).fill(Infinity);
      let nTop = 0;
      let nonKeep = 0; for (const c of counts.values()) nonKeep += c;
      const ci = { tb, counts, nonKeep, slopeT, anySlope, cur, best: 0, extra: new Map<number, number>() };
      cellInfo[r] = ci;
      for (const i of pool) {
        const u = unaryOf(ci, i);
        if (nTop < K || u < topU[nTop - 1]!) {
          let p = nTop < K ? nTop++ : K - 1;
          while (p > 0 && topU[p - 1]! > u) { topU[p] = topU[p - 1]!; topI[p] = topI[p - 1]!; p--; }
          topU[p] = u; topI[p] = i;
        }
      }
      cand[r] = topI.slice(0, nTop);
      unary[r] = topU.slice(0, nTop);
      ci.best = nTop ? topU[0]! : 0;
      assign[r] = nTop ? topI[0]! : cur;
    }
    const cache = this.seamCache(W);
    const bitsCache = this.bitsCache;
    const n = ts.n;
    // where the targets themselves change surface across a cell edge, a surface seam is expected, not an error
    const expected = (x: number, y: number, horizontal: boolean): number => {
      let m = 0;
      for (let k = 0; k < 16; k++) {
        const s = (k / BLOCK) | 0;
        let a: number, b: number;
        if (horizontal) { a = targets.surface[(y * SAMPLES + s) * sw + x * SAMPLES + SAMPLES - 1]!; b = targets.surface[(y * SAMPLES + s) * sw + (x + 1) * SAMPLES]!; }
        else { a = targets.surface[(y * SAMPLES + SAMPLES - 1) * sw + x * SAMPLES + s]!; b = targets.surface[((y + 1) * SAMPLES) * sw + x * SAMPLES + s]!; }
        if (a !== b && a !== KEEP && b !== KEEP) m |= 1 << k;
      }
      return m;
    };
    const popcount = (v: number) => { v -= (v >> 1) & 0x5555; v = (v & 0x3333) + ((v >> 2) & 0x3333); v = (v + (v >> 4)) & 0x0f0f; return (v + (v >> 8)) & 0x1f; };
    /** seam cost between i (left/above) and j (right/below); exp = expected-difference mask */
    const pair = (i: number, j: number, horizontal: boolean, exp: number): number => {
      if (i < 0 || j < 0) return 0;
      const key = (i * n + j) * 2 + (horizontal ? 1 : 0);
      let v = cache.get(key), bits = bitsCache.get(key);
      if (v === undefined || bits === undefined) {
        const adj = ts.adjacency(i, j, horizontal);
        v = W.colourSeam * ts.colourSeamSame(i, j, horizontal) / ts.meanSeam - W.adjacency * Math.log1p(adj);
        bits = ts.seamDiffBits(i, j, horizontal);
        cache.set(key, v); bitsCache.set(key, bits);
      }
      return v + W.surfaceSeam * (popcount(bits & ~exp) + 0.5 * popcount(~bits & exp & 0xffff));
    };
    const expH = new Int32Array(rw * rh), expHL = new Int32Array(rw * rh), expV = new Int32Array(rw * rh), expVT = new Int32Array(rw * rh);
    for (let cy = 0; cy < rh; cy++) for (let cx = 0; cx < rw; cx++) {
      const x = x0 + cx, y = y0 + cy, r = cy * rw + cx;
      expH[r] = x + 1 < grid.width ? expected(x, y, true) : 0;
      expHL[r] = x > 0 ? expected(x - 1, y, true) : 0;
      expV[r] = y + 1 < grid.height ? expected(x, y, false) : 0;
      expVT[r] = y > 0 ? expected(x, y - 1, false) : 0;
    }
    const nb = (x: number, y: number): number => {
      if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) return -1;
      if (x >= x0 && x < x1 && y >= y0 && y < y1) return assign[(y - y0) * rw + (x - x0)]!;
      return ts.index(grid.get(x, y));
    };
    for (let s = 0; s < sweeps; s++) {
      let changed = false;
      const rev = s & 1;
      for (let k = 0; k < rw * rh; k++) {
        const r = rev ? rw * rh - 1 - k : k;
        const c = cand[r]!;
        if (c.length <= 1) continue;
        const cx = r % rw, cy = (r / rw) | 0, x = x0 + cx, y = y0 + cy;
        const L = nb(x - 1, y), Rr = nb(x + 1, y), T = nb(x, y - 1), B = nb(x, y + 1);
        let best = assign[r]!, bestCost = Infinity;
        const u = unary[r]!;
        const eH = expH[r]!, eHL = expHL[r]!, eV = expV[r]!, eVT = expVT[r]!;
        const evalCost = (i: number, ui: number) => {
          const cost = ui + pair(L, i, true, eHL) + pair(i, Rr, true, eH) + pair(T, i, false, eVT) + pair(i, B, false, eV);
          if (cost < bestCost) { bestCost = cost; best = i; }
        };
        for (let m = 0; m < c.length; m++) evalCost(c[m]!, u[m]!);
        // words the originals put next to the current neighbours (keeps fringes, palettes and patterns coherent)
        const ci = cellInfo[r];
        if (ci && W.partners > 0) {
          const tol = ci.best + W.partnerSlack;
          const sides: [number, number][] = [[L, 3], [Rr, 2], [T, 1], [B, 0]];
          for (const [nbw, side] of sides) {
            if (nbw < 0) continue;
            const pl = ts.partners[nbw * 4 + side];
            if (!pl) continue;
            for (let m = 0; m < Math.min(pl.length, W.partners); m++) {
              const i = pl[m]!;
              let ui = ci.extra.get(i);
              if (ui === undefined) { ui = unaryOf(ci, i); ci.extra.set(i, ui); }
              if (ui <= tol) evalCost(i, ui);
            }
          }
        }
        if (best !== assign[r]) { assign[r] = best; changed = true; }
      }
      if (!changed) break;
    }
    const out: CellChange[] = [];
    const keepFlags = opts.preserveFlags ?? true;
    for (let r = 0; r < rw * rh; r++) {
      const i = assign[r]!;
      if (i < 0) continue;
      const old = oldWords[r]!;
      const placeholder = (old & 0xc000) === 0x8000;
      if (placeholder && ts.index(old) === i) continue; // custom texture cell stays
      const word = ts.ids[i]! | (keepFlags ? old & (placeholder ? 0x2000 : FLAG_MASK) : 0);
      if (word === old) continue;
      const x = x0 + (r % rw), y = y0 + ((r / rw) | 0);
      grid.set(x, y, word);
      out.push({ x, y, word, old });
    }
    return out;
  }
}
