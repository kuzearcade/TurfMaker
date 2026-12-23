/**
 * Runtime tile descriptors and learned statistics for auto-tiling.
 *
 * Everything here is computed in memory from the user's ROM (surface masks,
 * tile pixels, the 72 original maps). Nothing learned is ever stored in the repo.
 */
import type { WordGrid } from './grid';

/** What the engine needs to know about terrain words; the ROM adapter (rom.ts) implements it. */
export interface WordInfo {
  /** surface code at sub-position x, y (0..15) */
  surface(word: number, x: number, y: number): number;
  /** 16x16 RGB pixels (768 bytes, row-major) of the word's map art */
  pixels(word: number): Uint8Array;
  /** four slope bytes (quadrants TL, TR, BL, BR), zeros when the word has no slope data */
  slopes(word: number): [number, number, number, number];
}

export interface TrainingMap { course: number; grid: WordGrid }

/** Which words may be chosen automatically. Picture-like art (bridges, cliffs, free-form pages) is stamp-only. */
export function defaultAutoFilter(id: number): boolean {
  // id 0 is the outer border word (placeholder art, never seen by the camera)
  if (id === 0) return false;
  return id < 0xd00 || (id >= 0x12b0 && id < 0x12c0);
}

/** surface samples per cell side; each sample covers BLOCK x BLOCK pixels */
export const SAMPLES = 8;
export const BLOCK = 16 / SAMPLES;
export const NB = SAMPLES * SAMPLES;
export const ID_MASK = 0x1fff;
export const FLAG_MASK = 0xe000;
export const EDGE_TOP = 0, EDGE_BOTTOM = 1, EDGE_LEFT = 2, EDGE_RIGHT = 3;

export class TileSet {
  /** index -> terrain id (13 bits) */
  readonly ids: Uint16Array;
  /** id -> index, -1 if unknown */
  readonly indexOf = new Int32Array(0x2000).fill(-1);
  readonly n: number;
  /** the (up to) two surfaces of each word; a === b for uniform words */
  readonly surfA: Uint8Array;
  readonly surfB: Uint8Array;
  /** per word, per sample block (NB blocks of BLOCK x BLOCK px): number of pixels whose surface is surfA */
  readonly blockA: Uint8Array;
  /** per word, per edge (top, bottom, left, right), 16 surface samples */
  readonly edgeSurf: Uint8Array;
  /** per word, per edge, 16 RGB triples (two pixels deep averaged) */
  readonly edgeRgb: Uint8Array;
  /** four raw slope bytes per word */
  readonly slope: Uint8Array;
  /** use counts: all courses, then per course (4 x n) */
  readonly freq: Float32Array;
  readonly freqCourse: Float32Array;
  /** observed neighbour pairs: key = a * n + b; horizontal (a left of b) and vertical (a above b) */
  readonly adjH = new Map<number, number>();
  readonly adjV = new Map<number, number>();
  /** words allowed for automatic choice */
  readonly auto: Uint8Array;
  /** candidate lists: uniform words per surface, and two-surface words per unordered pair */
  readonly fills = new Map<number, Int32Array>();
  readonly pairs = new Map<number, Int32Array>();
  /** mean colour difference across horizontal / vertical seams seen in the originals (normaliser) */
  meanSeam = 1;
  private standIn = new Map<number, number>();

  /**
   * Index of a map word. Custom texture placeholders (bit 15 set, bit 14 clear; the surface in bits
   * 9-12, see src/core/customassets/terrain.ts) count as the most common uniform fill of their surface,
   * so the solver joins them to their neighbours with the standard edge words.
   */
  index(word: number): number {
    if ((word & 0xc000) !== 0x8000) return this.indexOf[word & ID_MASK]!;
    const s = (word >> 9) & 0xf;
    let i = this.standIn.get(s);
    if (i === undefined) {
      i = -1; let best = -1;
      for (let k = 0; k < this.n; k++) if (this.surfA[k] === s && this.surfB[k] === s && this.auto[k] && this.freq[k]! > best) { best = this.freq[k]!; i = k; }
      this.standIn.set(s, i);
    }
    return i;
  }

