/**
 * Refuse user images that reproduce game graphics. At runtime the user's C1/C2 sprite tiles are
 * indexed by a palette-independent hash of their 16x16 pixel pattern (colour indices renumbered in
 * order of first appearance). A user image is cut into 16x16 tiles at every one of the 256 grid
 * offsets and each tile is hashed the same way (exact RGB values renumbered). Nothing is stored:
 * the index lives in memory only.
 */
import { decodeSpriteTile, spriteTileCount } from '../gfx/sprite-tile';
import type { RgbaImage } from '../gfx/image';

const MIN_OPAQUE = 48;   // ignore tiles that are mostly transparent
const MIN_COLOURS = 3;   // ignore flat / two-tone tiles (too common to mean anything)
const MAX_STRAY = 6;     // ... and flat tiles with at most this many pixels of other colours
const MIN_EDGES = 40;    // ... and tiles that are a few flat areas with simple borders (horizon lines, hill edges)

/** Plain stripes (every row, or every column, a single colour): gradients and bands that any sky or ground has. */
function stripes(p: Uint8Array): boolean {
  let rows = true, cols = true;
  for (let y = 0; y < 16 && (rows || cols); y++) for (let x = 1; x < 16; x++) {
    if (p[y * 16 + x] !== p[y * 16]) rows = false;
    if (p[x * 16 + y] !== p[y]) cols = false;
  }
  return rows || cols;
}

function hashPattern(p: Uint8Array): number {
  let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
  for (let i = 0; i < 256; i++) {
    h1 = Math.imul(h1 ^ p[i]!, 0x01000193);
    h2 = Math.imul(h2 ^ (p[i]! + i), 0x85ebca6b) ^ (h2 >>> 13);
  }
  return (h1 >>> 0) * 0x200000 + ((h2 >>> 0) & 0x1fffff);
}

/** Renumber colour keys by first appearance; 0 stays transparent. Returns undefined for trivial tiles. */
function canonical(keys: ArrayLike<number>, transparentKey: number, out: Uint8Array): boolean {
  const map = new Map<number, number>();
  let opaque = 0;
  for (let i = 0; i < 256; i++) {
    const k = keys[i]!;
    if (k === transparentKey) { out[i] = 0; continue; }
    opaque++;
    let v = map.get(k);
    if (v === undefined) { v = map.size + 1; if (v > 15) return false; map.set(k, v); }
    out[i] = v;
  }
  return opaque >= MIN_OPAQUE && map.size >= MIN_COLOURS && !stripes(out) && !nearlyFlat(out, opaque) && edges(out) >= MIN_EDGES;
}

/** Colour changes between neighbouring pixels (0..480): few = a couple of flat areas with straight borders. */
function edges(p: Uint8Array): number {
  let n = 0;
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const v = p[y * 16 + x];
    if (x < 15 && p[y * 16 + x + 1] !== v) n++;
    if (y < 15 && p[y * 16 + x + 16] !== v) n++;
  }
  return n;
}

/** One colour with only a few stray pixels (the edge of a flat area): too common to mean anything. */
function nearlyFlat(p: Uint8Array, opaque: number): boolean {
  const n = new Uint16Array(16);
  for (let i = 0; i < 256; i++) if (p[i]) n[p[i]!]!++;
  return Math.max(...n) >= opaque - MAX_STRAY;
}

export class RomTileIndex {
  private constructor(private readonly set: Set<number>, readonly tiles: number) {}

  static build(c1: Uint8Array, c2: Uint8Array): RomTileIndex {
    const set = new Set<number>();
    const n = spriteTileCount(c1);
    const px = new Uint8Array(256), can = new Uint8Array(256);
    for (let t = 0; t < n; t++) {
      decodeSpriteTile(c1, c2, t, px);
      if (canonical(px, 0, can)) set.add(hashPattern(can));
    }
    return new RomTileIndex(set, set.size);
  }

  /** for tests: index built from raw 256-pixel index patterns */
  static fromPatterns(patterns: Uint8Array[]): RomTileIndex {
    const set = new Set<number>(); const can = new Uint8Array(256);
    for (const p of patterns) if (canonical(p, 0, can)) set.add(hashPattern(can));
    return new RomTileIndex(set, set.size);
  }

  has(canonicalPattern: Uint8Array): boolean { return this.set.has(hashPattern(canonicalPattern)); }
}

export interface GuardResult {
  ok: boolean;
  /** most matching tiles found at any grid offset */
  matches: number;
  /** meaningful tiles checked at that offset */
  checked: number;
  /** tile grid origin (0..15) where the most matches were found */
  offset: { x: number; y: number };
  message?: string;
}

/** Check an RGBA image (alpha < 128 = transparent). */
export function checkImageAgainstRom(img: RgbaImage, index: RomTileIndex): GuardResult {
  const keys = new Int32Array(img.width * img.height);
  for (let i = 0; i < keys.length; i++) {
    const o = i * 4;
    keys[i] = img.data[o + 3]! < 128 ? -1 : (img.data[o]! << 16) | (img.data[o + 1]! << 8) | img.data[o + 2]!;
  }
  const tileKeys = new Int32Array(256), can = new Uint8Array(256);
  let best: GuardResult = { ok: true, matches: 0, checked: 0, offset: { x: 0, y: 0 } };
  for (let oy = 0; oy < 16; oy++) for (let ox = 0; ox < 16; ox++) {
    let matches = 0, checked = 0;
    for (let ty = -oy; ty < img.height; ty += 16) for (let tx = -ox; tx < img.width; tx += 16) {
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        const sx = tx + x, sy = ty + y;
        tileKeys[y * 16 + x] = sx < 0 || sy < 0 || sx >= img.width || sy >= img.height ? -1 : keys[sy * img.width + sx]!;
      }
      if (!canonical(tileKeys, -1, can)) continue;
      checked++;
      if (index.has(can)) matches++;
    }
    if (matches > best.matches) best = { ok: true, matches, checked, offset: { x: (16 - ox) % 16, y: (16 - oy) % 16 } };
  }
  const bad = best.matches >= 2 || (best.matches >= 1 && best.checked <= 2);
  if (bad) {
    best.ok = false;
    best.message = 'This picture contains graphics from the game (' + best.matches + ' of ' + best.checked
      + ' tiles match the loaded ROM). Only your own artwork can be imported, so courses and packs stay free of game data.';
  }
  return best;
}
