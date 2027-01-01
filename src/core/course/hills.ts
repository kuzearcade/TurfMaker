/**
 * The shaded ring that makes a hill visible from overhead.
 *
 * A type-6 mound only changes the height of the ground; it draws nothing. In the original holes every mound has a
 * ring of shaded ground around it (lit on the upper right, dark on the lower left), 128 to 160 units from
 * its centre, made of plain terrain cells: one family of terrain ids per surface (fairway, rough, out of bounds),
 * with the same low byte at the same place of the ring. The ring is read from the original holes of the user's ROM,
 * so nothing of it is stored here. The editor map and the export lay it around every mound that has none.
 */
import type { P1Image } from '../rom/p1';
import { readAllCourses } from './directory';
import type { XY } from './height';

/** Terrain id families of the ring by surface: fairway, rough, out of bounds. */
const RING_PAGES: Readonly<Record<number, number>> = { 0: 0xd00, 1: 0xe00, 5: 0xf00 };
/** placeholder of a custom texture (src/core/customassets/terrain.ts) */
const isCustomWord = (w: number): boolean => (w & 0xc000) === 0x8000;
const isRingWord = (id: number): boolean => id >= 0xd00 && id < 0x1000;
const BORDER = 2, REACH = 12, EDGE_RADIUS = 0xa0;

export interface HillRing {
  /** cells of the ring: offset from the mound in cells, low byte of the terrain id */
  cells: readonly { dx: number; dy: number; low: number }[];
}

const cache = new WeakMap<P1Image, HillRing>();

/** The ring as the original holes draw it; p1 must be the unmodified program ROM. No cells when it has no hills. */
export function readHillRing(p1: P1Image): HillRing {
  let ring = cache.get(p1);
  if (ring) return ring;
  const seen = new Map<string, Map<number, number>>();
  for (const c of readAllCourses(p1)) for (const h of c.holes) for (const m of h.objects) {
    if (m.type !== 6 || (m.x & 15) || (m.y & 15)) continue;
    for (let dy = -REACH; dy < REACH; dy++) for (let dx = -REACH; dx < REACH; dx++) {
      const x = (m.x >> 4) + dx, y = (m.y >> 4) + dy;
      if (x < BORDER || y < BORDER || x >= h.width - BORDER || y >= h.height - BORDER) continue;
      const id = h.map[x * h.height + y]! & 0x1fff;
      if (!isRingWord(id)) continue;
      const k = dx + ',' + dy, n = seen.get(k) ?? new Map<number, number>();
      n.set(id & 0xff, (n.get(id & 0xff) ?? 0) + 1); seen.set(k, n);
    }
  }
  ring = { cells: [...seen].map(([k, n]) => {
    const [dx, dy] = k.split(',').map(Number) as [number, number];
    return { dx, dy, low: [...n].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0] };
  }) };
  cache.set(p1, ring);
  return ring;
}

/** Every terrain id the ring can use (custom textures must not take them). */
export function hillRingIds(ring: HillRing): number[] {
  return Object.values(RING_PAGES).flatMap(page => ring.cells.map(c => page | c.low));
}

/** The one surface a ring cell takes over from the ground below; undefined = leave the cell alone. */
function ringSurface(word: number, surface: (word: number, sx: number, sy: number) => number): number | undefined {
  const n = new Map<number, number>();
  for (let y = 2; y < 16; y += 4) for (let x = 2; x < 16; x += 4) {
    const s = surface(word, x, y);
    if (RING_PAGES[s] === undefined) return undefined;
    n.set(s, (n.get(s) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1])[0]![0];
}

/**
 * Terrain (row-major) with the ring laid around each mound. Only fairway, rough and out of bounds have ring cells in
 * the game: bunkers, water, greens, heavy rough, paths and custom textures stay as they are, and so do cells that
 * already belong to a ring, so the original holes come back unchanged. Returns the input when nothing changes.
 */
export function withHillRings(terrain: Uint16Array, width: number, height: number, mounds: readonly XY[], ring: HillRing,
  surface: (word: number, sx: number, sy: number) => number): Uint16Array {
  let out: Uint16Array | undefined;
  const list = mounds.slice(0, 2);
  list.forEach((m, i) => {
    const cx = Math.round(m.x / 16), cy = Math.round(m.y / 16), other = list[1 - i];
    for (const c of ring.cells) {
      const x = cx + c.dx, y = cy + c.dy;
      if (x < BORDER || y < BORDER || x >= width - BORDER || y >= height - BORDER) continue;
      // two hills that run into each other share one outline
      if (other && Math.hypot(other.x - (x * 16 + 8), other.y - (y * 16 + 8)) < EDGE_RADIUS) continue;
      const k = y * width + x, w = terrain[k]!;
      if (w === 0 || isCustomWord(w) || isRingWord(w & 0x1fff)) continue;
      const s = ringSurface(w, surface);
      if (s === undefined) continue;
      out ??= terrain.slice();
      out[k] = (w & 0x2000) | RING_PAGES[s]! | c.low;
    }
  });
  return out ?? terrain;
}
