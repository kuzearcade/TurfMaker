import type { Hole } from './types';
import { crampedGreenEdges } from './green-room';

/** Engine limits that a hole must respect (see docs/format/course.md for the evidence). */
export const LIMITS = {
  /** Decoded map lives at RAM 0x1070A2. The largest original map is 57x195 = 11115 words; this is proven safe. */
  maxCellsProven: 11115,
  /**
   * No code references were found between the end of the largest map and the next variable (0x10D4A2), so up to
   * (0x10D4A2 - 0x1070A2) / 2 = 12800 words may fit. Unproven until checked in MAME; the editor should warn above maxCellsProven.
   */
  maxCellsTheoretical: 12800,
  /** Actor slot array at 0x102B84 has 45 entries, one per object record (a2 steps 4 per record). */
  maxObjects: 45,
  /** type-6 (height mound) point list at 0x10D4AE holds 2 points plus terminator; a 3rd would overwrite course_index. */
  maxMounds: 2,
  /** Cup grid at 0x10D840: the builder traps on the 51st entry. */
  maxCupGrid: 50,
  /** Ball is clamped 0x20 map units inside the border. */
  borderUnits: 0x20,
  unitsPerCell: 16,
  unitsPerYard: 4,
  pinCount: 8,
  /** Ranges seen in the 72 original holes (for templates and warnings). */
  observedWidth: [38, 70] as const,
  observedHeight: [54, 199] as const,
} as const;

/** Object types whose records must have non-decreasing y in list order (0x5A3E4 traps otherwise). */
export const Y_ORDERED_TYPES = new Set([4, 5, 0x0a, 0x0c]);

export const OBJECT_TYPE = {
  /** Placed near the green; flag_object_height is sampled at the first one. */
  GREEN_MARKER: 0,
  FLAG: 3,
  MOUND: 6,
  TEE: 7,
  ROCK_PILLAR: 0x0e,
} as const;

export interface HoleIssue { level: 'error' | 'warning'; code: string; message: string; }

export function validateHole(h: Hole, opts: DensityOptions = {}): HoleIssue[] {
  const out: HoleIssue[] = [];
  const err = (code: string, message: string) => out.push({ level: 'error', code, message });
  const warn = (code: string, message: string) => out.push({ level: 'warning', code, message });
  const cells = h.width * h.height;
  if (h.map.length !== cells) err('map-size', 'map has ' + h.map.length + ' cells, expected ' + cells);
  if (cells > LIMITS.maxCellsTheoretical) err('map-too-big', 'map has ' + cells + ' cells; the game has room for at most ' + LIMITS.maxCellsTheoretical);
  else if (cells > LIMITS.maxCellsProven) warn('map-big', 'map has ' + cells + ' cells, more than any original hole (' + LIMITS.maxCellsProven + ')');
  if (h.width < 4 || h.height < 4) err('map-small', 'map must be at least 4x4 cells');
  for (let i = 0; i < h.map.length; i++) if (h.map[i]! > 0x7fff) { err('map-value', 'terrain value above 0x7FFF at cell ' + i); break; }
  if (h.par < 3 || h.par > 5) warn('par', 'par ' + h.par + ' is unusual (originals use 3-5)');
  if (h.objects.length > LIMITS.maxObjects) err('objects', h.objects.length + ' objects; at most ' + LIMITS.maxObjects);
  if (h.objects[0]?.type !== OBJECT_TYPE.FLAG) err('flag-first', 'the first object must be the type-3 flag (the tee search skips record 0)');
  const tees = h.objects.filter(o => o.type === OBJECT_TYPE.TEE).length;
  if (tees !== 1) err('tee', 'a hole needs exactly one tee object, found ' + tees);
  if (!h.objects.some(o => o.type === OBJECT_TYPE.GREEN_MARKER)) warn('green-marker', 'no type-0 object; every original hole has one near the green');
  const mounds = h.objects.filter(o => o.type === OBJECT_TYPE.MOUND).length;
  if (mounds > LIMITS.maxMounds) err('mounds', mounds + ' height mounds; at most ' + LIMITS.maxMounds);
  let lastY = 0;
  for (const o of h.objects) {
    if (o.type > 0x7f) err('object-type', 'object type above 0x7F ends the list early');
    if (Y_ORDERED_TYPES.has(o.type)) {
      if (o.y < lastY) { err('y-order', 'objects of types 4/5/A/C must be in non-decreasing y order'); break; }
      lastY = o.y;
    }
  }
  const maxX = h.width * 16, maxY = h.height * 16;
  for (const o of h.objects.slice(1)) if (o.x >= maxX || o.y >= maxY) { err('object-bounds', 'object at ' + o.x + ',' + o.y + ' is outside the map'); break; }
  const cramped = crampedGreenEdges(h);
  if (cramped.length) warn('green-edge', 'the green is too close to the ' + cramped.join(' and ') + ' edge of the map; the hole will seem to jump to another spot in the putting view');
  if (h.pins.length !== LIMITS.pinCount) err('pins', 'need exactly 8 pin positions');
  for (const p of h.pins) if (p.x >= maxX || p.y >= maxY) { err('pin-bounds', 'pin outside the map'); break; }
  if (h.cupGrid.length > LIMITS.maxCupGrid) err('cup-grid', 'cup grid has ' + h.cupGrid.length + ' points; at most ' + LIMITS.maxCupGrid);
  if (h.cupGrid.some(c => c.x === 0)) err('cup-grid-zero', 'cup-grid x must not be 0');
  if (h.markers.some(m => m.a === 0xffff)) err('marker', 'marker value 0xFFFF is the list terminator');
  if (h.width >= 4 && h.height >= 4) out.push(...validateDensity(h, opts));
  return out;
}

