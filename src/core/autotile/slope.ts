import type { P1Image } from '../rom/p1';

/**
 * Green slopes. Map ids 0x500-0xAFF carry four slope bytes each (one per cell
 * quadrant) in the table at 0x9862, read by terrain_slope_selector (0x981A):
 *   index = (id - 0x500) * 4 + (x >= 8 ? 1 : 0) + (y >= 8 ? 2 : 0), byte & 0xF3.
 * putt_slope_force (0xB06A): low 2 bits = strength class 0 (flat) .. 3, used
 * through the force table at 0xB062; high nibble = direction in 16 steps
 * (the game turns it into an angle with << 4, 256 steps = 360 degrees).
 */
export const SLOPE_TABLE = 0x9862;
export const SLOPE_ID_FIRST = 0x500;
export const SLOPE_ID_END = 0xb00;

export interface Slope { dir: number; strength: number }

export function hasSlopeData(word: number): boolean {
  const id = word & 0x1fff;
  return id >= SLOPE_ID_FIRST && id < SLOPE_ID_END;
}

/** Raw slope byte for a quadrant (0 = top-left, 1 = top-right, 2 = bottom-left, 3 = bottom-right); 0 outside the green id range. */
export function slopeByte(p1: P1Image, word: number, quadrant: number): number {
  if (!hasSlopeData(word)) return 0;
  const id = word & 0x1fff;
  return p1.u8(SLOPE_TABLE + (id - SLOPE_ID_FIRST) * 4 + (quadrant & 3)) & 0xf3;
}

export function decodeSlope(b: number): Slope {
  return { dir: (b >> 4) & 15, strength: b & 3 };
}

/** Cost of a slope against a target (0 = identical). Direction only matters when both slope. */
export function slopeCost(a: Slope, t: Slope): number {
  if (t.strength === 0 && a.strength === 0) return 0;
  if (t.strength === 0 || a.strength === 0) return 2 * Math.max(a.strength, t.strength);
  let d = Math.abs(a.dir - t.dir) & 15; if (d > 8) d = 16 - d;
  return d * 0.75 + Math.abs(a.strength - t.strength);
}
