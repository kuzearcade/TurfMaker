/**
 * Terrain map RLE used by hole blocks (decoder at 0x5A428, re-implemented clean-room).
 * Stream of big-endian words:
 *   0xFFFF            end of stream
 *   0x8000 | v        one cell of value v (v < 0x8000)
 *   v, n              n cells of value v (v < 0x8000, n = 1..0xFFFF; the game would treat n = 0 as 65536)
 * The original data is exactly what a greedy encoder produces: maximal runs, runs of length 1 use the
 * single-word form. encodeRle reproduces that, so original blocks round-trip byte for byte.
 */
export const RLE_END = 0xffff;
export const MAX_RUN = 0xffff;

export interface RleDecodeResult { values: Uint16Array; bytesRead: number; }

/** Decode from a big-endian byte buffer starting at offset. expectedCount is a safety bound. */
export function decodeRle(buf: Uint8Array, offset: number, expectedCount?: number): RleDecodeResult {
  const out: number[] = [];
  let p = offset;
  const limit = expectedCount ?? 0x100000;
  const rd = () => {
    if (p + 2 > buf.length) throw new Error('RLE stream runs past buffer');
    const v = (buf[p]! << 8) | buf[p + 1]!; p += 2; return v;
  };
  for (;;) {
    const w = rd();
    if (w === RLE_END) break;
    let n = 1;
    let v = w;
    if (w & 0x8000) v = w & 0x7fff;
    else { n = rd(); if (n === 0) n = 0x10000; }
    if (out.length + n > limit) throw new Error('RLE stream decodes past ' + limit + ' cells');
    for (let i = 0; i < n; i++) out.push(v);
  }
  return { values: Uint16Array.from(out), bytesRead: p - offset };
}

/** Greedy encoder (matches the original data). Returns big-endian bytes including the 0xFFFF end word. */
export function encodeRle(values: ArrayLike<number>): Uint8Array {
  const words: number[] = [];
  let i = 0;
  while (i < values.length) {
    const v = values[i]!;
    if (v < 0 || v > 0x7fff) throw new RangeError('terrain value out of range at ' + i + ': ' + v);
    let j = i + 1;
    while (j < values.length && values[j] === v && j - i < MAX_RUN) j++;
    const n = j - i;
    if (n === 1) words.push(0x8000 | v);
    else words.push(v, n);
    i = j;
  }
  words.push(RLE_END);
  const out = new Uint8Array(words.length * 2);
  words.forEach((w, k) => { out[2 * k] = w >> 8; out[2 * k + 1] = w & 0xff; });
  return out;
}