/** Sort objects so the y-order rule holds while keeping the flag first; other types keep their relative order. */
export function normalizeObjectOrder(objs: Hole['objects']): Hole['objects'] {
  if (objs.length === 0) return objs;
  const [first, ...rest] = objs;
  const ordered = rest.filter(o => Y_ORDERED_TYPES.has(o.type)).sort((a, b) => a.y - b.y);
  let k = 0;
  const merged = rest.map(o => (Y_ORDERED_TYPES.has(o.type) ? ordered[k++]! : o));
  return [first!, ...merged];
}

// ---- object density ---------------------------------------------------------------------------
/**
 * Object density checks the record format alone can't express.
 *
 * Overlay limit: the course trees (types 4, 5 and 0xA) also enter a crown-and-shadow overlay list
 * with 20 slots per frame (count at 0x10ECE2); a 21st tree in view halts the game. Which records are
 * "in view" is decided by hole_object_in_view (0x2E34), read off the code:
 *   - focus point (fx, fy) = the scroll focus, clamped to x in [0xAC, width*16 - 0xD3] and
 *     y in [0xA0, height*16 - 0xA0] (map units);
 *   - window x in [fx - 0x8C, fx + 0xB4], y in [fy - 0x80, fy + 0x70];
 *   - a record at (x, y) (y + 12 when flag bit 3 is set; the flag uses the pin) is in view when the box
 *     [x - e, x + e] x [y - e, y + e] overlaps the window, e from a per-type extent table at 0x2CBA
 *     (0x28 for types 4 and 7, 0x3C for types 5, 0xA and 0xC, 0xE0 for 0xE, 0x14 for 9, 1 for 3).
 * The focus can be anywhere the ball can fly, so the check is conservative: it finds the focus point
 * (over the whole clamped range) that sees the most overlay trees. Custom objects (HoleObject.custom)
 * don't use the overlay (docs/format/custom-assets.md) and are not counted.
 * The focus is the ball (player record 0x107004: x at +4, y at +8). A MAME log of original Germany
 * hole 10 (ball position and the slot count every frame) matched this model on every frame.
 * Levels:
 *   - error: more than 20 trees stay in view while the focus moves DENSITY_MARGIN units in every
 *     direction (a MAME run of such a hole trapped, see docs/format/custom-assets.md);
 *   - warning: more than 20 only inside a thinner sliver. Original Germany hole 10 has one (21 trees
 *     when the ball is within about 2 units of x = 480, y 496..504, short of the green); it plays fine
 *     in practice, so this is only a warning;
 *   - with the canopy patch (src/core/patches/canopy-hook.ts, installed when an export mixes tree
 *     types) a full slot pool no longer halts the game (the extra trees get no canopy), so pass
 *     { canopyPatched: true } and both become warnings.
 *
 * 3D view: the behind-the-golfer view draws at most 13 trees (fewer when they are close); trees past
 * the cap are simply not drawn. This is cosmetic, so it is only a warning, and the count is an
 * approximation: tree records (types 4, 5, 0xA, 0xC and all custom objects) inside the view window
 * centred on the tee.
 */

