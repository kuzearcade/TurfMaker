/**
 * Panorama -> hardware band: 192 tiles (16x16, colour indices 1..15), each drawn with one of up
 * to four 16-colour palettes (slots 0x28-0x2B). Palettes are fitted to groups of tiles (sky rows,
 * scenery rows ...) by alternating median cut and best-palette assignment.
 */
import { createImage, type RgbaImage } from '../gfx/image';
import type { Rgb5Color } from '../gfx/palette';
import type { P1Image } from '../rom/p1';
import { medianCutPalette, quantizeTo, rgb5ToRgb8, type DitherMode } from '../customassets/quantize';
import { hardwareColours } from '../customassets/objects';
import { BAND_COLUMNS, BAND_ROWS, BAND_WIDTH, BAND_HEIGHT, BAND_TILES, MAX_THEME_PALETTES } from './model';

export interface PreparedBand {
  /** tile pixels (256 indices 1..15) in the game's map order: index = column * 6 + row */
  tiles: Uint8Array[];
  /** palette (0..n-1) of each tile, same order */
  tilePalette: number[];
  /** n palettes of 16 colours (entry 0 unused: the band is opaque) */
  palettes: Rgb5Color[][];
  /** distinct tiles (what the export stores; identical tiles share one) */
  distinctTiles: number;
  /** mean colour error per pixel (weighted RGB distance, 8-bit units) */
  error: number;
}

const tileIndex = (col: number, row: number) => col * BAND_ROWS + row;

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

function display(pal: Rgb5Color[]): [number, number, number][] {
  return [[0, 0, 0], ...pal.slice(1).map(rgb5ToRgb8)];
}

function tileError(t: RgbaImage, pal: [number, number, number][]): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) {
    const r = t.data[i * 4]!, g = t.data[i * 4 + 1]!, b = t.data[i * 4 + 2]!;
    let bd = Infinity;
    for (let k = 1; k < pal.length; k++) { const c = pal[k]!; const dr = r - c[0], dg = g - c[1], db = b - c[2]; const d = 3 * dr * dr + 4 * dg * dg + 2 * db * db; if (d < bd) bd = d; }
    sum += bd;
  }
  return sum;
}

function fullPalette(cols: Rgb5Color[]): Rgb5Color[] {
  const p: Rgb5Color[] = [{ r: 0, g: 0, b: 0 }, ...cols.slice(0, 15)];
  // pad by repeating the last colour, so every entry is a colour the picture uses
  while (p.length < 16) p.push({ ...(p[p.length - 1] ?? { r: 0, g: 0, b: 0 }) });
  return p;
}

/** Fit palettes and quantise a 512x96 band. */
export function prepareBand(band: RgbaImage, o: { palettes?: number; dither?: DitherMode; iterations?: number } = {}): PreparedBand {
  if (band.width !== BAND_WIDTH || band.height !== BAND_HEIGHT) throw new Error('the band must be ' + BAND_WIDTH + 'x' + BAND_HEIGHT + ' pixels (got ' + band.width + 'x' + band.height + ')');
  const n = Math.max(1, Math.min(MAX_THEME_PALETTES, Math.floor(o.palettes ?? MAX_THEME_PALETTES)));
  const timgs: RgbaImage[] = new Array(BAND_TILES);
  for (let c = 0; c < BAND_COLUMNS; c++) for (let r = 0; r < BAND_ROWS; r++) timgs[tileIndex(c, r)] = tileImage(band, c, r);
  // start: horizontal bands of rows (sky at the top, scenery below)
  let assign = timgs.map((_, i) => Math.min(n - 1, Math.floor((i % BAND_ROWS) * n / BAND_ROWS)));
  let pals: Rgb5Color[][] = [];
  const iters = o.iterations ?? 5;
  for (let it = 0; it <= iters; it++) {
    pals = [];
    for (let p = 0; p < n; p++) {
      let group = timgs.filter((_, i) => assign[i] === p);
      if (!group.length) {
        // empty group: seed it with the worst-served tiles
        const errs = timgs.map((t, i) => ({ i, e: tileError(t, display(pals[assign[i]!] ?? pals[0] ?? fullPalette([]))) })).sort((a, b) => b.e - a.e);
        group = errs.slice(0, Math.max(1, Math.floor(BAND_TILES / (n * 2)))).map(x => timgs[x.i]!);
      }
      pals.push(fullPalette(medianCutPalette(concat(group), 15)));
    }
    if (it === iters) break;
    const disp = pals.map(display);
    const next = timgs.map(t => { let best = 0, be = Infinity; disp.forEach((d, p) => { const e = tileError(t, d); if (e < be) { be = e; best = p; } }); return best; });
    if (next.every((v, i) => v === assign[i])) { assign = next; break; }
    assign = next;
  }
  const disp = pals.map(display);
  const dither = o.dither ?? 'ordered';
  const tiles: Uint8Array[] = [];
  let err = 0;
  const seen = new Set<string>();
  timgs.forEach((t, i) => {
    const q = quantizeTo(t, disp[assign[i]!]!, dither === 'floyd-steinberg' ? 'floyd-steinberg' : dither, 12);
    for (let k = 0; k < 256; k++) if (q.px[k] === 0) q.px[k] = 1;
    tiles.push(q.px);
    seen.add(String.fromCharCode(...q.px));
    err += tileError(t, disp[assign[i]!]!);
  });
  return { tiles, tilePalette: assign, palettes: pals, distinctTiles: seen.size, error: err / (BAND_TILES * 256) };
}

/** Draw a prepared band (colours as the hardware shows them when a program ROM is given). */
export function renderBand(b: PreparedBand, p1?: P1Image): RgbaImage {
  const img = createImage(BAND_WIDTH, BAND_HEIGHT);
  const cols = b.palettes.map(p => hardwareColours(p, p1));
  for (let c = 0; c < BAND_COLUMNS; c++) for (let r = 0; r < BAND_ROWS; r++) {
    const i = tileIndex(c, r), px = b.tiles[i]!, pal = cols[b.tilePalette[i]!]!;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const col = pal[px[y * 16 + x]!]!, o = ((r * 16 + y) * BAND_WIDTH + c * 16 + x) * 4;
      img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
    }
  }
  return img;
}
