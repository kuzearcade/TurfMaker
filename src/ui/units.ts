/**
 * Map geometry used by the editor. Positions (tee, pins, objects) are in game map units;
 * terrain is a grid of cells. The game's terrain reader uses (x >> 4, y >> 4), so a cell is
 * 16 map units; the HUD divides the pin distance by 4, so 4 map units = 1 yard.
 * TODO(A2): confirm against docs/format/course.md and the cell order of the decoded map.
 */
import type { Hole } from '../core/model/course';

export const UNITS_PER_CELL = 16;
export const UNITS_PER_YARD = 4;
export const YARDS_PER_CELL = UNITS_PER_CELL / UNITS_PER_YARD;

/** Index of cell (x, y) in hole.terrain. Single place to change if the game order differs. */
export function cellIndex(hole: Pick<Hole, 'width' | 'height'>, x: number, y: number): number {
  return y * hole.width + x;
}

export function inBounds(hole: Pick<Hole, 'width' | 'height'>, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < hole.width && y < hole.height;
}

export function unitsToYards(u: number): number { return u / UNITS_PER_YARD; }

/** Automatic yardage: straight line from the tee to the middle of the pins (as the export does). */
export function estimateYardage(h: Pick<Hole, 'tee' | 'pins'>): number {
  if (!h.pins.length) return 0;
  const px = h.pins.reduce((s, p) => s + p.x, 0) / h.pins.length, py = h.pins.reduce((s, p) => s + p.y, 0) / h.pins.length;
  return Math.hypot(px - h.tee.x, py - h.tee.y) / UNITS_PER_YARD;
}

export function distanceYards(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay) / UNITS_PER_YARD;
}