export const OVERLAY_TYPES: ReadonlySet<number> = new Set([4, 5, 0x0a]);
export const OVERLAY_SLOTS = 20;
export const TEEVIEW_TREE_CAP = 13;
/** Focus tolerance (map units) for the overlay error, see the header. */
export const DENSITY_MARGIN = 8;
const TREE_LIKE = new Set([4, 5, 0x0a, 0x0c]);

/** hole_object_in_view constants (see the header). */
export const VIEW_WINDOW = {
  left: 0x8c, right: 0xb4, up: 0x80, down: 0x70,
  clampX0: 0xac, clampXEnd: 0xd3, clampY0: 0xa0, clampYEnd: 0xa0,
  extent: { 3: 1, 4: 0x28, 5: 0x3c, 7: 0x28, 9: 0x14, 0x0a: 0x3c, 0x0c: 0x3c, 0x0e: 0xe0 } as Record<number, number>,
  flagBit3Shift: 12,
} as const;

export interface DensityPeak { count: number; focusX: number; focusY: number; records: number[] }
export interface DensityReport { overlay: DensityPeak; /** peak with the window tolerance (the error test) */ overlayRobust: DensityPeak; teeView: { count: number; records: number[] }; issues: HoleIssue[] }

function focusRange(len: number, lo: number, hiFromEnd: number): [number, number] {
  const hi = len * 16 - hiFromEnd;
  return hi < lo ? [lo, lo] : [lo, hi];
}

interface Rect { x0: number; x1: number; y0: number; y1: number; rec: number }

/** Focus positions (inclusive rectangle) at which a record is in view. */
function viewRect(h: Hole, i: number): Rect | undefined {
  const o = h.objects[i]!;
  const e = VIEW_WINDOW.extent[o.type];
  if (e === undefined) return undefined;
  const x = o.x, y = o.y + (o.flags & 8 ? VIEW_WINDOW.flagBit3Shift : 0);
  // in view when  x - e <= fx + right  and  x + e >= fx - left  (same for y)
  return { x0: x - e - VIEW_WINDOW.right, x1: x + e + VIEW_WINDOW.left, y0: y - e - VIEW_WINDOW.down, y1: y + e + VIEW_WINDOW.up, rec: i };
}

/** Max number of rectangles covering one focus point inside the clamp box. */
function peak(rects: Rect[], fx: [number, number], fy: [number, number]): DensityPeak {
  let best: DensityPeak = { count: 0, focusX: fx[0], focusY: fy[0], records: [] };
  const clip = (v: number, r: [number, number]) => Math.max(r[0], Math.min(r[1], v));
  const xs = new Set([fx[0], ...rects.map(r => clip(r.x0, fx))]);
  const ys = new Set([fy[0], ...rects.map(r => clip(r.y0, fy))]);
  for (const px of xs) for (const py of ys) {
    const inside = rects.filter(r => r.x0 <= px && px <= r.x1 && r.y0 <= py && py <= r.y1);
    if (inside.length > best.count) best = { count: inside.length, focusX: px, focusY: py, records: inside.map(r => r.rec) };
  }
  return best;
}

