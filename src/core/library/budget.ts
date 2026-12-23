/**
 * Space estimate for a custom object: overhead-frame tiles plus the 3D tee-view ladder tiles
 * (the export stores one scaled frame per distinct scale step; see docs/format/custom-assets.md).
 * Uses the user's P1 for the exact ladder when available.
 */
import type { UserAsset } from '../model/asset';
import type { P1Image } from '../rom/p1';
import type { IndexedImage } from '../artgen/indexed';
import { prepareObject, teeViewLadder, overheadTop, teeViewScales, scaleIndexed, TYPE_DROP, type PreparedObject } from '../customassets/objects';

export function countTiles(img: IndexedImage, padTop = 0): number {
  const h = img.height + padTop;
  let n = 0;
  for (let ty = 0; ty < h; ty += 16) for (let tx = 0; tx < img.width; tx += 16) {
    let used = false;
    for (let y = ty; y < ty + 16 && !used; y++) {
      const sy = y - padTop; if (sy < 0 || sy >= img.height) continue;
      for (let x = tx; x < tx + 16 && x < img.width; x++) if (img.px[sy * img.width + x]) { used = true; break; }
    }
    if (used) n++;
  }
  return n;
}

/** Opaque colours actually used (index 0 is transparent). */
export function usedColours(img: IndexedImage): number {
  const seen = new Set<number>(); for (const v of img.px) if (v) seen.add(v); return seen.size;
}

export interface ObjectBudget {
  overheadTiles: number;
  /** undefined when no ROM is loaded (the ladder comes from the ROM) */
  teeViewTiles?: number;
  teeViewScales?: number[];
  totalTiles: number;
  /** approximate P1 bytes: frames + ladder + palette */
  p1Bytes: number;
  width: number;
  height: number;
  colours: number;
}

export function estimateObjectBudget(src: UserAsset | PreparedObject, p1?: P1Image, maxScale = 4): ObjectBudget {
  const o: PreparedObject = 'img' in src ? src : prepareObject(src);
  const overheadTiles = countTiles(o.img, TYPE_DROP[o.gameType] ?? 0);
  let teeViewTiles: number | undefined, scales: number[] | undefined, frames = 1;
  if (p1) {
    const ladder = teeViewLadder(p1, o.gameType);
    const r = teeViewScales(ladder, overheadTop(p1, o.gameType), maxScale);
    scales = [...new Set(r.scales)].sort((a, b) => a - b);
    teeViewTiles = 0;
    for (const s of scales) teeViewTiles += countTiles(scaleIndexed(o.img, s));
    frames += scales.length;
  }
  const totalTiles = overheadTiles + (teeViewTiles ?? 0);
  // frame header + per-part words ~ 2 bytes per tile + small headers; ladder 440 bytes; palette 64-128
  const p1Bytes = totalTiles * 2 + frames * 8 + (p1 ? 440 : 0) + 128;
  return { overheadTiles, ...(teeViewTiles !== undefined ? { teeViewTiles, teeViewScales: scales } : {}), totalTiles, p1Bytes,
    width: o.img.width, height: o.img.height, colours: usedColours(o.img) };
}
