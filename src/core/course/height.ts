/**
 * Raised ground. A type-6 mound lifts the ground around it: full height within 0x80 map units, sloping to
 * nothing at 0xA0 (ground_height_query 0x5929A). On screen full height is 12 pixels: the game draws the ball
 * that much higher and reads the terrain 12 units further up the map, because the art of a raised spot is
 * drawn where the player sees it.
 *
 * Objects do not look the height up. Flag bit 3 of their record says "stands on raised ground" and makes the
 * game draw them 12 pixels higher (0x2F60) and pick the raised version of the green and bunker stamps in the
 * view behind the golfer. In all 72 original holes the bit is set exactly on the records that stand at full
 * height, so it follows from the mounds and nobody has to set it by hand. Without it the flag of a raised
 * green is drawn 3 yards short of the hole.
 */
import type { HoleObject } from './types';

export interface XY { x: number; y: number }

export const RAISED_FLAG = 0x08;
/** Screen pixels (= map units in the overhead view) an object or the ball is lifted at full mound height. */
export const RAISED_LIFT = 12;
const FULL_HEIGHT = 0x100, FULL_RADIUS = 0x80, EDGE_RADIUS = 0xa0;

/** Ground height word at a map point, 0..0x100 (mounds only; the sunken water bands are not included). */
export function moundHeight(mounds: readonly XY[], x: number, y: number): number {
  for (const m of mounds.slice(0, 2)) {
    const dx = Math.abs(m.x - x), dy = Math.abs(m.y - y);
    if (dx >= EDGE_RADIUS || dy >= EDGE_RADIUS) continue;
    const d = Math.floor(Math.sqrt(dx * dx + dy * dy));
    if (d >= EDGE_RADIUS) return 0;
    return d <= FULL_RADIUS ? FULL_HEIGHT : (EDGE_RADIUS - d) * 8;
  }
  return 0;
}

/** Does something at this point need the raised flag? On the slope the nearer of the two heights counts. */
export function isRaised(mounds: readonly XY[], x: number, y: number): boolean {
  return mounds.length > 0 && moundHeight(mounds, x, y) >= FULL_HEIGHT / 2;
}

/** The point on the map picture where the game shows something that stands at p. */
export function shownAt(mounds: readonly XY[], p: XY): XY {
  return isRaised(mounds, p.x, p.y) ? { x: p.x, y: p.y - RAISED_LIFT } : { x: p.x, y: p.y };
}

/** The position to store so that the game shows it at p on the map picture (inverse of shownAt). */
export function standsAt(mounds: readonly XY[], p: XY): XY {
  return isRaised(mounds, p.x, p.y + RAISED_LIFT) ? { x: p.x, y: p.y + RAISED_LIFT } : { x: p.x, y: p.y };
}

/** The one flag record serves all pins of a hole: raised when most of them are. */
export function pinsRaised(mounds: readonly XY[], pins: readonly XY[]): boolean {
  return pins.length > 0 && pins.filter(p => isRaised(mounds, p.x, p.y)).length * 2 > pins.length;
}

/** Copy of a ROM-format object list with the raised flag set from the mounds in the list (the type-3 flag follows the pins). */
export function withRaisedFlags(objects: readonly HoleObject[], pins: readonly XY[]): HoleObject[] {
  const mounds = objects.filter(o => o.type === 6);
  return objects.map(o => {
    if (o.type === 6) return o;
    const up = o.type === 3 ? pinsRaised(mounds, pins) : isRaised(mounds, o.x, o.y);
    const flags = up ? o.flags | RAISED_FLAG : o.flags & ~RAISED_FLAG;
    return flags === o.flags ? o : { ...o, flags };
  });
}
