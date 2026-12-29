/**
 * Any picture whose sides are multiples of 16 -> 16x16 tiles (colour indices 1..15, opaque), each drawn
 * with one of n palettes of 15 colours. Palettes are fitted to groups of tiles by alternating median cut
 * and best-palette assignment. Used for sky bands (4 palettes) and full-screen scene pictures (up to 16).
 */
import { createImage, type RgbaImage } from '../gfx/image';
import type { Rgb5Color } from '../gfx/palette';
import { OUTPUT_LEVELS } from '../gfx/neocolor';
import type { P1Image } from '../rom/p1';
import { medianCutPalette, quantizeTo, rgb5ToRgb8, type DitherMode } from './quantize';
import { hardwareColours } from './objects';

export interface PreparedPicture {
  columns: number;
  rows: number;
  /** tile pixels (256 indices 1..15), column by column: index = column * rows + row */
  tiles: Uint8Array[];
  /** palette (0..n-1) of each tile, same order */
  tilePalette: number[];
  /** n palettes of 16 colours (entry 0 unused: the picture is opaque) */
  palettes: Rgb5Color[][];
  /** distinct tiles (what the export stores; identical tiles share one) */
  distinctTiles: number;
  /** mean colour error per pixel (weighted RGB distance, 8-bit units) */
  error: number;
}

export interface TilePictureOptions {
  palettes: number;
  dither?: DitherMode;
  iterations?: number;
  /** first grouping of the tiles: horizontal rows (skies), or tiles of similar mean colour (default) */
  start?: 'rows' | 'colour';
  /**
   * Fit the palettes more closely: move every colour to the middle of the pixels it serves, and count the pixels
   * of smooth areas more than those of busy detail. Without it a tile where an object stands on plain ground can get a
   * palette with the wrong shade of that ground, which shows as a block around the object. Colours are compared as the
   * console's video output shows them, because two neighbouring shades can look further apart there than their numbers say.
   */
  refine?: boolean;
}

type Colours = [number, number, number][];
/** Distinct colours of a tile: r, g, b, count, ... */
type Histogram = Int32Array;

function tileImage(img: RgbaImage, col: number, row: number): RgbaImage {
  const t = createImage(16, 16);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const s = ((row * 16 + y) * img.width + col * 16 + x) * 4, d = (y * 16 + x) * 4;
    t.data[d] = img.data[s]!; t.data[d + 1] = img.data[s + 1]!; t.data[d + 2] = img.data[s + 2]!; t.data[d + 3] = 255;
  }
  return t;
}

function concat(tiles: RgbaImage[]): RgbaImage {
  const out = createImage(16, 16 * Math.max(1, tiles.length));
  tiles.forEach((t, i) => out.data.set(t.data, i * 1024));
  return out;
}

const display = (pal: Rgb5Color[]): Colours => [[0, 0, 0], ...pal.slice(1).map(rgb5ToRgb8)];
/** The same with the uneven steps of the console's video output (used by refine). */
const displayOutput = (pal: Rgb5Color[]): Colours => [[0, 0, 0], ...pal.slice(1).map((c): [number, number, number] => [OUTPUT_LEVELS[c.r]!, OUTPUT_LEVELS[c.g]!, OUTPUT_LEVELS[c.b]!])];

function histogram(t: RgbaImage): Histogram {
  const n = new Map<number, number>();
  for (let i = 0; i < 1024; i += 4) { const k = (t.data[i]! << 16) | (t.data[i + 1]! << 8) | t.data[i + 2]!; n.set(k, (n.get(k) ?? 0) + 1); }
  const out = new Int32Array(n.size * 4); let o = 0;
  for (const [k, c] of n) { out[o++] = k >> 16; out[o++] = (k >> 8) & 255; out[o++] = k & 255; out[o++] = c; }
  return out;
}

/** How much each pixel counts: 1 in busy detail, up to SMOOTH_WEIGHT where the 5x5 pixels around it look the same. */
const SMOOTH_WEIGHT = 8;
function smoothWeights(img: RgbaImage): Uint8Array {
  const { width: w, height: h, data: d } = img, out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4; let near = 0, n = 0;
    for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u++) {
      const q = (v * w + u) * 4; n++;
      if (Math.abs(d[q]! - d[o]!) + Math.abs(d[q + 1]! - d[o + 1]!) + Math.abs(d[q + 2]! - d[o + 2]!) < 24) near++;
    }
    out[y * w + x] = 1 + Math.round((SMOOTH_WEIGHT - 1) * (near / n) ** 2);
  }
  return out;
}

