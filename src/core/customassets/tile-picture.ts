/**
 * Any picture whose sides are multiples of 16 -> 16x16 tiles (colour indices 1..15, opaque), each drawn
 * with one of n palettes of 15 colours. Palettes are fitted to groups of tiles by alternating median cut
 * and best-palette assignment. Used for sky bands (4 palettes) and full-screen scene pictures (up to 16).
 */
import { createImage, type RgbaImage } from '../gfx/image';
import type { Rgb5Color } from '../gfx/palette';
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

function histogram(t: RgbaImage): Histogram {
  const n = new Map<number, number>();
  for (let i = 0; i < 1024; i += 4) { const k = (t.data[i]! << 16) | (t.data[i + 1]! << 8) | t.data[i + 2]!; n.set(k, (n.get(k) ?? 0) + 1); }
  const out = new Int32Array(n.size * 4); let o = 0;
  for (const [k, c] of n) { out[o++] = k >> 16; out[o++] = (k >> 8) & 255; out[o++] = k & 255; out[o++] = c; }
  return out;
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
  const n = Math.max(1, Math.min(count, Math.floor(o.palettes)));
  const timgs: RgbaImage[] = [];
  for (let c = 0; c < columns; c++) for (let r = 0; r < rows; r++) timgs.push(tileImage(img, c, r));
  const hists = timgs.map(histogram);
  let assign = o.start === 'rows' ? timgs.map((_, i) => Math.min(n - 1, Math.floor((i % rows) * n / rows))) : colourGroups(hists, n);
  let pals: Rgb5Color[][] = [];
  const iters = o.iterations ?? 5;
  for (let it = 0; it <= iters; it++) {
    pals = [];
    let worst: number[] | undefined, taken = 0;
    for (let p = 0; p < n; p++) {
      let group = timgs.filter((_, i) => assign[i] === p);
      if (!group.length) {
        // empty group: seed it with the worst-served tiles (each further empty group with the next ones)
        const size = Math.max(1, Math.floor(count / (n * 2)));
        worst ??= hists.map((h, i) => ({ i, e: tileError(h, display(pals[assign[i]!] ?? pals[0] ?? fullPalette([]))) })).sort((a, b) => b.e - a.e).map(x => x.i);
        const at = o.start === 'rows' ? 0 : taken % count; taken += size;
        group = worst.slice(at, at + size).map(i => timgs[i]!);
      }
      pals.push(fullPalette(medianCutPalette(concat(group), 15)));
    }
    if (it === iters) break;
    const disp = pals.map(display);
    const next = hists.map(h => { let best = 0, be = Infinity; disp.forEach((d, p) => { const e = tileError(h, d); if (e < be) { be = e; best = p; } }); return best; });
    if (next.every((v, i) => v === assign[i])) { assign = next; break; }
    assign = next;
  }
  const disp = pals.map(display);
  const tiles: Uint8Array[] = [];
  let err = 0;
  const seen = new Set<string>();
  timgs.forEach((t, i) => {
    const q = quantizeTo(t, disp[assign[i]!]!, o.dither ?? 'ordered', 12);
    for (let k = 0; k < 256; k++) if (q.px[k] === 0) q.px[k] = 1;
    tiles.push(q.px);
    seen.add(String.fromCharCode(...q.px));
    err += tileError(hists[i]!, disp[assign[i]!]!);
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