export interface DensityOptions { /** the export installs the canopy patch (no halt when the 20 slots run out) */ canopyPatched?: boolean }

export function checkDensity(h: Hole, opts: DensityOptions = {}): DensityReport {
  const issues: HoleIssue[] = [];
  const fx = focusRange(h.width, VIEW_WINDOW.clampX0, VIEW_WINDOW.clampXEnd);
  const fy = focusRange(h.height, VIEW_WINDOW.clampY0, VIEW_WINDOW.clampYEnd);
  const overlayRects: Rect[] = [];
  h.objects.forEach((o, i) => {
    if (!OVERLAY_TYPES.has(o.type) || o.custom || (o.flags & 4)) return;
    const r = viewRect(h, i); if (r) overlayRects.push(r);
  });
  const overlay = peak(overlayRects, fx, fy);
  const M = DENSITY_MARGIN;
  const overlayRobust = peak(overlayRects.map(r => ({ ...r, x0: r.x0 + M, x1: r.x1 - M, y0: r.y0 + M, y1: r.y1 - M })).filter(r => r.x0 <= r.x1 && r.y0 <= r.y1), fx, fy);
  if (overlayRobust.count > OVERLAY_SLOTS)
    issues.push({ level: opts.canopyPatched ? 'warning' : 'error', code: 'tree-density', message: overlayRobust.count + ' trees can be on screen at once around map point ' + overlayRobust.focusX + ',' + overlayRobust.focusY + (opts.canopyPatched ? '; the trees past ' + OVERLAY_SLOTS + ' get no canopy' : '; the game halts with more than ' + OVERLAY_SLOTS + ' (spread them out or use fewer)') });
  else if (overlay.count > OVERLAY_SLOTS)
    issues.push({ level: 'warning', code: 'tree-density-edge', message: overlay.count + ' trees are on screen at once when the view is exactly at map point ' + overlay.focusX + ',' + overlay.focusY + '; the game halts with more than ' + OVERLAY_SLOTS + ' (an original hole has such a spot too)' });
  // 3D view at the tee: window centred on the tee (clamped like the game)
  const tee = h.objects.find(o => o.type === 7);
  const teeRecs: number[] = [];
  if (tee) {
    const px = Math.max(fx[0], Math.min(fx[1], tee.x)), py = Math.max(fy[0], Math.min(fy[1], tee.y));
    h.objects.forEach((o, i) => {
      if (!(TREE_LIKE.has(o.type) || o.custom) || (o.flags & 4)) return;
      const r = viewRect(h, i) ?? { x0: o.x - 0x28 - VIEW_WINDOW.right, x1: o.x + 0x28 + VIEW_WINDOW.left, y0: o.y - 0x28 - VIEW_WINDOW.down, y1: o.y + 0x28 + VIEW_WINDOW.up, rec: i };
      if (r.x0 <= px && px <= r.x1 && r.y0 <= py && py <= r.y1) teeRecs.push(i);
    });
    if (teeRecs.length > TEEVIEW_TREE_CAP)
      issues.push({ level: 'warning', code: 'teeview-trees', message: teeRecs.length + ' trees near the tee; the view behind the golfer draws at most ' + TEEVIEW_TREE_CAP + ', the rest are not shown there' });
  }
  return { overlay, overlayRobust, teeView: { count: teeRecs.length, records: teeRecs }, issues };
}

/** Issues only (for validateHole-style callers). */
export function validateDensity(h: Hole, opts: DensityOptions = {}): HoleIssue[] { return checkDensity(h, opts).issues; }
