import type { P1Image } from '../rom/p1';
import type { CourseTableEntry, Hole, HoleLayout } from './types';
import { parseHole } from './hole';

/** Course directory: 4 longs, one per course slot, each pointing at that course's table. */
export const COURSE_DIRECTORY = 0x57b44;
export const COURSE_COUNT = 4;
export const HOLES_PER_COURSE = 18;
/** Entries per course table: entry 0 plus holes 1..18. */
export const COURSE_TABLE_ENTRIES = 19;
export const COURSE_TABLE_ENTRY_SIZE = 0x18;

/** Slot index -> names used by the game (memory-card country names and best-score course names). */
export const COURSE_SLOTS = [
  { index: 0, country: 'USA', courseName: 'G.CANYON' },
  { index: 1, country: 'GERMANY', courseName: 'WOODY' },
  { index: 2, country: 'JAPAN', courseName: 'FUJIYAMA' },
  { index: 3, country: 'AUSTRALIA', courseName: 'SEASIDE' },
] as const;

export function courseTableAddr(p1: P1Image, course: number): number {
  if (course < 0 || course >= COURSE_COUNT) throw new RangeError('course index 0..3');
  return p1.u32(COURSE_DIRECTORY + 4 * course);
}

export function readCourseEntry(p1: P1Image, course: number, index: number): CourseTableEntry {
  if (index < 0 || index >= COURSE_TABLE_ENTRIES) throw new RangeError('entry index 0..18');
  const e = courseTableAddr(p1, course) + COURSE_TABLE_ENTRY_SIZE * index;
  return {
    holePtr: p1.u32(e), frameA: p1.u32(e + 4), ax: p1.u16(e + 8), ay: p1.u16(e + 0x0a),
    frameB: p1.u32(e + 0x0c), bx: p1.u16(e + 0x10), by: p1.u16(e + 0x12), cx: p1.u16(e + 0x14), cy: p1.u16(e + 0x16),
  };
}

export function writeCourseEntry(p1: P1Image, course: number, index: number, entry: CourseTableEntry): void {
  const e = courseTableAddr(p1, course) + COURSE_TABLE_ENTRY_SIZE * index;
  p1.w32(e, entry.holePtr); p1.w32(e + 4, entry.frameA); p1.w16(e + 8, entry.ax); p1.w16(e + 0x0a, entry.ay);
  p1.w32(e + 0x0c, entry.frameB); p1.w16(e + 0x10, entry.bx); p1.w16(e + 0x12, entry.by); p1.w16(e + 0x14, entry.cx); p1.w16(e + 0x16, entry.cy);
}

/** Point hole n (1..18) of a course at a block; hole 1 also updates entry 0, as the original tables do. */
export function setHolePointer(p1: P1Image, course: number, hole: number, addr: number): void {
  if (hole < 1 || hole > HOLES_PER_COURSE) throw new RangeError('hole 1..18');
  const base = courseTableAddr(p1, course);
  p1.w32(base + COURSE_TABLE_ENTRY_SIZE * hole, addr);
  if (hole === 1) p1.w32(base, addr);
}

export interface CourseData {
  course: number;
  tableAddr: number;
  entries: CourseTableEntry[];
  /** holes[0] is hole 1. */
  holes: Hole[];
  layouts: HoleLayout[];
  /** Smallest start and largest end over the 18 blocks (the course's span in ROM). */
  span: { start: number; end: number };
}

export function readCourse(p1: P1Image, course: number): CourseData {
  const tableAddr = courseTableAddr(p1, course);
  const entries: CourseTableEntry[] = [];
  for (let i = 0; i < COURSE_TABLE_ENTRIES; i++) entries.push(readCourseEntry(p1, course, i));
  const holes: Hole[] = []; const layouts: HoleLayout[] = [];
  for (let h = 1; h <= HOLES_PER_COURSE; h++) {
    const { hole, layout } = parseHole(p1, entries[h]!.holePtr);
    holes.push(hole); layouts.push(layout);
  }
  const span = { start: Math.min(...layouts.map(l => l.start)), end: Math.max(...layouts.map(l => l.end)) };
  return { course, tableAddr, entries, holes, layouts, span };
}

export function readAllCourses(p1: P1Image): CourseData[] {
  return [0, 1, 2, 3].map(c => readCourse(p1, c));
}
