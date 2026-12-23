/**
 * A hole reduced to one colour per map cell (average of the cell's real top-down art) plus
 * a "course" mask (cells that are part of the playable course rather than the off-course
 * fill). This is the input of all generated hole pictures.
 */
import type { P1Image } from '../rom/p1';
import type { Hole } from '../course/types';
import { SpriteTiles } from '../gfx/sprite-tile';
import { terrainSprite } from '../gfx/terrain';
import { terrainPalettes, type HwPalettes } from '../gfx/palette';
import { cellSurface } from '../gfx/surface';
import type { RGB } from '../gfx/neocolor';
import { placeholderSurface, SURFACE_RGB } from '../customassets/terrain';

export interface CellColors {
  width: number; height: number;
  /** RGB per cell, column-major like the map: index = x * height + y */
  rgb: Uint8Array;
  /** surface code per cell */
  surface: Uint8Array;
  /** 1 = part of the course */
  mask: Uint8Array;
  /** colour of the real terrain art at pixel (u, v) 0..15 inside cell i (optional) */
  texel?: (i: number, u: number, v: number) => RGB;
}

export const TREE_TYPES = new Set([4, 5, 0x0a, 0x0c]);

export class TerrainColorCache {
  private tiles: SpriteTiles;
  private pals: HwPalettes;
  private colors = new Map<number, RGB>();
  private surfaces = new Map<number, number>();
  private opaque = new Map<number, number>();
  /** fraction of non-transparent pixels in the cell's art */
  coverage(word: number): number { this.color(word); return this.opaque.get(word)!; }
  constructor(private p1: P1Image, c1: Uint8Array, c2: Uint8Array) {
    this.tiles = new SpriteTiles(c1, c2);
    this.pals = terrainPalettes(p1);
  }
  color(word: number): RGB {
    let c = this.colors.get(word);
    if (c) return c;
    // an editor placeholder (custom texture cell not resolved to its planned id): its surface's colour
    const ps = placeholderSurface(word);
    if (ps !== undefined) { c = SURFACE_RGB[ps] ?? [128, 128, 128]; this.colors.set(word, c); this.opaque.set(word, 1); return c; }
    const s = terrainSprite(this.p1, word);
    let r = 0, g = 0, b = 0, n = 0;
    if (s.tile < this.tiles.count) {
      const px = this.tiles.get(s.tile); const pal = this.pals.rgb(s.palette);
      for (let i = 0; i < 256; i++) { if (!px[i]) continue; const k = pal[px[i]!]!; r += k[0]; g += k[1]; b += k[2]; n++; }
    }
    c = n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [0, 0, 0];
    this.colors.set(word, c);
    this.opaque.set(word, n / 256);
    return c;
  }
  texel(word: number, u: number, v: number): RGB {
    if (placeholderSurface(word) !== undefined) return this.color(word);
    const s = terrainSprite(this.p1, word);
    if (s.tile >= this.tiles.count) return this.color(word);
    // terrainSprite flips are applied the same way the terrain renderer does
    const uu = s.hflip ? 15 - u : u, vv = s.vflip ? 15 - v : v;
    const px = this.tiles.get(s.tile)[vv * 16 + uu]!;
    return px ? this.pals.rgb(s.palette)[px]! : this.color(word);
  }
  surface(word: number): number {
    let s = this.surfaces.get(word);
    if (s === undefined) { s = placeholderSurface(word) ?? cellSurface(this.p1, word); this.surfaces.set(word, s); }
    return s;
  }
}

