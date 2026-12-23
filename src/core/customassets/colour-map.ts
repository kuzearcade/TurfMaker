/**
 * Map a user picture onto a FIXED 15-colour game palette while keeping colours that are distinct
 * in the picture distinct on screen. Plain nearest-colour mapping can send two different
 * source colours (e.g. two greens of a mowing pattern) to the same palette entry; here source
 * colours are first reduced (median cut), then assigned greedily, most frequent first, to the
 * nearest palette entry not used yet when that is not much worse than the nearest one. Distances
 * are perceptual (CIE L*a*b* delta E), so a light green goes to a green, not to an orange that
 * happens to be close in weighted RGB.
 * Pure TS, no game data.
 */
import type { RgbaImage } from '../gfx/image';
import { medianCutPalette, rgb5ToRgb8 } from './quantize';

export type Rgb8 = readonly [number, number, number];

export type Lab = readonly [number, number, number];
const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const fLab = (t: number) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
/** sRGB (8-bit) -> CIE L*a*b* (D65) */
export function rgbToLab(c: Rgb8): Lab {
  const r = lin(c[0]), g = lin(c[1]), b = lin(c[2]);
  const x = fLab((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = fLab(0.2126 * r + 0.7152 * g + 0.0722 * b), z = fLab((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
/** perceptual squared distance (CIE76 delta E squared) */
export function colourDist2(a: Rgb8, b: Rgb8): number { return labDist2(rgbToLab(a), rgbToLab(b)); }
export function labDist2(a: Lab, b: Lab): number { const dl = a[0] - b[0], da = a[1] - b[1], db = a[2] - b[2]; return dl * dl + da * da + db * db; }
const ldist = (a: Lab, b: Lab) => Math.sqrt(labDist2(a, b));

/** two colours closer than this (delta E) count as "the same" for merge reporting */
export const DISTINCT_THRESHOLD = 10;
/** two game colours closer than this (delta E) are hard to tell apart on screen */
export const SAME_ON_SCREEN = 5;
/** smallest share of the picture a colour needs to count for merge reporting (small details count) */
export const MIN_SHARE = 0.01;

/** merged-colour count: significant source colours (clusters) that end up looking the same on screen */
function mergeStats(src: readonly Lab[], counts: readonly number[], shown: (k: number) => Lab | undefined, opaque: number, minShare: number): { merged: number; sourceColours: number } {
  const minCount = Math.max(3, Math.floor(opaque * minShare));
  const sig = src.map((_, k) => k).filter(k => counts[k]! >= minCount).sort((a, b) => counts[b]! - counts[a]!);
  const clusters: number[] = [];
  for (const k of sig) if (clusters.every(r => ldist(src[r]!, src[k]!) > DISTINCT_THRESHOLD)) clusters.push(k);
  // clusters whose on-screen colours are indistinguishable from an earlier cluster's
  const seen: Lab[] = [];
  let merged = 0;
  for (const k of clusters) {
    const s = shown(k); if (!s) continue;
    if (seen.some(t => ldist(t, s) < SAME_ON_SCREEN)) merged++; else seen.push(s);
  }
  return { merged, sourceColours: clusters.length };
}

/** index (1..n-1) of the perceptually nearest palette entry */
export function nearestLab(c: Lab, pal: readonly Lab[]): number {
  let best = 1, bd = Infinity;
  for (let i = 1; i < pal.length; i++) { const d = labDist2(c, pal[i]!); if (d < bd) { bd = d; best = i; } }
  return best;
}
/** perceptual nearest-entry matcher for quantizeTo (memoised per 5-bit colour) */
export function labMatcher(pal: readonly Rgb8[]): (r: number, g: number, b: number) => number {
  const pl = pal.map(rgbToLab); const memo = new Map<number, number>();
  return (r, g, b) => {
    const q = (v: number) => Math.max(0, Math.min(31, Math.round(v / 8.226)));
    const key = (q(r) << 10) | (q(g) << 5) | q(b);
    let i = memo.get(key);
    if (i === undefined) { i = nearestLab(rgbToLab([Math.max(0, Math.min(255, r)), Math.max(0, Math.min(255, g)), Math.max(0, Math.min(255, b))]), pl); memo.set(key, i); }
    return i;
  };
}
/** mean squared delta E of an indexed result against the picture (opaque pixels) */
export function meanLabError(img: RgbaImage, px: Uint8Array, pal: readonly Rgb8[]): number {
  const pl = pal.map(rgbToLab); const memo = new Map<number, Lab>();
  let e = 0, n = 0;
  for (let i = 0; i < img.width * img.height; i++) {
    const o = i * 4; if (img.data[o + 3]! < 128) continue;
    const key = (img.data[o]! << 16) | (img.data[o + 1]! << 8) | img.data[o + 2]!;
    let l = memo.get(key); if (!l) { l = rgbToLab([img.data[o]!, img.data[o + 1]!, img.data[o + 2]!]); memo.set(key, l); }
    e += labDist2(l, pl[px[i]!] ?? pl[1]!); n++;
  }
  return n ? e / n : 0;
}

export interface DistinctMapResult {
  /** palette index (1..15) per pixel, 0 for transparent pixels */
  px: Uint8Array;
  /** mean weighted squared error over opaque pixels */
  error: number;
  /** visually distinct, non-trivial source colours that ended up on a shared palette entry */
  merged: number;
  /** distinct source colours considered */
  sourceColours: number;
}

/**
 * pal: display colours, index 0 = transparent (ignored), 1..15 usable.
 * slack: how much worse (multiplier, plus constant) an unused entry may be than the nearest.
 */
export function mapDistinct(img: RgbaImage, pal: readonly Rgb8[], o: { slack?: number; slackAdd?: number; minShare?: number } = {}): DistinctMapResult {
  const n = img.width * img.height;
  const src = (medianCutPalette(img, 15).map(rgb5ToRgb8) as Rgb8[]).map(rgbToLab);
  const palL = pal.map(rgbToLab);
  const px = new Uint8Array(n);
  if (!src.length) return { px, error: 0, merged: 0, sourceColours: 0 };
  // source index per pixel and counts
  const sIdx = new Int16Array(n).fill(-1);
  const counts = new Array<number>(src.length).fill(0);
  let opaque = 0;
  const cache = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const o4 = i * 4; if (img.data[o4 + 3]! < 128) continue;
    const key = (img.data[o4]! << 16) | (img.data[o4 + 1]! << 8) | img.data[o4 + 2]!;
    let best = cache.get(key);
    if (best === undefined) {
      const c = rgbToLab([img.data[o4]!, img.data[o4 + 1]!, img.data[o4 + 2]!]); let bd = Infinity; best = 0;
      for (let k = 0; k < src.length; k++) { const d = labDist2(c, src[k]!); if (d < bd) { bd = d; best = k; } }
      cache.set(key, best);
    }
    sIdx[i] = best; counts[best]!++; opaque++;
  }
  const entries: number[] = [];
  for (let e = 1; e < Math.min(16, pal.length); e++) entries.push(e);
  const slack = o.slack ?? 1.6, slackAdd = o.slackAdd ?? 6;
  const order = src.map((_, k) => k).filter(k => counts[k]! > 0).sort((a, b) => counts[b]! - counts[a]!);
  const used = new Set<number>();
  const map = new Array<number>(src.length).fill(1);
  // an unused entry only helps when it also looks different from the entries already in use
  const looksNew = (e: number) => { for (const u of used) if (ldist(palL[e]!, palL[u]!) < SAME_ON_SCREEN) return false; return true; };
  for (const k of order) {
    let nearE = entries[0]!, nearD = Infinity, freeE = -1, freeD = Infinity;
    for (const e of entries) {
      const d = ldist(src[k]!, palL[e]!);
      if (d < nearD) { nearD = d; nearE = e; }
      if (!used.has(e) && d < freeD && looksNew(e)) { freeD = d; freeE = e; }
    }
    const pick = freeE >= 0 && freeD <= nearD * slack + slackAdd ? freeE : nearE;
    map[k] = pick; used.add(pick);
  }
  for (let i = 0; i < n; i++) { const s = sIdx[i]!; if (s >= 0) px[i] = map[s]!; }
  const err = meanLabError(img, px, pal);
  const ms = mergeStats(src, counts, k => palL[map[k]!], opaque, o.minShare ?? MIN_SHARE);
  return { px, error: err, merged: ms.merged, sourceColours: ms.sourceColours };
}

/** merged-colour count for an already indexed result (used for dithered output) */
export function countMerged(img: RgbaImage, px: Uint8Array, pal: readonly Rgb8[], minShare = MIN_SHARE): { merged: number; sourceColours: number } {
  const src = (medianCutPalette(img, 15).map(rgb5ToRgb8) as Rgb8[]).map(rgbToLab);
  if (!src.length) return { merged: 0, sourceColours: 0 };
  const n = img.width * img.height;
  const counts = new Array<number>(src.length).fill(0);
  const entryVotes = src.map(() => new Map<number, number>());
  let opaque = 0;
  for (let i = 0; i < n; i++) {
    const o4 = i * 4; if (img.data[o4 + 3]! < 128) continue;
    const c = rgbToLab([img.data[o4]!, img.data[o4 + 1]!, img.data[o4 + 2]!]);
    let best = 0, bd = Infinity;
    for (let k = 0; k < src.length; k++) { const d = labDist2(c, src[k]!); if (d < bd) { bd = d; best = k; } }
    counts[best]!++; opaque++;
    const v = entryVotes[best]!; v.set(px[i]!, (v.get(px[i]!) ?? 0) + 1);
  }
  const top = (k: number) => [...entryVotes[k]!].sort((a, b) => b[1] - a[1])[0]?.[0];
  const palL = pal.map(rgbToLab);
  return mergeStats(src, counts, k => { const e = top(k); return e === undefined ? undefined : palL[e]; }, opaque, minShare);
}
