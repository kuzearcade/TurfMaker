/**
 * Room the putting view needs around the green.
 *
 * The close-up puts the ball and the cup on screen as if the green object were always at the same spot, but it
 * scrolls the ground through the map's scroll limits (0x59870). With the green object too close to an edge of the
 * map the ground stops scrolling and the cup appears to jump to another place on the green. Every original green
 * has far more room than this.
 */
import type { Hole } from './types';
import { LIMITS, OBJECT_TYPE } from './limits';

const LEFT = 140, RIGHT = 232, TOP = 152, TOP_RAISED = 164, BOTTOM = 168, BORDER = 2;

/** Edges of the map that are too close to a green. */
export function crampedGreenEdges(h: Pick<Hole, 'width' | 'height' | 'objects'>): ('left' | 'right' | 'top' | 'bottom')[] {
  const out = new Set<'left' | 'right' | 'top' | 'bottom'>();
  for (const o of h.objects) {
    if (o.type !== OBJECT_TYPE.GREEN_MARKER) continue;
    if (o.x < LEFT) out.add('left');
    if (o.x > h.width * 16 - RIGHT) out.add('right');
    if (o.y < (o.flags & 8 ? TOP_RAISED : TOP)) out.add('top');
    if (o.y > h.height * 16 - BOTTOM) out.add('bottom');
  }
  return [...out];
}

/**
 * The hole with its map widened on the right until the green has room: the last column inside the border is
 * repeated, so nothing on the hole moves. Unchanged when there is room already or the wider map would not fit.
 */
export function withGreenRoom(h: Hole): Hole {
  if (h.width <= BORDER * 2 || !crampedGreenEdges(h).includes('right')) return h;
  const gx = Math.max(...h.objects.filter(o => o.type === OBJECT_TYPE.GREEN_MARKER).map(o => o.x));
  const width = Math.ceil((gx + RIGHT) / 16);
  if (gx >= h.width * 16 || width * h.height > LIMITS.maxCellsProven) return h;
  const map = new Uint16Array(width * h.height), cut = (h.width - BORDER) * h.height;
  map.set(h.map.subarray(0, cut));
  const last = h.map.slice(cut - h.height, cut);
  for (let x = h.width - BORDER; x < width - BORDER; x++) map.set(last, x * h.height);
  map.set(h.map.subarray(cut), (width - BORDER) * h.height);
  return { ...h, width, map };
}
