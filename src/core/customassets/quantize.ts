/**
 * Turn a user picture into hardware-ready indexed art: crop, transparent colour,
 * 15 colours + transparent in RGB555 (median cut), optional ordered or
 * Floyd-Steinberg dithering. Pure TS (browser and Node).
 */
import { createImage, type RgbaImage } from '../gfx/image';
import type { IndexedImage } from '../artgen/indexed';
import type { Rgb5Color } from '../gfx/palette';

export type DitherMode = 'none' | 'ordered' | 'floyd-steinberg';

export interface PrepareOptions {
  crop?: { x: number; y: number; w: number; h: number };
  /** "#rrggbb": pixels of this colour become transparent */
  transparent?: string;
  /** alpha below this is transparent (default 128) */
  alphaCut?: number;
}

/** Crop and apply the transparent colour; returns a new image with alpha 0/255 only. */
export function prepareImage(src: RgbaImage, o: PrepareOptions = {}): RgbaImage {
  const c = o.crop ?? { x: 0, y: 0, w: src.width, h: src.height };
  const x0 = Math.max(0, c.x | 0), y0 = Math.max(0, c.y | 0);
  const w = Math.max(1, Math.min(src.width - x0, c.w | 0)), h = Math.max(1, Math.min(src.height - y0, c.h | 0));
  const out = createImage(w, h);
  let tr = -1, tg = -1, tb = -1;
  if (o.transparent) {
    const m = /^#([0-9a-fA-F]{6})$/.exec(o.transparent);
    if (!m) throw new Error('transparent colour must be #rrggbb');
    const v = parseInt(m[1]!, 16); tr = v >> 16; tg = (v >> 8) & 255; tb = v & 255;
  }
  const cut = o.alphaCut ?? 128;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = ((y0 + y) * src.width + x0 + x) * 4, d = (y * w + x) * 4;
    const r = src.data[s]!, g = src.data[s + 1]!, b = src.data[s + 2]!, a = src.data[s + 3]!;
    const clear = a < cut || (r === tr && g === tg && b === tb);
    out.data[d] = r; out.data[d + 1] = g; out.data[d + 2] = b; out.data[d + 3] = clear ? 0 : 255;
  }
  return out;
}

const to5 = (v: number) => Math.max(0, Math.min(31, Math.round((v * 31) / 255)));
const from5 = (v: number) => Math.round((v * 255) / 31);
export const rgb5ToRgb8 = (c: Rgb5Color): [number, number, number] => [from5(c.r), from5(c.g), from5(c.b)];

/**
 * Median-cut palette of up to 'max' colours (default 15) in RGB555, from opaque pixels.
 * Returns colours sorted by brightness (dark first) for stable output.
 */
