/**
 * Panorama import: any picture -> the 512 x 96 band, horizontally seamless (the band wraps once
 * per full turn of the view). Pure TS.
 */
import { createImage, type RgbaImage } from '../gfx/image';
import { BAND_WIDTH, BAND_HEIGHT } from './model';

export type PanoramaFit = 'stretch' | 'crop' | 'repeat';

export interface PanoramaOptions {
  /**
   * stretch: the whole picture becomes one full turn (best for 360-degree panoramas);
   * crop: scale to 96 px high and keep a 512 px wide window (offsetX picks it);
   * repeat: scale to 96 px high and repeat it across the band.
   */
  fit?: PanoramaFit;
  /** crop: window start as a fraction 0..1 of the spare width (default 0.5) */
  offsetX?: number;
  /**
   * pixels at the right edge blended into the mirrored left edge so the wrap has no hard seam; 'auto'
   * (default) blends 16 px only when the picture does not already wrap smoothly; 0 = off
   */
  seam?: number | 'auto';
  /** vertical framing: fraction 0..1 of the spare height when the picture is taller than the band's aspect (stretch only crops nothing) */
  offsetY?: number;
}

/** Area-averaging resample (box filter), good for downscaling photos; bilinear when enlarging. */
export function resample(src: RgbaImage, w: number, h: number, crop = { x: 0, y: 0, w: src.width, h: src.height }): RgbaImage {
  const out = createImage(w, h);
  const sx = crop.w / w, sy = crop.h / h;
  for (let y = 0; y < h; y++) {
    const y0 = crop.y + y * sy, y1 = y0 + sy;
    for (let x = 0; x < w; x++) {
      const x0 = crop.x + x * sx, x1 = x0 + sx;
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      if (sx <= 1 && sy <= 1) {
        // bilinear
        const fx = Math.min(src.width - 1, Math.max(0, x0 + sx / 2 - 0.5)), fy = Math.min(src.height - 1, Math.max(0, y0 + sy / 2 - 0.5));
        const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
        const ix1 = Math.min(src.width - 1, ix + 1), iy1 = Math.min(src.height - 1, iy + 1);
        for (let c = 0; c < 4; c++) {
          const p = (xx: number, yy: number) => src.data[(yy * src.width + xx) * 4 + c]!;
          const v = (p(ix, iy) * (1 - tx) + p(ix1, iy) * tx) * (1 - ty) + (p(ix, iy1) * (1 - tx) + p(ix1, iy1) * tx) * ty;
          out.data[(y * w + x) * 4 + c] = v;
        }
        continue;
      }
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
        if (yy < 0 || yy >= src.height) continue;
        const wy = Math.min(y1, yy + 1) - Math.max(y0, yy);
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
          if (xx < 0 || xx >= src.width) continue;
          const wgt = wy * (Math.min(x1, xx + 1) - Math.max(x0, xx));
          const o = (yy * src.width + xx) * 4;
          r += src.data[o]! * wgt; g += src.data[o + 1]! * wgt; b += src.data[o + 2]! * wgt; a += src.data[o + 3]! * wgt; n += wgt;
        }
      }
      const o = (y * w + x) * 4;
      if (n > 0) { out.data[o] = r / n; out.data[o + 1] = g / n; out.data[o + 2] = b / n; out.data[o + 3] = a / n; }
    }
  }
  return out;
}

/** Blend the last 'seam' columns towards the mirrored first columns, so column 511 meets column 0 smoothly. */
export function blendSeam(img: RgbaImage, seam: number): RgbaImage {
  const w = img.width, s = Math.max(0, Math.min(Math.floor(w / 4), Math.floor(seam)));
  if (!s) return img;
  const out = { width: w, height: img.height, data: new Uint8ClampedArray(img.data) };
  for (let y = 0; y < img.height; y++) for (let k = 0; k < s; k++) {
    const c = w - s + k, t = (k + 1) / s, m = w - 1 - c; // mirror partner on the left edge
    for (let ch = 0; ch < 4; ch++) {
      const a = img.data[(y * w + c) * 4 + ch]!, b = img.data[(y * w + m) * 4 + ch]!;
      out.data[(y * w + c) * 4 + ch] = a * (1 - t) + b * t;
    }
  }
  return out;
}

/** Score of how visible the wrap seam is: mean absolute RGB step between column 511 and column 0. */
export function seamStep(img: RgbaImage): number {
  let sum = 0;
  for (let y = 0; y < img.height; y++) {
    const a = (y * img.width + img.width - 1) * 4, b = y * img.width * 4;
    for (let c = 0; c < 3; c++) sum += Math.abs(img.data[a + c]! - img.data[b + c]!);
  }
  return sum / (img.height * 3);
}

/** Seam blend 'auto' picks: none when the wrap is already smooth (seamStep below 12), else 16 px. */
export function autoSeam(band: RgbaImage): number { return seamStep(band) < 12 ? 0 : 16; }

/** Any picture -> a fully opaque 512 x 96 band. */
export function fitPanorama(src: RgbaImage, o: PanoramaOptions = {}): RgbaImage {
  if (src.width < 1 || src.height < 1) throw new Error('empty picture');
  const fit = o.fit ?? 'stretch';
  let band: RgbaImage;
  if (fit === 'stretch') {
    // keep the full width (one turn); crop the height only when the picture is much taller than wide
    const wantH = src.width * BAND_HEIGHT / BAND_WIDTH;
    const ch = src.height > wantH * 2 ? Math.round(wantH * 2) : src.height;
    const cy = Math.round((src.height - ch) * Math.min(1, Math.max(0, o.offsetY ?? 0.5)));
    band = resample(src, BAND_WIDTH, BAND_HEIGHT, { x: 0, y: cy, w: src.width, h: ch });
  } else {
    const sw = Math.max(1, Math.round(src.width * BAND_HEIGHT / src.height));
    const scaled = resample(src, sw, BAND_HEIGHT);
    band = createImage(BAND_WIDTH, BAND_HEIGHT);
    const off = fit === 'crop' && sw > BAND_WIDTH ? Math.round((sw - BAND_WIDTH) * Math.min(1, Math.max(0, o.offsetX ?? 0.5))) : 0;
    for (let y = 0; y < BAND_HEIGHT; y++) for (let x = 0; x < BAND_WIDTH; x++) {
      const sx = fit === 'repeat' || sw < BAND_WIDTH ? x % sw : x + off;
      band.data.set(scaled.data.subarray((y * sw + sx) * 4, (y * sw + sx) * 4 + 4), (y * BAND_WIDTH + x) * 4);
    }
  }
  band = blendSeam(band, o.seam === undefined || o.seam === 'auto' ? autoSeam(band) : o.seam);
  // the band is opaque: blend transparent pixels over a sky blue
  for (let i = 0; i < BAND_WIDTH * BAND_HEIGHT; i++) {
    const a = band.data[i * 4 + 3]! / 255;
    if (a >= 1) continue;
    const bg = [96, 160, 232];
    for (let c = 0; c < 3; c++) band.data[i * 4 + c] = band.data[i * 4 + c]! * a + bg[c]! * (1 - a);
    band.data[i * 4 + 3] = 255;
  }
  return band;
}
