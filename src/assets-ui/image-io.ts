/** Image import/export for the asset UI. Everything is stored as PNG (our own encoder). */
import { decodePng, base64ToBytes } from '../core/artgen/png';
import { encodePng, bytesToBase64 } from '../core/customassets/png-encode';
import { createImage, type RgbaImage } from '../core/gfx/image';

export const MAX_SOURCE_PIXELS = 4096 * 4096;

/** Decode any image the browser understands (PNG decoded by our own decoder, others via createImageBitmap). */
export async function blobToRgba(blob: Blob): Promise<RgbaImage> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    try { return decodePng(bytes); } catch { /* fall back to the browser decoder (e.g. interlaced PNG) */ }
  }
  const bmp = await createImageBitmap(blob);
  if (bmp.width * bmp.height > MAX_SOURCE_PIXELS) throw new Error('Picture is too large (' + bmp.width + 'x' + bmp.height + ').');
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d')!; ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(0, 0, bmp.width, bmp.height);
  return { width: d.width, height: d.height, data: d.data };
}

export function cropRgba(src: RgbaImage, x: number, y: number, w: number, hh: number): RgbaImage {
  const out = createImage(w, hh);
  for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) {
    const sx = x + i, sy = y + j; if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) continue;
    const s = (sy * src.width + sx) * 4, d = (j * w + i) * 4;
    out.data[d] = src.data[s]!; out.data[d + 1] = src.data[s + 1]!; out.data[d + 2] = src.data[s + 2]!; out.data[d + 3] = src.data[s + 3]!;
  }
  return out;
}

export function rgbaToPngBase64(img: RgbaImage): string { return bytesToBase64(encodePng(img)); }
export function pngBase64ToRgba(b64: string): RgbaImage { return decodePng(base64ToBytes(b64)); }

export function rgbaToCanvas(img: RgbaImage, canvas: HTMLCanvasElement = document.createElement('canvas')): HTMLCanvasElement {
  canvas.width = Math.max(1, img.width); canvas.height = Math.max(1, img.height);
  const ctx = canvas.getContext('2d')!;
  const id = ctx.createImageData(canvas.width, canvas.height);
  id.data.set(img.data.subarray(0, id.data.length));
  ctx.putImageData(id, 0, 0);
  return canvas;
}

/** First image in a paste/drop DataTransfer, if any. */
export function imageFromTransfer(dt: DataTransfer | null): File | undefined {
  if (!dt) return undefined;
  for (const it of Array.from(dt.items ?? [])) if (it.kind === 'file' && it.type.startsWith('image/')) { const f = it.getAsFile(); if (f) return f; }
  return Array.from(dt.files ?? []).find(f => f.type.startsWith('image/') || /\.png$/i.test(f.name));
}
