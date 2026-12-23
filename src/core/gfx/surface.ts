import type { P1Image } from '../rom/p1';

/**
 * Surface type of a point inside a map cell, re-implemented from the game's
 * terrain query (0x5B980). Inputs: the cell's map word and the sub-cell
 * position (0..15 each, x across the column, y down it). All tables are read
 * from the user's ROM.
 *
 * Result values seen: 0,1,2,3,5,6,7,8,0xB (4 is the tee, set elsewhere).
 * Meanings, from the game logic, the landing table at 0x7346 (indexed by the
 * same number) and comparing surface maps with the map art:
 *   0 fairway, 1 rough, 2 heavy rough / tree area, 3 green, 4 tee,
 *   5 out-of-bounds ground (the off-course area), 6 water hazard inside the
 *   hole (ball is dropped nearby), 7 water / sea out of play (replay from the
 *   shot origin), 8 hard surface (cart path, bridge, rock: bouncy, little
 *   friction), 0xB bunker (sand).
 *
 * Each 128-id block has a pair {a, b} in the result table at 0x5BAE2; most ids
 * pick a or b through a 16x16 mask:
 *   - 0x090 / 0x190 / 0xB00 / ids with (id & 0xF0F) == 0x200: always b
 *   - (id & 0x7F) == 0x10 or (id & 0x1F) == 0x11: always a
 *   - 0x400-0x4FF: byte masks at 0x5BC98; 0xB80-0xC7F: 0x5DC98; 0xB01-0xB7F: 0x5FC98
 *     (index = (id bit4 ? 0x1000 : 0) + (id & 15) * 256 + y * 16 + x after a
 *     rotation chosen by (id >> 5) & 3; mask byte nonzero -> a, else b)
 *   - other ids below 0xC80: 16 bit masks at 0x5B73A (id & 15), orientation
 *     (id >> 4) & 7 transforms (x, y); bit set -> b, clear -> a
 *   - 0xC80-0xC9F -> 8; 0xCA0-0xCFF -> 8 or 5 by quadrant bit of id
 *   - 0xD00-0xDFF -> 0, 0xE00-0xEFF -> 1, 0xF00-0xFFF -> 5
 *   - 0x1000-0x127F -> 5, except 0x100D and 0x1080-0x10FF -> 7
 *   - 0x1280-0x12AF -> 8, 0x12B0-0x12BF -> 7, 0x12C0+ -> 8 or 7 by quadrant bit
 *     (quadrant bit index = (x < 8 ? 1 : 0) | (y < 8 ? 2 : 0))
 */
export const SURFACE_TABLE = 0x5bae2;
const BIT_SHAPES = 0x5b73a;
const BYTE_MASK_400 = 0x5bc98;
const BYTE_MASK_B80 = 0x5dc98;
const BYTE_MASK_B00 = 0x5fc98;

export const SURFACE_NAMES: Record<number, string> = {
  0: 'fairway', 1: 'rough', 2: 'heavy-rough', 3: 'green', 4: 'tee',
  5: 'out-of-bounds', 6: 'water-hazard', 7: 'water-out-of-play', 8: 'hard', 0xb: 'bunker',
};

function pair(p1: P1Image, id: number, second: boolean): number {
  return p1.u16(SURFACE_TABLE + ((id & 0xff80) >> 5) + (second ? 2 : 0));
}

export function surfaceAt(p1: P1Image, word: number, sx: number, sy: number): number {
  const id = word & 0x1fff;
  let x = sx & 15, y = sy & 15;
  const quadrant = (x < 8 ? 1 : 0) | (y < 8 ? 2 : 0);
  if (id === 0x190 || id === 0x90) return pair(p1, id, true);
  if (id >= 0xc80) {
    if (id < 0xd00) {
      if (id <= 0xc9f) return 8;
      return (id >> quadrant) & 1 ? 8 : 5;
    }
    if (id < 0x1000) return id < 0xe00 ? 0 : id < 0xf00 ? 1 : 5;
    if (id < 0x1280) return id === 0x100d || (id & 0x1f80) === 0x1080 ? 7 : 5;
    if (id <= 0x12af) return 8;
    if (id <= 0x12bf) return 7;
    return (id >> quadrant) & 1 ? 8 : 7;
  }
  if (id === 0xb00) return pair(p1, id, true);
  if ((id & 0xf0f) === 0x200) return pair(p1, id, true);
  let maskBase = -1;
  if ((id & 0xf00) === 0x400) maskBase = BYTE_MASK_400;
  else if (id - 0xb80 >= 0 && id - 0xb80 < 0x100) maskBase = BYTE_MASK_B80;
  else if ((id & 0xf80) === 0xb00) maskBase = BYTE_MASK_B00;
  if (maskBase >= 0) {
    switch ((id >> 5) & 3) {
      case 1: { const t = x; x = y; y = 15 - t; break; }
      case 2: x = 15 - x; y = 15 - y; break;
      case 3: { const t = x; x = 15 - y; y = t; break; }
    }
    const idx = (id & 0x10 ? 0x1000 : 0) + (id & 15) * 0x100 + y * 16 + x;
    return pair(p1, id, p1.u8(maskBase + idx) === 0);
  }
  if ((id & 0x7f) === 0x10 || (id & 0x1f) === 0x11) return pair(p1, id, false);
  switch ((id >> 4) & 7) {
    case 1: { const t = x; x = y; y = t; break; }
    case 2: x = ~x; break;
    case 3: { const t = x; x = ~y; y = t; break; }
    case 4: y = ~y; break;
    case 5: { const t = x; x = y; y = ~t; break; }
    case 6: x = ~x; y = ~y; break;
    case 7: { const t = x; x = ~y; y = ~t; break; }
  }
  const bits = p1.u16(BIT_SHAPES + (id & 15) * 32 + (y & 15) * 2);
  const bit = 15 - (x & 15);
  return pair(p1, id, ((bits >> bit) & 1) !== 0);
}

/** Majority surface of a cell (sampled on a 4x4 grid), for overlays. */
export function cellSurface(p1: P1Image, word: number): number {
  const counts = new Map<number, number>();
  for (let y = 2; y < 16; y += 4) for (let x = 2; x < 16; x += 4) {
    const s = surfaceAt(p1, word, x, y); counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  let best = 0, n = -1;
  for (const [s, c] of counts) if (c > n) { best = s; n = c; }
  return best;
}