  constructor(ids: number[], private info: WordInfo, autoFilter: (id: number) => boolean = defaultAutoFilter) {
    this.ids = Uint16Array.from(ids);
    this.n = ids.length;
    const n = this.n;
    this.surfA = new Uint8Array(n); this.surfB = new Uint8Array(n);
    this.blockA = new Uint8Array(n * NB);
    this.edgeSurf = new Uint8Array(n * 64);
    this.edgeRgb = new Uint8Array(n * 64 * 3);
    this.slope = new Uint8Array(n * 4);
    this.freq = new Float32Array(n);
    this.freqCourse = new Float32Array(4 * n);
    this.auto = new Uint8Array(n);
    const surf = new Uint8Array(256);
    for (let i = 0; i < n; i++) {
      const id = this.ids[i]!;
      this.indexOf[id] = i;
      const counts = new Map<number, number>();
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        const s = info.surface(id, x, y); surf[y * 16 + x] = s; counts.set(s, (counts.get(s) ?? 0) + 1);
      }
      const order = [...counts.entries()].sort((p, q) => q[1] - p[1] || p[0] - q[0]);
      const a = order[0]![0], b = order[1]?.[0] ?? a;
      this.surfA[i] = a; this.surfB[i] = b;
      for (let by = 0; by < SAMPLES; by++) for (let bx = 0; bx < SAMPLES; bx++) {
        let c = 0;
        for (let y = 0; y < BLOCK; y++) for (let x = 0; x < BLOCK; x++) if (surf[(by * BLOCK + y) * 16 + bx * BLOCK + x] === a) c++;
        this.blockA[i * NB + by * SAMPLES + bx] = c;
      }
      const px = info.pixels(id);
      for (let k = 0; k < 16; k++) {
        const e = i * 64;
        this.edgeSurf[e + EDGE_TOP * 16 + k] = surf[k]!;
        this.edgeSurf[e + EDGE_BOTTOM * 16 + k] = surf[240 + k]!;
        this.edgeSurf[e + EDGE_LEFT * 16 + k] = surf[k * 16]!;
        this.edgeSurf[e + EDGE_RIGHT * 16 + k] = surf[k * 16 + 15]!;
        const put = (edge: number, p0: number, p1: number) => {
          const o = (e + edge * 16 + k) * 3;
          for (let c = 0; c < 3; c++) this.edgeRgb[o + c] = (px[p0 * 3 + c]! * 3 + px[p1 * 3 + c]!) >> 2;
        };
        put(EDGE_TOP, k, 16 + k);
        put(EDGE_BOTTOM, 240 + k, 224 + k);
        put(EDGE_LEFT, k * 16, k * 16 + 1);
        put(EDGE_RIGHT, k * 16 + 15, k * 16 + 14);
      }
      const sl = info.slopes(id);
      for (let q = 0; q < 4; q++) this.slope[i * 4 + q] = sl[q]!;
      this.auto[i] = autoFilter(id) ? 1 : 0;
    }
  }

  /** Add statistics from original maps (call once per map). */
  learn(maps: TrainingMap[]): void {
    const n = this.n;
    let seamSum = 0, seamCount = 0;
    for (const { course, grid } of maps) {
      for (let x = 0; x < grid.width; x++) for (let y = 0; y < grid.height; y++) {
        const i = this.indexOf[grid.get(x, y) & ID_MASK]!;
        if (i < 0) continue;
        this.freq[i]! += 1;
        if (course >= 0 && course < 4) this.freqCourse[course * n + i]! += 1;
        if (x + 1 < grid.width) {
          const j = this.indexOf[grid.get(x + 1, y) & ID_MASK]!;
          if (j >= 0) { const k = i * n + j; this.adjH.set(k, (this.adjH.get(k) ?? 0) + 1); seamSum += this.colourSeamSame(i, j, true); seamCount++; }
        }
        if (y + 1 < grid.height) {
          const j = this.indexOf[grid.get(x, y + 1) & ID_MASK]!;
          if (j >= 0) { const k = i * n + j; this.adjV.set(k, (this.adjV.get(k) ?? 0) + 1); seamSum += this.colourSeamSame(i, j, false); seamCount++; }
        }
      }
    }
    this.meanSeam = seamCount ? Math.max(1, seamSum / seamCount) : 1;
    this.buildCandidates();
    this.buildPartners();
  }

  /**
   * For each word and side, the words most often seen on that side in the
   * originals (auto words only): partners[(i * 4 + side)] = indices, most common first.
   * side: 0 = word above i, 1 = below, 2 = left of i, 3 = right of i.
   */
  partners: Int32Array[] = [];
  buildPartners(max = 12): void {
    const n = this.n;
    const lists: [number, number][][] = Array.from({ length: n * 4 }, () => []);
    for (const [k, c] of this.adjH) { const a = Math.floor(k / n), b = k % n; if (this.auto[a]) lists[b * 4 + 2]!.push([a, c]); if (this.auto[b]) lists[a * 4 + 3]!.push([b, c]); }
    for (const [k, c] of this.adjV) { const a = Math.floor(k / n), b = k % n; if (this.auto[a]) lists[b * 4 + 0]!.push([a, c]); if (this.auto[b]) lists[a * 4 + 1]!.push([b, c]); }
    this.partners = lists.map(l => Int32Array.from(l.sort((p, q) => q[1] - p[1]).slice(0, max), e => e[0]));
  }

  /** Words used at least once (or all, before learning) become candidates. */
  buildCandidates(minUses = 1): void {
    const fills = new Map<number, number[]>(), pairs = new Map<number, number[]>();
    const learned = this.freq.some(f => f > 0);
    for (let i = 0; i < this.n; i++) {
      if (!this.auto[i]) continue;
      if (learned && this.freq[i]! < minUses) continue;
      const a = this.surfA[i]!, b = this.surfB[i]!;
      if (a === b) { let l = fills.get(a); if (!l) fills.set(a, l = []); l.push(i); }
      else { const k = pairKey(a, b); let l = pairs.get(k); if (!l) pairs.set(k, l = []); l.push(i); }
    }
    this.fills.clear(); this.pairs.clear();
    for (const [k, l] of fills) this.fills.set(k, Int32Array.from(l));
    for (const [k, l] of pairs) this.pairs.set(k, Int32Array.from(l));
  }

  /** 16-bit mask of edge positions where the surfaces differ across the seam (i left of / above j) */
  seamDiffBits(i: number, j: number, horizontal: boolean): number {
    const ea = i * 64 + (horizontal ? EDGE_RIGHT : EDGE_BOTTOM) * 16;
    const eb = j * 64 + (horizontal ? EDGE_LEFT : EDGE_TOP) * 16;
    let m = 0;
    for (let k = 0; k < 16; k++) if (this.edgeSurf[ea + k] !== this.edgeSurf[eb + k]) m |= 1 << k;
    return m;
  }

  /**
   * Mean absolute RGB difference across the seam, counted only where both sides
   * have the same surface (a colour jump at a surface boundary is natural).
   */
  colourSeamSame(i: number, j: number, horizontal: boolean): number {
    const ea = i * 64 + (horizontal ? EDGE_RIGHT : EDGE_BOTTOM) * 16;
    const eb = j * 64 + (horizontal ? EDGE_LEFT : EDGE_TOP) * 16;
    let s = 0, n = 0;
    for (let k = 0; k < 16; k++) {
      if (this.edgeSurf[ea + k] !== this.edgeSurf[eb + k]) continue;
      const pa = (ea + k) * 3, pb = (eb + k) * 3;
      s += Math.abs(this.edgeRgb[pa]! - this.edgeRgb[pb]!) + Math.abs(this.edgeRgb[pa + 1]! - this.edgeRgb[pb + 1]!) + Math.abs(this.edgeRgb[pa + 2]! - this.edgeRgb[pb + 2]!);
      n++;
    }
    return n ? s / n : 0;
  }

  /** mean absolute RGB difference across the seam (i left of / above j) */
  colourSeam(i: number, j: number, horizontal: boolean): number {
    const ea = (i * 64 + (horizontal ? EDGE_RIGHT : EDGE_BOTTOM) * 16) * 3;
    const eb = (j * 64 + (horizontal ? EDGE_LEFT : EDGE_TOP) * 16) * 3;
    let s = 0;
    for (let k = 0; k < 48; k++) s += Math.abs(this.edgeRgb[ea + k]! - this.edgeRgb[eb + k]!);
    return s / 16;
  }

  /** number of the 16 edge samples whose surfaces differ across the seam */
  surfaceSeam(i: number, j: number, horizontal: boolean): number {
    const ea = i * 64 + (horizontal ? EDGE_RIGHT : EDGE_BOTTOM) * 16;
    const eb = j * 64 + (horizontal ? EDGE_LEFT : EDGE_TOP) * 16;
    let s = 0;
    for (let k = 0; k < 16; k++) if (this.edgeSurf[ea + k] !== this.edgeSurf[eb + k]) s++;
    return s;
  }

  adjacency(i: number, j: number, horizontal: boolean): number {
    return (horizontal ? this.adjH : this.adjV).get(i * this.n + j) ?? 0;
  }

  /** surface class of sample block b (0..NB-1) of word i: majority surface */
  blockClass(i: number, b: number): number {
    return this.blockA[i * NB + b]! * 2 >= BLOCK * BLOCK ? this.surfA[i]! : this.surfB[i]!;
  }
}

export function pairKey(a: number, b: number): number { return a < b ? a * 256 + b : b * 256 + a; }
