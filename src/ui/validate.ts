/** Built-in course checks shown in the validation panel. Extra rules come from Ports.validator. */
import type { Course, Hole } from '../core/model/course';
import type { P1Image } from '../core/rom/p1';
import { romSurfaceFn } from '../core/scene3d';
import { predictObjectCount, type ObjectCountPrediction } from '../core/scene3d/predict';
import type { Issue, CourseValidator } from './ports';
import { LIMITS } from './limits';
import { isRaised, shownAt } from '../core/course/height';
import { checkName } from './names';
import { UNITS_PER_CELL, cellIndex, inBounds } from './units';

/** Predicts a hole's exported object record count (core/scene3d/predict.ts with the ROM's surface data). */
export type ObjectCounter = (h: Hole) => ObjectCountPrediction;

/** An object counter backed by the user's ROM (game surface query for the 3D-view stamps). */
export function romObjectCounter(p1: P1Image): ObjectCounter {
  const surface = romSurfaceFn(p1);
  return h => predictObjectCount(h, surface);
}

/** The object-limit issue of one hole, counting the 3D-view stamps the export adds. */
export function objectLimitIssue(h: Hole, hole: number, counter?: ObjectCounter): Issue | undefined {
  if (!counter) return h.objects.length > LIMITS.maxObjects ? { severity: 'error', hole, message: h.objects.length + ' objects; the game has room for at most ' + LIMITS.maxObjects + ' per hole.' } : undefined;
  let p: ObjectCountPrediction;
  try { p = counter(h); } catch { return h.objects.length > LIMITS.maxObjects ? { severity: 'error', hole, message: h.objects.length + ' objects; the game has room for at most ' + LIMITS.maxObjects + ' per hole.' } : undefined; }
  if (p.count <= LIMITS.maxObjects) return undefined;
  const parts: string[] = [];
  if (p.byType.green) parts.push(p.byType.green + ' green');
  if (p.byType.bunker) parts.push(p.byType.bunker + (p.byType.bunker === 1 ? ' bunker' : ' bunkers'));
  if (p.byType.pond) parts.push(p.byType.pond + (p.byType.pond === 1 ? ' pond' : ' ponds'));
  const over = p.count - LIMITS.maxObjects;
  return { severity: 'error', hole, message: 'The exported hole would have ' + p.count + ' object records (' + p.kept + ' placed objects, tee, flag and mounds + '
    + p.stamps + ' 3D-view stamps' + (parts.length ? ': ' + parts.join(', ') : '') + (p.regenerated ? ', made from the painted green, bunker and pond areas' : '')
    + '); the game has room for ' + LIMITS.maxObjects + '. Remove ' + over + ' object' + (over === 1 ? '' : 's') + (p.regenerated && p.byType.bunker ? ' or merge/remove painted bunkers' : '') + '.' };
}

export interface ValidateOptions { objectCount?: ObjectCounter }

export function validateCourse(c: Course, extra?: CourseValidator, eraseWord = 0, vo: ValidateOptions = {}): Issue[] {
  const out: Issue[] = [];
  for (const f of ['shortName', 'label'] as const) for (const e of checkName(c.meta[f], f).errors) out.push({ severity: 'error', message: e });
  if (c.holes.length !== 18) out.push({ severity: 'error', message: 'A course needs 18 holes (has ' + c.holes.length + ').' });
  c.holes.forEach((h, hi) => {
    const hole = hi + 1;
    const W = h.width * UNITS_PER_CELL, H = h.height * UNITS_PER_CELL;
    const inMap = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
    if (h.width * h.height > LIMITS.maxCells) out.push({ severity: 'error', hole, message: 'Map is too big: ' + h.width + 'x' + h.height + ' cells (max ' + LIMITS.maxCells + ' cells).' });
    if (h.width * h.height <= LIMITS.maxCells && h.width * h.height > LIMITS.maxCellsProven) out.push({ severity: 'warning', hole, message: 'Map is bigger than any original hole (' + (h.width * h.height) + ' cells, originals up to ' + LIMITS.maxCellsProven + '); test it in the emulator.' });
    if (h.width > LIMITS.maxWidth || h.height > LIMITS.maxHeight) out.push({ severity: 'error', hole, message: 'Map width/height over the limit.' });
    if (h.par < 3 || h.par > 5) out.push({ severity: 'warning', hole, message: 'Par ' + h.par + ' is unusual (3-5 expected).' });
    let painted = false;
    for (let i = 0; i < h.terrain.length; i++) if (h.terrain[i] !== eraseWord) { painted = true; break; }
    if (!painted) out.push({ severity: 'warning', hole, message: 'No terrain painted yet.' });
    if (!inMap(h.tee.x, h.tee.y) || (h.tee.x === 0 && h.tee.y === 0)) out.push({ severity: 'error', hole, message: 'Place the tee.' });
    if (!h.pins.length) out.push({ severity: 'error', hole, message: 'Add at least one pin position.' });
    if (h.pins.length > LIMITS.maxPins) out.push({ severity: 'error', hole, message: 'Too many pin positions (' + h.pins.length + ', max ' + LIMITS.maxPins + ').' });
    h.pins.forEach(p => { if (!inMap(p.x, p.y)) out.push({ severity: 'error', hole, message: 'A pin is outside the map.', at: p }); });
    if (h.mounds.length > LIMITS.maxMounds) out.push({ severity: 'error', hole, message: 'Too many mounds (' + h.mounds.length + ', max ' + LIMITS.maxMounds + ').' });
    const lim = objectLimitIssue(h, hole, vo.objectCount); if (lim) out.push(lim);
    h.objects.forEach(o => { if (!inMap(o.x, o.y)) out.push({ severity: 'error', hole, message: 'An object is outside the map.', at: { x: o.x, y: o.y } }); });
    const b = LIMITS.borderUnits;
    const nearEdge = (p: { x: number; y: number }) => p.x < b || p.y < b || p.x >= W - b || p.y >= H - b;
    if (inMap(h.tee.x, h.tee.y) && nearEdge(h.tee)) out.push({ severity: 'warning', hole, message: 'The tee is inside the course border.', at: h.tee });
    const up = h.pins.filter(p => isRaised(h.mounds, p.x, p.y)).length;
    if (up && up < h.pins.length) out.push({ severity: 'warning', hole, message: up + ' of ' + h.pins.length + ' pins are on raised ground and the rest are not. The game has one height for all flags of a hole, so some flags show up to 3 yards off; move the mound or the pins.' });
    h.pins.map(p => shownAt(h.mounds, p)).forEach(p => {
      const cx = Math.floor(p.x / UNITS_PER_CELL), cy = Math.floor(p.y / UNITS_PER_CELL);
      if (inBounds(h, cx, cy) && h.terrain[cellIndex(h, cx, cy)] === eraseWord) out.push({ severity: 'warning', hole, message: 'A pin is on unpainted ground.', at: p });
    });
  });
  if (extra) {
    // with a counter, the object-limit check above (3D-view stamps included) replaces the plain count of the extra rules
    out.push(...extra.validate(c).filter(i => !(vo.objectCount && /^\d+ objects; at most \d+$/.test(i.message))));
  }
  return out;
}
