/**
 * Indexed images (one 16-colour palette, index 0 = transparent) and quantisation of
 * RGBA pictures onto a fixed palette. Used for every generated identity picture.
 */
import type { RGB } from '../gfx/neocolor';
import type { RgbaImage } from '../gfx/image';
import { createImage } from '../gfx/image';
import type { P1Image } from '../rom/p1';
import { bankPaletteRgb, PALETTE_BANK_COUNT } from '../gfx/palette';

export interface IndexedImage { width: number; height: number; px: Uint8Array }

export function createIndexed(width: number, height: number): IndexedImage {
  return { width, height, px: new Uint8Array(width * height) };
}

export function cloneIndexed(img: IndexedImage): IndexedImage {
  return { width: img.width, height: img.height, px: img.px.slice() };
}

export type Dither = 'none' | 'ordered';

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function dist2(r: number, g: number, b: number, c: RGB): number {
  // weighted RGB distance (rough perceptual weighting)
  const dr = r - c[0], dg = g - c[1], db = b - c[2];
  return 3 * dr * dr + 4 * dg * dg + 2 * db * db;
}

/** Nearest palette entry among indices 1..15. */
export function nearestIndex(r: number, g: number, b: number, pal: readonly RGB[]): number {
  let best = 1, bd = Infinity;
  for (let i = 1; i < 16 && i < pal.length; i++) {
    const d = dist2(r, g, b, pal[i]!);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/**
 * Quantise an RGBA image onto a palette. Pixels with alpha < 128 become 0 (transparent).
 * Ordered dithering adds a small Bayer offset before the nearest-colour search.
 */
export function quantize(img: RgbaImage, pal: readonly RGB[], dither: Dither = 'none', strength = 24): IndexedImage {
  const out = createIndexed(img.width, img.height);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const o = (y * img.width + x) * 4;
      if (img.data[o + 3]! < 128) continue;
      let r = img.data[o]!, g = img.data[o + 1]!, b = img.data[o + 2]!;
      if (dither === 'ordered') {
        const d = (BAYER4[(y & 3) * 4 + (x & 3)]! / 16 - 0.5) * strength;
        r += d; g += d; b += d;
      }
      out.px[y * img.width + x] = nearestIndex(r, g, b, pal);
    }
  }
  return out;
}

/** Mean squared error of quantising img onto pal (sampled every 'step' pixels). */
export function paletteError(img: RgbaImage, pal: readonly RGB[], step = 1): number {
  let sum = 0, n = 0;
  for (let i = 0; i < img.width * img.height; i += step) {
    const o = i * 4;
    if (img.data[o + 3]! < 128) continue;
    const r = img.data[o]!, g = img.data[o + 1]!, b = img.data[o + 2]!;
    let bd = Infinity;
    for (let k = 1; k < 16; k++) { const d = dist2(r, g, b, pal[k]!); if (d < bd) bd = d; }
    sum += bd; n++;
  }
  return n ? sum / n : 0;
}

/**
 * Pick the bank palette that represents img best. Used for pictures whose palette id comes
 * from a per-course table, so no palette has to be written: any of the 767 bank palettes can be used.
 */
export function bestBankPalette(p1: P1Image, img: RgbaImage, candidates?: readonly number[]): { index: number; error: number } {
  const list = candidates ?? Array.from({ length: PALETTE_BANK_COUNT }, (_, i) => i);
  const step = Math.max(1, Math.floor((img.width * img.height) / 4000));
  let best = list[0] ?? 0, be = Infinity;
  for (const i of list) {
    const pal = bankPaletteRgb(p1, i);
    // skip palettes with too few distinct colours (gradients for text etc.)
    const e = paletteError(img, pal, step);
    if (e < be) { be = e; best = i; }
  }
  return { index: best, error: be };
}

/** Indexed -> RGBA preview (transparent pixels get the given background or alpha 0). */
export function indexedToRgba(img: IndexedImage, pal: readonly RGB[], bg?: RGB): RgbaImage {
  const out = createImage(img.width, img.height, bg);
  for (let i = 0; i < img.px.length; i++) {
    const v = img.px[i]!;
    if (!v) continue;
    const c = pal[v]!; const o = i * 4;
    out.data[o] = c[0]; out.data[o + 1] = c[1]; out.data[o + 2] = c[2]; out.data[o + 3] = 255;
  }
  return out;
}

/** Copy src into dst at (dx, dy); transparent source pixels are skipped. */
export function blitIndexedImage(dst: IndexedImage, src: IndexedImage, dx: number, dy: number): void {
  for (let y = 0; y < src.height; y++) {
    const ty = dy + y; if (ty < 0 || ty >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const tx = dx + x; if (tx < 0 || tx >= dst.width) continue;
      const v = src.px[y * src.width + x]!;
      if (v) dst.px[ty * dst.width + tx] = v;
    }
  }
}

export function fillIndexedRect(img: IndexedImage, x: number, y: number, w: number, h: number, v: number): void {
  for (let yy = Math.max(0, y); yy < Math.min(img.height, y + h); yy++)
    for (let xx = Math.max(0, x); xx < Math.min(img.width, x + w); xx++) img.px[yy * img.width + xx] = v;
}
