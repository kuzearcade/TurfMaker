/**
 * Pixel helpers shared by the editor renderers (pure, no DOM): terrain tiles as RGBA,
 * region assembly for the map view, and object sprites. All pixels come from the user's ROM.
 */
import type { P1Image } from '../rom/p1';
import { terrainSprite } from '../gfx/terrain';
import { terrainPalettes, type HwPalettes } from '../gfx/palette';
import { SpriteTiles } from '../gfx/sprite-tile';
import { parseFrame, renderFrame, type FrameBounds } from '../gfx/frame';
import { bankPaletteRgb } from '../gfx/palette';
import type { RgbaImage } from '../gfx/image';

export const CELL_PX = 16;

/** Opaque 16x16 RGBA tiles for terrain words, cached. */
export class TerrainTileCache {
  private cache = new Map<number, Uint8ClampedArray>();
  private pals: HwPalettes;
  /** pals: other palettes for the map art (ground colours); default = the overhead view's own */
  constructor(private p1: P1Image, private tiles: SpriteTiles, readonly animFrame = 0, pals?: HwPalettes) {
    this.pals = pals ?? terrainPalettes(p1);
  }
  tile(word: number): Uint8ClampedArray {
    let t = this.cache.get(word);
    if (t) return t;
    t = new Uint8ClampedArray(CELL_PX * CELL_PX * 4);
    const s = terrainSprite(this.p1, word);
    let n = s.tile;
    if (s.anim === 8) n = (n & ~7) | (this.animFrame & 7);
    else if (s.anim === 4) n = (n & ~3) | (this.animFrame & 3);
    const pal = this.pals.rgb(s.palette);
    if (n < this.tiles.count) {
      const px = this.tiles.get(n);
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        const sx = s.hflip ? 15 - x : x, sy = s.vflip ? 15 - y : y;
        const c = pal[px[sy * 16 + sx]!]!;
        const o = (y * 16 + x) * 4;
        t[o] = c[0]; t[o + 1] = c[1]; t[o + 2] = c[2]; t[o + 3] = 255;
      }
    } else {
      for (let i = 0; i < 256; i++) { t[i * 4] = 32; t[i * 4 + 1] = 36; t[i * 4 + 2] = 38; t[i * 4 + 3] = 255; }
    }
    this.cache.set(word, t);
    return t;
  }
  /** Average colour of a word's tile as a CSS colour (palette swatches, minimap). */
  cssColor(word: number): string {
    const t = this.tile(word);
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < t.length; i += 4) { r += t[i]!; g += t[i + 1]!; b += t[i + 2]!; }
    const n = t.length / 4;
    return 'rgb(' + Math.round(r / n) + ' ' + Math.round(g / n) + ' ' + Math.round(b / n) + ')';
  }
}

/**
 * Assemble cells [x0,x1) x [y0,y1) of a ROW-major terrain grid into an RGBA buffer
 * ((x1-x0)*16 by (y1-y0)*16 pixels). Cells outside the grid are left transparent.
 */
export interface TileSource { tile(word: number): Uint8ClampedArray }

export function renderTerrainRegion(cache: TileSource, terrain: Uint16Array, width: number, height: number,
  x0: number, y0: number, x1: number, y1: number, out?: Uint8ClampedArray): Uint8ClampedArray {
  const w = (x1 - x0) * CELL_PX, h = (y1 - y0) * CELL_PX;
  const buf = out ?? new Uint8ClampedArray(w * h * 4);
  for (let cy = y0; cy < y1; cy++) {
    if (cy < 0 || cy >= height) continue;
    for (let cx = x0; cx < x1; cx++) {
      if (cx < 0 || cx >= width) continue;
      const t = cache.tile(terrain[cy * width + cx]!);
      const ox = (cx - x0) * CELL_PX, oy = (cy - y0) * CELL_PX;
      for (let r = 0; r < CELL_PX; r++) buf.set(t.subarray(r * 64, r * 64 + 64), ((oy + r) * w + ox) * 4);
    }
  }
  return buf;
}

export interface SpriteImage { image: RgbaImage; bounds: FrameBounds }

/** Render a frame with a palette bank (both read from the ROM). Bounds are relative to the object point. */
export function renderObjectSprite(p1: P1Image, tiles: SpriteTiles, frame: number, paletteBank: number): SpriteImage {
  return renderFrame(parseFrame(p1, frame), tiles, bankPaletteRgb(p1, paletteBank));
}
