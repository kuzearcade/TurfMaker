/**
 * A small software model of the Neo Geo sprite hardware (LSPC): renders sprites described by
 * SCB1-SCB4 records (tiles/attributes, shrink, y/size/sticky, x) the way the hardware does, so
 * the preview can build the same sprite lists the game builds and draw them faithfully.
 *
 * Vertical shrink normally comes from the system's line-select ROM; the user never supplies
 * that, so `vzoomLine` computes an equivalent selection (tests compare it with the real table
 * when one is available locally).
 */
import type { SpriteTiles } from '../gfx/sprite-tile';
import type { RgbaImage } from '../gfx/image';

/** Hardware horizontal shrink patterns: for shrink s (0..15), which of the 16 pixels are drawn. */
const HZOOM: number[] = [0x0080, 0x0880, 0x0888, 0x2888, 0x288a, 0x2a8a, 0x2aaa, 0xaaaa,
  0xaaea, 0xbaea, 0xbaeb, 0xbbeb, 0xbbef, 0xfbef, 0xfbff, 0xffff];
/** pixel i (0 = leftmost) drawn at shrink s */
export function hzoomPixel(s: number, i: number): boolean { return ((HZOOM[s & 15]! >> (15 - i)) & 1) === 1; }

/**
 * Line-select function: for vertical shrink z (0..255) and output line l (0..255) of a
 * 16-tile column, returns (tile << 4) | lineInTile. Default: an even selection of z+1 lines out of 256.
 */
export type VZoomFn = (z: number, l: number) => number;
/**
 * Vertical shrink line selection. With shrink value z the chip shows z+1 of a column's 256
 * source lines; which ones follows a fixed order: source line s is shown when
 * (bit-reversed s) XOR 0x11 <= z, so the visible sets are nested as z grows. Output line l
 * (0..z) shows the l-th shown source line; lines past z repeat the last source line. This
 * reproduces the hardware selection exactly (checked against MAME, which reads it from a
 * lookup ROM).
 */
const vzoomSets: (Uint8Array | undefined)[] = [];
function rev8(x: number): number { let r = 0; for (let i = 0; i < 8; i++) r |= ((x >> i) & 1) << (7 - i); return r; }
export const defaultVZoom: VZoomFn = (z, l) => {
  z &= 0xff;
  if (l > z) return 0xff;
  let set = vzoomSets[z];
  if (!set) {
    set = new Uint8Array(z + 1);
    let k = 0;
    for (let s = 0; s < 256; s++) if ((rev8(s) ^ 0x11) <= z) set[k++] = s;
    vzoomSets[z] = set;
  }
  return set[l]!;
};

/** Colour of a palette word as MAME shows it: per channel the five bits weigh 8, 14, 30, 65
 *  and 138 (a resistor ladder rather than a linear scale); the shared dark bit lowers it a little. */
export function mameColor(w: number): [number, number, number] {
  const ch = (v5: number) => (v5 & 1 ? 8 : 0) + (v5 & 2 ? 14 : 0) + (v5 & 4 ? 30 : 0) + (v5 & 8 ? 65 : 0) + (v5 & 16 ? 138 : 0);
  const dark = (w & 0x8000) !== 0 ? 3 : 0;
  const r = ((w >> 7) & 0x1e) | ((w >> 14) & 1), g = ((w >> 3) & 0x1e) | ((w >> 13) & 1), b = ((w << 1) & 0x1e) | ((w >> 12) & 1);
  return [Math.max(0, ch(r) - dark), Math.max(0, ch(g) - dark), Math.max(0, ch(b) - dark)];
}

export interface SpriteRecord {
  /** 32 {tile, attr} pairs (SCB1), tile = low 16 bits (bits 16-19 come from attr bits 4-6) */
  tiles: Uint16Array; attrs: Uint16Array;
  hshrink: number;   // SCB2 bits 8-11
  vshrink: number;   // SCB2 bits 0-7
  y: number;         // SCB3 bits 7-15 (raw)
  sticky: boolean;   // SCB3 bit 6
  size: number;      // SCB3 bits 0-5
  x: number;         // SCB4 bits 7-15 (raw)
}

/** Build sprite records from a VRAM image (0x0000-0x87FF words). */
export function spritesFromVram(vram: Uint16Array, count = 381): SpriteRecord[] {
  const out: SpriteRecord[] = [];
  for (let i = 0; i < count; i++) {
    const tiles = new Uint16Array(32), attrs = new Uint16Array(32);
    for (let t = 0; t < 32; t++) { tiles[t] = vram[i * 64 + t * 2]!; attrs[t] = vram[i * 64 + t * 2 + 1]!; }
    const z = vram[0x8000 + i]!, y = vram[0x8200 + i]!, x = vram[0x8400 + i]!;
    out.push({ tiles, attrs, hshrink: (z >> 8) & 15, vshrink: z & 0xff, y: y >> 7, sticky: (y & 0x40) !== 0, size: y & 0x3f, x: x >> 7 });
  }
  return out;
}

