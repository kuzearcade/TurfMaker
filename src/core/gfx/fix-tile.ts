/**
 * Neo Geo fix-layer ("S ROM") tiles: 8x8 pixels, 4 bits per pixel, 32 bytes.
 * Bytes are grouped by column pairs: bytes 16-23 hold columns 0-1 of rows 0-7,
 * 24-31 columns 2-3, 0-7 columns 4-5, 8-15 columns 6-7. In each byte the low
 * nibble is the left pixel of the pair and the high nibble the right pixel.
 */
const COL_PAIR_OFFSET = [16, 24, 0, 8] as const;

export function decodeFixTile(s1: Uint8Array, index: number, out = new Uint8Array(64)): Uint8Array {
  const base = index * 32;
  if (base + 32 > s1.length) throw new RangeError('fix tile out of range: ' + index);
  for (let pair = 0; pair < 4; pair++) {
    const o = base + COL_PAIR_OFFSET[pair]!;
    for (let y = 0; y < 8; y++) {
      const v = s1[o + y]!;
      out[y * 8 + pair * 2] = v & 15;
      out[y * 8 + pair * 2 + 1] = v >> 4;
    }
  }
  return out;
}

export function encodeFixTile(pixels: ArrayLike<number>): Uint8Array {
  if (pixels.length !== 64) throw new Error('fix tile needs 64 pixels');
  const out = new Uint8Array(32);
  for (let pair = 0; pair < 4; pair++) {
    const o = COL_PAIR_OFFSET[pair]!;
    for (let y = 0; y < 8; y++) {
      out[o + y] = (pixels[y * 8 + pair * 2]! & 15) | ((pixels[y * 8 + pair * 2 + 1]! & 15) << 4);
    }
  }
  return out;
}

export function fixTileCount(s1: Uint8Array): number { return Math.floor(s1.length / 32); }
