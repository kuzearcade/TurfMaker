import type { P1Image } from '../rom/p1';

/**
 * Small fixed-size tables keyed by course and/or hole. They are reached PC-relative from code, so they cannot
 * move or grow; writers must stay within each table's capacity.
 */

/** Hole band (sunken water crossing) table 0x5A1DC: {u32 key = course<<16 | hole, u16 yLo, u16 yHi}, ended by a negative long. */
export const HOLE_BAND_TABLE = 0x5a1dc;
/** Records that fit before the terminator (6 in the original, 52 bytes total including the 4-byte terminator). */
export const HOLE_BAND_CAPACITY = 6;
export interface HoleBand { course: number; hole: number; yLo: number; yHi: number; }

export function readHoleBands(p1: P1Image): HoleBand[] {
  const out: HoleBand[] = [];
  for (let a = HOLE_BAND_TABLE; ; a += 8) {
    const key = p1.u32(a);
    if (key & 0x80000000) break;
    out.push({ course: key >>> 16, hole: key & 0xffff, yLo: p1.u16(a + 4), yHi: p1.u16(a + 6) });
    if (out.length > HOLE_BAND_CAPACITY) throw new Error('hole band table overflows its capacity');
  }
  return out;
}
export function writeHoleBands(p1: P1Image, bands: HoleBand[]): void {
  if (bands.length > HOLE_BAND_CAPACITY) throw new RangeError('at most ' + HOLE_BAND_CAPACITY + ' hole bands');
  let a = HOLE_BAND_TABLE;
  for (const b of bands) { p1.w32(a, ((b.course & 0xffff) << 16 | (b.hole & 0xffff)) >>> 0); p1.w16(a + 4, b.yLo); p1.w16(a + 6, b.yHi); a += 8; }
  p1.w32(a, 0xffffffff); a += 4;
  // Fill the unused capacity with terminators so stale records can never be reached.
  while (a < HOLE_BAND_TABLE + HOLE_BAND_CAPACITY * 8 + 4) { p1.w16(a, 0xffff); a += 2; }
}

/** Cliff/hole-map records 0x614E4: {u16 key = course<<8 | hole, u32 cell-stamp list, u32 palette stream}, ended by a negative word. */
export const CLIFF_TABLE = 0x614e4;
export const CLIFF_CAPACITY = 6;
export interface CliffRecord { course: number; hole: number; stampList: number; paletteStream: number; }
export function readCliffRecords(p1: P1Image): CliffRecord[] {
  const out: CliffRecord[] = [];
  for (let a = CLIFF_TABLE; ; a += 10) {
    const key = p1.u16(a);
    if (key & 0x8000) break;
    out.push({ course: key >> 8, hole: key & 0xff, stampList: p1.u32(a + 2), paletteStream: p1.u32(a + 6) });
    if (out.length > CLIFF_CAPACITY) throw new Error('cliff table overflows');
  }
  return out;
}
export function writeCliffRecords(p1: P1Image, recs: CliffRecord[]): void {
  if (recs.length > CLIFF_CAPACITY) throw new RangeError('at most ' + CLIFF_CAPACITY + ' cliff records');
  let a = CLIFF_TABLE;
  for (const r of recs) { p1.w16(a, (r.course & 0x7f) << 8 | (r.hole & 0xff)); p1.w32(a + 2, r.stampList); p1.w32(a + 6, r.paletteStream); a += 10; }
  p1.w16(a, 0xffff);
}