/** The histogram of a tile with every pixel counted by its weight. */
function weightedHistogram(t: RgbaImage, weights: Uint8Array, width: number, col: number, row: number): Histogram {
  const n = new Map<number, number>();
  for (let i = 0; i < 256; i++) {
    const k = (t.data[i * 4]! << 16) | (t.data[i * 4 + 1]! << 8) | t.data[i * 4 + 2]!;
    n.set(k, (n.get(k) ?? 0) + weights[(row * 16 + (i >> 4)) * width + col * 16 + (i & 15)]!);
  }
  const out = new Int32Array(n.size * 4); let o = 0;
  for (const [k, c] of n) { out[o++] = k >> 16; out[o++] = (k >> 8) & 255; out[o++] = k & 255; out[o++] = c; }
  return out;
}

/** Move the 15 colours of a palette to the weighted middle of the pixels they serve; an unused one goes to the worst-served colour. */
function refinePalette(hists: Histogram[], pal: Rgb5Color[], rounds: number): Rgb5Color[] {
  const c = displayOutput(pal).slice(1);
  for (let round = 0; round < rounds; round++) {
    const sum = c.map(() => [0, 0, 0, 0]); let worst = 0, far: [number, number, number] | undefined;
    for (const h of hists) for (let i = 0; i < h.length; i += 4) {
      const r = h[i]!, g = h[i + 1]!, b = h[i + 2]!, n = h[i + 3]!; let bd = Infinity, bk = 0;
      for (let k = 0; k < c.length; k++) { const p = c[k]!, dr = r - p[0], dg = g - p[1], db = b - p[2], d = 3 * dr * dr + 4 * dg * dg + 2 * db * db; if (d < bd) { bd = d; bk = k; } }
      const s = sum[bk]!; s[0]! += r * n; s[1]! += g * n; s[2]! += b * n; s[3]! += n;
      if (bd * n > worst) { worst = bd * n; far = [r, g, b]; }
    }
    sum.forEach((s, k) => { if (s[3]) c[k] = [s[0]! / s[3]!, s[1]! / s[3]!, s[2]! / s[3]!]; else if (far) { c[k] = far; far = undefined; } });
  }
  const to5 = (v: number) => { let best = 0; OUTPUT_LEVELS.forEach((l, i) => { if (Math.abs(l - v) < Math.abs(OUTPUT_LEVELS[best]! - v)) best = i; }); return best; };
  return fullPalette(c.map(p => ({ r: to5(p[0]), g: to5(p[1]), b: to5(p[2]) })));
}

function tileError(h: Histogram, pal: Colours): number {
  let sum = 0;
  for (let i = 0; i < h.length; i += 4) {
    const r = h[i]!, g = h[i + 1]!, b = h[i + 2]!;
    let bd = Infinity;
    for (let k = 1; k < pal.length; k++) { const c = pal[k]!; const dr = r - c[0], dg = g - c[1], db = b - c[2]; const d = 3 * dr * dr + 4 * dg * dg + 2 * db * db; if (d < bd) bd = d; }
    sum += bd * h[i + 3]!;
  }
  return sum;
}

function fullPalette(cols: Rgb5Color[]): Rgb5Color[] {
  const p: Rgb5Color[] = [{ r: 0, g: 0, b: 0 }, ...cols.slice(0, 15)];
  // pad by repeating the last colour, so every entry is a colour the picture uses
  while (p.length < 16) p.push({ ...(p[p.length - 1] ?? { r: 0, g: 0, b: 0 }) });
  return p;
}

/** Groups of tiles with similar mean colours: farthest-first seeds, each tile to the nearest one. */
function colourGroups(hists: Histogram[], n: number): number[] {
  const mean = hists.map(h => { const m = [0, 0, 0]; for (let i = 0; i < h.length; i += 4) for (let k = 0; k < 3; k++) m[k]! += h[i + k]! * h[i + 3]! / 256; return m; });
  const dist = (a: number[], b: number[]) => 3 * (a[0]! - b[0]!) ** 2 + 4 * (a[1]! - b[1]!) ** 2 + 2 * (a[2]! - b[2]!) ** 2;
  const near = mean.map(m => dist(m, mean[0]!)), group = mean.map(() => 0);
  for (let g = 1; g < n; g++) {
    let far = 0; near.forEach((d, i) => { if (d > near[far]!) far = i; });
    if (!near[far]) break;
    mean.forEach((m, i) => { const d = dist(m, mean[far]!); if (d < near[i]!) { near[i] = d; group[i] = g; } });
  }
  return group;
}