export function medianCutPalette(img: RgbaImage, max = 15): Rgb5Color[] {
  const counts = new Map<number, number>();
  for (let i = 0; i < img.width * img.height; i++) {
    const o = i * 4; if (img.data[o + 3]! < 128) continue;
    const k = (to5(img.data[o]!) << 10) | (to5(img.data[o + 1]!) << 5) | to5(img.data[o + 2]!);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  type Box = { cols: [number, number, number, number][] };
  const all: [number, number, number, number][] = [...counts].map(([k, n]) => [(k >> 10) & 31, (k >> 5) & 31, k & 31, n]);
  if (all.length === 0) return [];
  const boxes: Box[] = [{ cols: all }];
  const range = (b: Box, ch: number) => { let lo = 99, hi = -1; for (const c of b.cols) { if (c[ch]! < lo) lo = c[ch]!; if (c[ch]! > hi) hi = c[ch]!; } return hi - lo; };
  while (boxes.length < max) {
    let bi = -1, bw = 0, bch = 0;
    boxes.forEach((b, i) => {
      if (b.cols.length < 2) return;
      const pop = b.cols.reduce((s, c) => s + c[3], 0);
      for (let ch = 0; ch < 3; ch++) { const w = range(b, ch) * Math.sqrt(pop); if (w > bw) { bw = w; bi = i; bch = ch; } }
    });
    if (bi < 0) break;
    const b = boxes[bi]!;
    b.cols.sort((p, q) => p[bch]! - q[bch]!);
    const total = b.cols.reduce((s, c) => s + c[3], 0);
    let acc = 0, cut = 1;
    for (let i = 0; i < b.cols.length - 1; i++) { acc += b.cols[i]![3]; if (acc >= total / 2) { cut = i + 1; break; } cut = i + 1; }
    boxes.splice(bi, 1, { cols: b.cols.slice(0, cut) }, { cols: b.cols.slice(cut) });
  }
  const pal = boxes.map(b => {
    let r = 0, g = 0, bl = 0, n = 0;
    for (const c of b.cols) { r += c[0] * c[3]; g += c[1] * c[3]; bl += c[2] * c[3]; n += c[3]; }
    return { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(bl / n) };
  });
  pal.sort((p, q) => (p.r * 3 + p.g * 6 + p.b) - (q.r * 3 + q.g * 6 + q.b));
  return pal;
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/**
 * Map an image onto a 16-entry palette (entry 0 = transparent, never chosen for opaque pixels).
 * 'pal' holds 8-bit display colours for entries 1..15.
 */
export function quantizeTo(img: RgbaImage, pal: readonly (readonly [number, number, number])[], dither: DitherMode = 'none', strength = 20,
  /** optional colour matcher (e.g. perceptual, colour-map.ts); default weighted RGB */
  nearest?: (r: number, g: number, b: number) => number): IndexedImage {
  const w = img.width, h = img.height;
  const out: IndexedImage = { width: w, height: h, px: new Uint8Array(w * h) };
  const n = Math.min(16, pal.length);
  const near = nearest ?? ((r: number, g: number, b: number) => {
    let best = 1, bd = Infinity;
    for (let i = 1; i < n; i++) { const c = pal[i]!; const dr = r - c[0], dg = g - c[1], db = b - c[2]; const d = 3 * dr * dr + 4 * dg * dg + 2 * db * db; if (d < bd) { bd = d; best = i; } }
    return best;
  });
  const err = dither === 'floyd-steinberg' ? new Float32Array(w * h * 3) : undefined;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, o = i * 4;
    if (img.data[o + 3]! < 128) continue;
    let r = img.data[o]!, g = img.data[o + 1]!, b = img.data[o + 2]!;
    if (dither === 'ordered') { const d = (BAYER4[(y & 3) * 4 + (x & 3)]! / 16 - 0.5) * strength; r += d; g += d; b += d; }
    if (err) { r += err[i * 3]!; g += err[i * 3 + 1]!; b += err[i * 3 + 2]!; }
    const k = near(r, g, b); out.px[i] = k;
    if (err) {
      const c = pal[k]!; const er = r - c[0], eg = g - c[1], eb = b - c[2];
      const push = (xx: number, yy: number, f: number) => {
        if (xx < 0 || xx >= w || yy >= h) return; const j = yy * w + xx;
        if (img.data[j * 4 + 3]! < 128) return;
        err[j * 3] = err[j * 3]! + er * f; err[j * 3 + 1] = err[j * 3 + 1]! + eg * f; err[j * 3 + 2] = err[j * 3 + 2]! + eb * f;
      };
      push(x + 1, y, 7 / 16); push(x - 1, y + 1, 3 / 16); push(x, y + 1, 5 / 16); push(x + 1, y + 1, 1 / 16);
    }
  }
  return out;
}

/** Full pipeline: prepare, build a 15-colour RGB555 palette, quantise. Palette entry 0 is transparent. */
export function toIndexed(src: RgbaImage, o: PrepareOptions & { dither?: DitherMode; colours?: number } = {}): { img: IndexedImage; palette: Rgb5Color[] } {
  const prepared = prepareImage(src, o);
  const cols = medianCutPalette(prepared, Math.min(15, o.colours ?? 15));
  const palette: Rgb5Color[] = [{ r: 0, g: 0, b: 0 }, ...cols];
  while (palette.length < 16) palette.push({ r: 0, g: 0, b: 0 });
  const display = palette.map(rgb5ToRgb8);
  return { img: quantizeTo(prepared, display, o.dither ?? 'none'), palette };
}
