import type { RGB } from './neocolor';

/** Simple RGBA image (same layout as ImageData). */
export interface RgbaImage { width: number; height: number; data: Uint8ClampedArray }

export function createImage(width: number, height: number, fill?: RGB): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  if (fill) for (let i = 0; i < width * height; i++) { data[i * 4] = fill[0]; data[i * 4 + 1] = fill[1]; data[i * 4 + 2] = fill[2]; data[i * 4 + 3] = 255; }
  return { width, height, data };
}

/**
 * Draw a square tile of colour indices (size x size) with a 16-colour palette.
 * Colour 0 is skipped when `transparent0` is set (sprites); fix and opaque
 * draws pass false.
 */
export function blitIndexed(img: RgbaImage, pixels: ArrayLike<number>, size: number, palette: readonly RGB[], dx: number, dy: number,
  opts: { hflip?: boolean; vflip?: boolean; transparent0?: boolean } = {}): void {
  const t0 = opts.transparent0 ?? true;
  for (let y = 0; y < size; y++) {
    const py = dy + y; if (py < 0 || py >= img.height) continue;
    const sy = opts.vflip ? size - 1 - y : y;
    for (let x = 0; x < size; x++) {
      const px = dx + x; if (px < 0 || px >= img.width) continue;
      const sx = opts.hflip ? size - 1 - x : x;
      const v = pixels[sy * size + sx]!;
      if (v === 0 && t0) continue;
      const c = palette[v]!; const o = (py * img.width + px) * 4;
      img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
    }
  }
}