export function holeCellColors(cache: TerrainColorCache, h: Hole): CellColors {
  const n = h.width * h.height;
  const rgb = new Uint8Array(n * 3), surface = new Uint8Array(n), mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const w = h.map[i]!;
    const c = cache.color(w); rgb[i * 3] = c[0]; rgb[i * 3 + 1] = c[1]; rgb[i * 3 + 2] = c[2];
    const s = cache.surface(w); surface[i] = s;
    mask[i] = s === 5 || s === 7 || s === 8 || cache.coverage(w) < 0.5 ? 0 : 1; // core: playable ground
  }
  const W = h.width, H = h.height;
  // the tee often stands on out-of-bounds grass: make its surroundings core too
  for (const o of h.objects) if (o.type === 7) {
    const tx = Math.floor(o.x / 16), ty = Math.floor(o.y / 16);
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
      const xx = tx + dx, yy = ty + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H) mask[xx * H + yy] = 1;
    }
  }
  // the picture shows the playable ground plus a margin of whatever surrounds it (rough, OB grass, water)
  const MARGIN = 3;
  const grown = new Uint8Array(n);
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
    if (!mask[x * H + y]) continue;
    for (let dx = -MARGIN; dx <= MARGIN; dx++) for (let dy = -MARGIN; dy <= MARGIN; dy++) {
      if (dx * dx + dy * dy > MARGIN * MARGIN + 1) continue;
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H && cache.coverage(h.map[xx * H + yy]!) >= 0.5) grown[xx * H + yy] = 1;
    }
  }
  mask.set(grown);
  // opening with a 5x5 square: drops cart paths and thin strips that the originals leave out
  const er = new Uint8Array(n);
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
    let all = 1;
    for (let dx = -2; dx <= 2 && all; dx++) for (let dy = -2; dy <= 2; dy++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= W || yy >= H || !mask[xx * H + yy]) { all = 0; break; }
    }
    er[x * H + y] = all;
  }
  const op = new Uint8Array(n);
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
    if (!er[x * H + y]) continue;
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H && mask[xx * H + yy]) op[xx * H + yy] = 1;
    }
  }
  // keep tee and green cells even if thin
  for (let i = 0; i < n; i++) if (mask[i] && (surface[i] === 3 || surface[i] === 4)) op[i] = 1;
  // cart paths and bunkers next to the course stay (the opening drops thin strips)
  for (let pass = 0; pass < 6; pass++) for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
    const i = x * H + y;
    if (op[i] || !mask[i] || (surface[i] !== 8 && surface[i] !== 0xb)) continue;
    if ((x > 0 && op[i - H]) || (x < W - 1 && op[i + H]) || (y > 0 && op[i - 1]) || (y < H - 1 && op[i + 1])) op[i] = 1;
  }
  // water and sea between and beside the playable parts (a lake in front of the tee, a creek along the
  // fairway): cells within the course's own width at that height, give or take a little
  {
    const R = 6, M = 3;
    const lo = new Int32Array(H).fill(W), hi = new Int32Array(H).fill(-1);
    for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) if (op[x * H + y]) { lo[y] = Math.min(lo[y]!, x); hi[y] = Math.max(hi[y]!, x); }
    let first = H, last = -1; for (let y = 0; y < H; y++) if (hi[y]! >= 0) { first = Math.min(first, y); last = y; }
    for (let y = Math.max(0, first - M); y <= Math.min(H - 1, last + M); y++) {
      let a = W, b = -1;
      for (let k = Math.max(0, y - R); k <= Math.min(H - 1, y + R); k++) if (hi[k]! >= 0) { a = Math.min(a, lo[k]!); b = Math.max(b, hi[k]!); }
      if (b < 0) continue;
      for (let x = Math.max(0, a - M); x <= Math.min(W - 1, b + M); x++) {
        const i = x * H + y;
        if (!op[i] && (surface[i] === 6 || surface[i] === 7)) op[i] = 1;
      }
    }
  }
  mask.set(op);
  // drop tiny stray specks; island greens and tees separated by water are kept
  return { width: h.width, height: h.height, rgb, surface, mask: largestRegion(mask, h.width, h.height), texel: (i, u, v) => cache.texel(h.map[i]!, u, v) };
}

function largestRegion(mask: Uint8Array, w: number, h: number): Uint8Array {
  const label = new Int32Array(mask.length).fill(-1);
  let best = -1, bestSize = 0, id = 0;
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || label[i]! >= 0) continue;
    let size = 0; stack.push(i); label[i] = id;
    while (stack.length) {
      const k = stack.pop()!; size++;
      const x = Math.floor(k / h), y = k % h;
      const nb = [x > 0 ? k - h : -1, x < w - 1 ? k + h : -1, y > 0 ? k - 1 : -1, y < h - 1 ? k + 1 : -1];
      for (const q of nb) if (q >= 0 && mask[q] && label[q]! < 0) { label[q] = id; stack.push(q); }
    }
    sizes.push(size);
    if (size > bestSize) { bestSize = size; best = id; }
    id++;
  }
  const keep = sizes.map((s, k) => k === best || s >= Math.max(12, bestSize * 0.02));
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = label[i]! >= 0 && keep[label[i]!] ? 1 : 0;
  return out;
}

/** Bilinear colour sample at fractional cell coordinates (cx, cy); returns null outside the mask. */
export function sampleCell(cc: CellColors, cx: number, cy: number, textured = false): RGB | null {
  const x = Math.floor(cx), y = Math.floor(cy);
  if (x < 0 || y < 0 || x >= cc.width || y >= cc.height) return null;
  const i = x * cc.height + y;
  if (!cc.mask[i]) return null;
  if (textured && cc.texel) return cc.texel(i, Math.min(15, Math.floor((cx - x) * 16)), Math.min(15, Math.floor((cy - y) * 16)));
  return [cc.rgb[i * 3]!, cc.rgb[i * 3 + 1]!, cc.rgb[i * 3 + 2]!];
}

export function teeAndPin(h: Hole): { tee: { x: number; y: number }; pin: { x: number; y: number } } {
  const t = h.objects.find(o => o.type === 7);
  const tee = t ? { x: t.x, y: t.y } : { x: h.width * 8, y: h.height * 16 - 64 };
  const pin = h.pins.length ? { x: h.pins.reduce((s, p) => s + p.x, 0) / h.pins.length, y: h.pins.reduce((s, p) => s + p.y, 0) / h.pins.length } : { x: h.width * 8, y: 64 };
  return { tee, pin };
}
