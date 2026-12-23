/**
 * Neo Geo sprite ("C ROM") tiles: 16x16 pixels, 4 bits per pixel, 128 bytes per
 * tile split over a chip pair: the odd chip (C1) holds bitplanes 0 and 1, the
 * even chip (C2) bitplanes 2 and 3, 64 bytes each.
 *
 * Within a chip's 64 bytes: bytes 0-31 are the right half (x 8..15), bytes
 * 32-63 the left half (x 0..7); each half is 16 rows x 2 bytes (first byte =
 * lower plane of the pair, second byte = upper plane); in a byte, bit n is the
 * pixel at x = n within the half (bit 0 = leftmost).
 */
export const SPRITE_TILE_BYTES_PER_CHIP = 64;

/** Decode tile `index` into 256 colour indices (row-major, 16 per row). */
export function decodeSpriteTile(c1: Uint8Array, c2: Uint8Array, index: number, out = new Uint8Array(256)): Uint8Array {
  const base = index * 64;
  if (base + 64 > c1.length || base + 64 > c2.length) throw new RangeError('sprite tile out of range: ' + index);
  for (let y = 0; y < 16; y++) {
    for (let half = 0; half < 2; half++) {
      // half 0 = left (bytes 32..63), half 1 = right (bytes 0..31)
      const o = base + (half === 0 ? 32 : 0) + y * 2;
      const p0 = c1[o]!, p1 = c1[o + 1]!, p2 = c2[o]!, p3 = c2[o + 1]!;
      const row = y * 16 + half * 8;
      for (let x = 0; x < 8; x++) {
        out[row + x] = ((p0 >> x) & 1) | (((p1 >> x) & 1) << 1) | (((p2 >> x) & 1) << 2) | (((p3 >> x) & 1) << 3);
      }
    }
  }
  return out;
}

/** Encode 256 colour indices (0..15, row-major) into the two 64-byte chip halves. */
export function encodeSpriteTile(pixels: ArrayLike<number>): { c1: Uint8Array; c2: Uint8Array } {
  if (pixels.length !== 256) throw new Error('sprite tile needs 256 pixels');
  const c1 = new Uint8Array(64), c2 = new Uint8Array(64);
  for (let y = 0; y < 16; y++) {
    for (let half = 0; half < 2; half++) {
      const o = (half === 0 ? 32 : 0) + y * 2;
      let p0 = 0, p1 = 0, p2 = 0, p3 = 0;
      for (let x = 0; x < 8; x++) {
        const v = pixels[y * 16 + half * 8 + x]! & 15;
        p0 |= (v & 1) << x; p1 |= ((v >> 1) & 1) << x; p2 |= ((v >> 2) & 1) << x; p3 |= ((v >> 3) & 1) << x;
      }
      c1[o] = p0; c1[o + 1] = p1; c2[o] = p2; c2[o + 1] = p3;
    }
  }
  return { c1, c2 };
}

/** Write an encoded tile into chip buffers at tile `index`. */
export function writeSpriteTile(c1: Uint8Array, c2: Uint8Array, index: number, pixels: ArrayLike<number>): void {
  const t = encodeSpriteTile(pixels);
  c1.set(t.c1, index * 64); c2.set(t.c2, index * 64);
}

/** True if the tile is fully transparent (all zero) in both chips. */
export function spriteTileIsBlank(c1: Uint8Array, c2: Uint8Array, index: number): boolean {
  const b = index * 64;
  for (let i = 0; i < 64; i++) if (c1[b + i] !== 0 || c2[b + i] !== 0) return false;
  return true;
}

/** Number of tiles a chip pair holds. */
export function spriteTileCount(c1: Uint8Array): number { return Math.floor(c1.length / 64); }

/** Cached tile decoder over a chip pair. */
export class SpriteTiles {
  private cache = new Map<number, Uint8Array>();
  constructor(readonly c1: Uint8Array, readonly c2: Uint8Array) {}
  get count(): number { return spriteTileCount(this.c1); }
  get(index: number): Uint8Array {
    let t = this.cache.get(index);
    if (!t) { t = decodeSpriteTile(this.c1, this.c2, index); this.cache.set(index, t); }
    return t;
  }
}
