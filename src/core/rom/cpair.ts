/**
 * Raw access to Neo Geo sprite tiles stored across the C1/C2 ROM pair.
 *
 * MAME loads C1 to the even bytes and C2 to the odd bytes of the sprite region
 * (ROM_LOAD16_BYTE). One 16x16 tile is 128 bytes of that region, i.e. 64 bytes
 * at offset index*64 in each of C1 and C2. No pixel decoding happens here
 * (see src/core/gfx for that).
 */
export const TILE_BYTES_PER_FILE = 64;
export const TILE_BYTES = 128;

export function tileCount(c1: Uint8Array, c2: Uint8Array): number {
  if (c1.length !== c2.length) throw new Error('C1/C2 size mismatch');
  return Math.floor(c1.length / TILE_BYTES_PER_FILE);
}

function check(c1: Uint8Array, c2: Uint8Array, index: number): number {
  const n = tileCount(c1, c2);
  if (!Number.isInteger(index) || index < 0 || index >= n) throw new RangeError('tile index out of range: ' + index);
  return index * TILE_BYTES_PER_FILE;
}

/** Tile bytes in sprite-region order: c1[0], c2[0], c1[1], c2[1], ... (128 bytes). */
export function readTileRaw(c1: Uint8Array, c2: Uint8Array, index: number): Uint8Array {
  const o = check(c1, c2, index);
  const out = new Uint8Array(TILE_BYTES);
  for (let i = 0; i < TILE_BYTES_PER_FILE; i++) { out[2 * i] = c1[o + i]!; out[2 * i + 1] = c2[o + i]!; }
  return out;
}

/** Write 128 interleaved tile bytes (same order as readTileRaw) back into C1/C2 in place. */
export function writeTileRaw(c1: Uint8Array, c2: Uint8Array, index: number, raw: Uint8Array): void {
  if (raw.length !== TILE_BYTES) throw new Error('tile must be 128 bytes');
  const o = check(c1, c2, index);
  for (let i = 0; i < TILE_BYTES_PER_FILE; i++) { c1[o + i] = raw[2 * i]!; c2[o + i] = raw[2 * i + 1]!; }
}

/** The two 64-byte halves of a tile as they sit in each file. */
export function readTileHalves(c1: Uint8Array, c2: Uint8Array, index: number): { c1: Uint8Array; c2: Uint8Array } {
  const o = check(c1, c2, index);
  return { c1: c1.slice(o, o + 64), c2: c2.slice(o, o + 64) };
}

export function writeTileHalves(c1: Uint8Array, c2: Uint8Array, index: number, h: { c1: Uint8Array; c2: Uint8Array }): void {
  if (h.c1.length !== 64 || h.c2.length !== 64) throw new Error('tile halves must be 64 bytes each');
  const o = check(c1, c2, index);
  c1.set(h.c1, o); c2.set(h.c2, o);
}

/** True if every byte of the tile is zero (fully transparent). */
export function isBlankTile(c1: Uint8Array, c2: Uint8Array, index: number): boolean {
  const o = check(c1, c2, index);
  for (let i = 0; i < 64; i++) if (c1[o + i] !== 0 || c2[o + i] !== 0) return false;
  return true;
}