/** Palette lookup: palette number (0..255) and colour index (1..15) to RGB, or undefined. */
export type PaletteFn = (pal: number, idx: number) => readonly [number, number, number] | undefined;

export interface LspcOptions {
  vzoom?: VZoomFn;
  /** first visible raw scanline (hardware 16) */
  firstLine?: number;
  /** only draw sprites for which this returns true (index) */
  filter?: (index: number) => boolean;
}

/**
 * Draw sprite records into img (width 320 expected; height = visible lines). Sprites later in
 * the list are drawn on top, as on the hardware.
 */
export function drawSprites(img: RgbaImage, sprites: SpriteRecord[], tiles: SpriteTiles, pal: PaletteFn, opt: LspcOptions = {}): void {
  const vz = opt.vzoom ?? defaultVZoom, first = opt.firstLine ?? 16;
  let y = 0, rows = 0, zy = 0, x = 0, zx = 0;
  const tileCache = new Map<number, Uint8Array>();
  const tile = (n: number) => { let t = tileCache.get(n); if (!t) { t = n < tiles.count ? tiles.get(n) : new Uint8Array(256); tileCache.set(n, t); } return t; };
  for (let i = 0; i < sprites.length; i++) {
    const s = sprites[i]!;
    if (s.sticky && i > 0) { x = (x + zx + 1) & 0x1ff; }
    else { y = (0x200 - s.y) & 0x1ff; rows = s.size; zy = s.vshrink; x = s.x; }
    zx = s.hshrink;
    if (rows === 0) continue;
    if (opt.filter && !opt.filter(i)) continue;
    const maxY = (y + rows * 16 - 1) & 0x1ff;
    for (let row = 0; row < img.height; row++) {
      const scan = row + first;
      const on = maxY >= y ? (scan >= y && scan <= maxY) : (scan >= y || scan <= maxY);
      if (!on) continue;
      const line = (scan - y) & 0x1ff;
      let zl = line & 0xff, inv = (line & 0x100) !== 0;
      if (inv) zl ^= 0xff;
      if (rows > 0x20) {
        zl = zl % ((zy + 1) << 1);
        if (zl > zy) { zl = ((zy + 1) << 1) - 1 - zl; inv = !inv; }
      }
      const yt = vz(zy, zl);
      let ly = yt & 15, t = yt >> 4;
      if (inv) { ly ^= 15; t ^= 0x1f; }
      const attr = s.attrs[t]!, code = s.tiles[t]! | ((attr << 12) & 0x70000);
      if (attr & 2) ly ^= 15;
      const px = tile(code), pn = attr >> 8, hf = (attr & 1) !== 0;
      let dx = x;
      for (let k = 0; k < 16; k++) {
        if (!hzoomPixel(zx, k)) continue;
        const sx = dx & 0x1ff; dx++;
        if (sx >= img.width) continue;
        const v = px[ly * 16 + (hf ? 15 - k : k)]!;
        if (!v) continue;
        const c = pal(pn, v); if (!c) continue;
        const o = (row * img.width + sx) * 4;
        img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
      }
    }
  }
}

/** One VRAM write applied before a given visible row is drawn. */
export interface RasterWrite { row: number; addr: number; value: number }

/**
 * Per-scanline renderer: starts from a VRAM image and applies writes as the beam passes (the
 * game rewrites sprite y/size and x on chosen lines from its timer interrupt).
 */
export function drawVramRaster(img: RgbaImage, vram: Uint16Array, writes: RasterWrite[], tiles: SpriteTiles, pal: PaletteFn, opt: LspcOptions = {}): void {
  const v = vram.slice();
  const ws = writes.slice().sort((a, b) => a.row - b.row);
  let wi = 0;
  for (let row = 0; row < img.height; row++) {
    while (wi < ws.length && ws[wi]!.row <= row) { const w = ws[wi++]!; v[w.addr & 0xffff] = w.value; }
    const sprites = spritesFromVram(v);
    const line: RgbaImage = { width: img.width, height: 1, data: img.data.subarray(row * img.width * 4, (row + 1) * img.width * 4) };
    drawSprites(line, sprites, tiles, pal, { ...opt, firstLine: (opt.firstLine ?? 16) + row });
  }
}