/** Waterfall sound keys 0x61522: u16 course<<8 | hole, ended by a negative word. Capacity 3 (the terminator sits at 0x61528). */
export const WATERFALL_TABLE = 0x61522;
export const WATERFALL_CAPACITY = 3;
export interface CourseHole { course: number; hole: number; }
export function readWaterfallHoles(p1: P1Image): CourseHole[] {
  const out: CourseHole[] = [];
  for (let a = WATERFALL_TABLE; ; a += 2) {
    const k = p1.u16(a);
    if (k & 0x8000) break;
    out.push({ course: k >> 8, hole: k & 0xff });
    if (out.length > WATERFALL_CAPACITY) throw new Error('waterfall table overflows');
  }
  return out;
}
export function writeWaterfallHoles(p1: P1Image, list: CourseHole[]): void {
  if (list.length > WATERFALL_CAPACITY) throw new RangeError('at most ' + WATERFALL_CAPACITY + ' waterfall holes');
  let a = WATERFALL_TABLE;
  for (const h of list) { p1.w16(a, (h.course & 0x7f) << 8 | (h.hole & 0xff)); a += 2; }
  for (; a <= WATERFALL_TABLE + 2 * WATERFALL_CAPACITY; a += 2) p1.w16(a, 0xffff);
}

/**
 * Contest holes. 0x5AB1E: 4 generic 8-byte selection masks (not course specific).
 * 0x5AB3E: per course 4 signed bytes: +n = longest-drive contest on hole n, -n = nearest-pin contest on hole n.
 */
export const CONTEST_MASKS = 0x5ab1e;
export const CONTEST_HOLES = 0x5ab3e;
export function readContestHoles(p1: P1Image, course: number): number[] {
  return [0, 1, 2, 3].map(i => p1.s8(CONTEST_HOLES + 4 * course + i));
}
export function writeContestHoles(p1: P1Image, course: number, holes: number[]): void {
  if (holes.length !== 4) throw new RangeError('exactly 4 contest hole bytes');
  holes.forEach((h, i) => {
    if (h < -18 || h > 18) throw new RangeError('contest hole must be -18..18 (0 = none)');
    p1.w8(CONTEST_HOLES + 4 * course + i, h & 0xff);
  });
}

/** Wind on/off table 0x5A306: 16 bytes indexed by rnd(0..7)+rnd(0..7)+difficulty. Generic, not per course; holes 1-3 never get wind. */
export const WIND_TABLE = 0x5a306;
export function readWindTable(p1: P1Image): number[] { return Array.from({ length: 16 }, (_, i) => p1.u8(WIND_TABLE + i)); }

/** Pin choice table 0x5A390: 16 bytes indexed like the wind table, value = pin pair 0..7 (8+ traps). Generic. */
export const PIN_CHOICE_TABLE = 0x5a390;
export function readPinChoiceTable(p1: P1Image): number[] { return Array.from({ length: 16 }, (_, i) => p1.u8(PIN_CHOICE_TABLE + i)); }

/** Per-course tree/obstacle object type, 4 words at 0x5A194 (copied to RAM 0x10D4C0 by hole_load). */
export const COURSE_OBSTACLE_TYPE_TABLE = 0x5a194;
export function readCourseObstacleType(p1: P1Image, course: number): number { return p1.u16(COURSE_OBSTACLE_TYPE_TABLE + 2 * course); }
export function writeCourseObstacleType(p1: P1Image, course: number, type: number): void { p1.w16(COURSE_OBSTACLE_TYPE_TABLE + 2 * course, type); }

/** Attract demo rounds 0xF2EA: 5 x {u16 course, u16 hole}; tee positions 0xF2D6: 5 x {u16 x, u16 y}; golfers 0xF2D0: 6 bytes. */
export const DEMO_ROUNDS = 0xf2ea;
export const DEMO_TEES = 0xf2d6;
export const DEMO_COUNT = 5;
export interface DemoRound { course: number; hole: number; }
export function readDemoRounds(p1: P1Image): DemoRound[] {
  return Array.from({ length: DEMO_COUNT }, (_, i) => ({ course: p1.u16(DEMO_ROUNDS + 4 * i), hole: p1.u16(DEMO_ROUNDS + 4 * i + 2) }));
}
export function writeDemoRounds(p1: P1Image, rounds: DemoRound[]): void {
  if (rounds.length !== DEMO_COUNT) throw new RangeError('exactly 5 demo rounds');
  rounds.forEach((r, i) => { p1.w16(DEMO_ROUNDS + 4 * i, r.course); p1.w16(DEMO_ROUNDS + 4 * i + 2, r.hole); });
}