/** Fit palettes and quantise. Deterministic. */
export function prepareTilePicture(img: RgbaImage, o: TilePictureOptions): PreparedPicture {
  const columns = img.width / 16, rows = img.height / 16, count = columns * rows;
  if (!count || !Number.isInteger(columns) || !Number.isInteger(rows)) throw new Error('the picture must be whole 16x16 tiles (got ' + img.width + 'x' + img.height + ')');
  const n = Math.max(1, Math.min(count, Math.floor(o.palettes))), shown = o.refine ? displayOutput : display;
  const timgs: RgbaImage[] = [];
  for (let c = 0; c < columns; c++) for (let r = 0; r < rows; r++) timgs.push(tileImage(img, c, r));
  const plain = timgs.map(histogram), weights = o.refine ? smoothWeights(img) : undefined;
  const hists = weights ? timgs.map((t, i) => weightedHistogram(t, weights, img.width, Math.floor(i / rows), i % rows)) : plain;
  let assign = o.start === 'rows' ? timgs.map((_, i) => Math.min(n - 1, Math.floor((i % rows) * n / rows))) : colourGroups(hists, n);
  let pals: Rgb5Color[][] = [];
  const iters = o.iterations ?? (o.refine ? 16 : 5);
  // refine: the rounds do not improve steadily, so the best one is kept
  let best: { pals: Rgb5Color[][]; assign: number[]; error: number } | undefined;
  for (let it = 0; it <= iters; it++) {
    pals = [];
    let worst: number[] | undefined, taken = 0;
    for (let p = 0; p < n; p++) {
      let group = timgs.filter((_, i) => assign[i] === p);
      if (!group.length) {
        // empty group: seed it with the worst-served tiles (each further empty group with the next ones)
        const size = Math.max(1, Math.floor(count / (n * 2)));
        worst ??= hists.map((h, i) => ({ i, e: tileError(h, shown(pals[assign[i]!] ?? pals[0] ?? fullPalette([]))) })).sort((a, b) => b.e - a.e).map(x => x.i);
        const at = o.start === 'rows' ? 0 : taken % count; taken += size;
        group = worst.slice(at, at + size).map(i => timgs[i]!);
      }
      const cut = fullPalette(medianCutPalette(concat(group), 15));
      pals.push(o.refine ? refinePalette(group.map(t => hists[timgs.indexOf(t)]!), cut, 6) : cut);
    }
    if (it === iters && !o.refine) break;
    const disp = pals.map(shown);
    const next = hists.map(h => { let near = 0, be = Infinity; disp.forEach((d, p) => { const e = tileError(h, d); if (e < be) { be = e; near = p; } }); return near; });
    if (o.refine) {
      const error = hists.reduce((s, h, i) => s + tileError(h, disp[next[i]!]!), 0);
      if (!best || error < best.error) best = { pals, assign: next, error };
    }
    if (next.every((v, i) => v === assign[i])) { assign = next; break; }
    assign = next;
  }
  if (best) ({ pals, assign } = best);
  const disp = pals.map(shown);
  const tiles: Uint8Array[] = [];
  let err = 0;
  const seen = new Set<string>();
  timgs.forEach((t, i) => {
    const q = quantizeTo(t, disp[assign[i]!]!, o.dither ?? 'ordered', 12);
    for (let k = 0; k < 256; k++) if (q.px[k] === 0) q.px[k] = 1;
    tiles.push(q.px);
    seen.add(String.fromCharCode(...q.px));
    err += tileError(plain[i]!, disp[assign[i]!]!);
  });
  return { columns, rows, tiles, tilePalette: assign, palettes: pals, distinctTiles: seen.size, error: err / (count * 256) };
}

/** Draw a prepared picture (colours as the hardware shows them when a program ROM is given). */
export function renderTilePicture(b: PreparedPicture, p1?: P1Image): RgbaImage {
  const img = createImage(b.columns * 16, b.rows * 16);
  const cols = b.palettes.map(p => hardwareColours(p, p1));
  b.tiles.forEach((px, i) => {
    const c = Math.floor(i / b.rows), r = i % b.rows, pal = cols[b.tilePalette[i]!]!;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const col = pal[px[y * 16 + x]!]!, o = ((r * 16 + y) * img.width + c * 16 + x) * 4;
      img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
    }
  });
  return img;
}
