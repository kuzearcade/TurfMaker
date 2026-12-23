/**
 * Per-slot / per-hole round theme patch (our own code).
 *
 * The game picks the backdrop band (sky/horizon scenery, table 0x612B4), the golfer-scene palettes and
 * frames (0x6790C / 0x679AC / 0x67A66), the shot-result pose backdrops (0x7BA5C / 0x7BA8A) and two raster
 * settings for the backdrop (course 3 timing at 0x637B4, courses 2-3 scroll at 0x63D2A) by reading
 * course_index (0x10D4B8). The patch replaces each of those reads with a call to a small routine that
 * returns a "theme course" from a 4 x 32 byte table indexed by (slot, hole number), so every slot and
 * every hole can use any course's scenery. Music (0x58862, per-course sound command, sent every shot)
 * uses a second table the same way.
 *
 * Sites are described by the instruction the game has there, re-encoded with our encoder, and are
 * checked before anything is written.
 */
import type { P1Image } from '../rom/p1';
import {
  CodeBuf, type Dn, moveWAbsToD, andiW, lslW, orW, leaAbsA0, moveBIdxA0, movemPush, movemPop, pushL, cmpiW,
  bsrW, rts, NOP, jsrAbs, maskOf,
} from './m68k';

export const COURSE_INDEX = 0x10d4b8;
export const HOLE_NUMBER = 0x10d4bc;
export const THEME_TABLE_SIZE = 4 * 32;

/** Reads of course_index that select round scenery: replaced by "load visual theme into Dn". */
export const VISUAL_LOAD_SITES: readonly { addr: number; reg: Dn; what: string }[] = [
  { addr: 0x63f38, reg: 2, what: 'backdrop band (0x612B4: cell map + palette stream)' },
  { addr: 0x678f8, reg: 0, what: 'golfer scene palette (0x6790C)' },
  { addr: 0x679e2, reg: 0, what: 'golfer scene pose/palette tables (0x679AC)' },
  { addr: 0x67a40, reg: 0, what: 'golfer scene follower frames (0x67A66)' },
  { addr: 0x7b5a2, reg: 5, what: 'shot-result pose backdrop (0x7BA5C / 0x7BA8A)' },
];
/** cmpi.w #k,course_index sites in the backdrop raster code: replaced by "compare visual theme with k". */
export const VISUAL_CMP_SITES: readonly { addr: number; k: number; what: string }[] = [
  { addr: 0x637b4, k: 3, what: 'backdrop raster timing for the seaside backdrop' },
  { addr: 0x63d2a, k: 2, what: 'backdrop scroll offset used by backdrops 2-3' },
];
export const MUSIC_LOAD_SITES: readonly { addr: number; reg: Dn; what: string }[] = [
  { addr: 0x58862, reg: 0, what: 'per-course sound command (0x58876), sent at every shot setup' },
];

function expectBytes(p1: P1Image, addr: number, want: Uint8Array, what: string): void {
  const got = p1.slice(addr, want.length);
  for (let i = 0; i < want.length; i++) if (got[i] !== want[i])
    throw new Error('patch site 0x' + addr.toString(16) + ' (' + what + ') does not hold the expected instruction; is this the original 200- ROM?');
}
const enc = (f: (c: CodeBuf) => void, base = 0) => { const c = new CodeBuf(base); f(c); return c.bytes(); };
const moveCourseTo = (n: Dn) => enc(c => moveWAbsToD(c, COURSE_INDEX, n));
const cmpiCourse = (k: number) => enc(c => c.w(0x0c79, k).l(COURSE_INDEX)); // cmpi.w #k,abs.l

/** Check that the ROM holds the instructions the patch expects (throws otherwise). */
export function checkThemeSites(p1: P1Image, music: boolean): void {
  for (const s of VISUAL_LOAD_SITES) expectBytes(p1, s.addr, moveCourseTo(s.reg), s.what);
  for (const s of VISUAL_CMP_SITES) expectBytes(p1, s.addr, cmpiCourse(s.k), s.what);
  if (music) for (const s of MUSIC_LOAD_SITES) expectBytes(p1, s.addr, moveCourseTo(s.reg), s.what);
}

/**
 * Routine: Dn.w(low) = table[(course_index & 3) * 32 + (hole_number & 31)] & 3.
 * Only the low word of Dn changes (like the move.w it replaces); d3/a0 are preserved.
 */
function emitLoad(c: CodeBuf, n: Dn, table: number): void {
  const save = n === 3 ? maskOf('d4', 'a0') : maskOf('d3', 'a0');
  const t: Dn = n === 3 ? 4 : 3;
  movemPush(c, save);
  moveWAbsToD(c, COURSE_INDEX, n);
  andiW(c, 3, n);
  lslW(c, 5, n);
  moveWAbsToD(c, HOLE_NUMBER, t);
  andiW(c, 0x1f, t);
  orW(c, t, n);
  leaAbsA0(c, table);
  moveBIdxA0(c, n);
  andiW(c, 3, n);
  movemPop(c, save);
  rts(c);
}

export interface ThemeCode {
  /** bytes to place at base (routines + tables) */
  bytes: Uint8Array;
  /** site patches: addr -> replacement bytes (same length as the original instruction) */
  sites: { addr: number; bytes: Uint8Array; what: string }[];
}

/**
 * Build the routines and tables at `base`. visual/music: 4 x 32 theme bytes (index slot*32 + hole);
 * pass music undefined to leave the music reads alone.
 */
export function buildThemeCode(base: number, visual: Uint8Array, music?: Uint8Array): ThemeCode {
  if (visual.length !== THEME_TABLE_SIZE || (music && music.length !== THEME_TABLE_SIZE)) throw new Error('theme tables must be 128 bytes');
  if (base & 1) throw new Error('theme code must be word aligned');
  // layout: tables first (fixed size), then routines
  const visualTable = base, musicTable = base + THEME_TABLE_SIZE;
  const code = new CodeBuf(base + 2 * THEME_TABLE_SIZE);
  const loadAt = new Map<string, number>();
  const regs = new Set<Dn>([...VISUAL_LOAD_SITES.map(s => s.reg), 0]);
  for (const r of regs) { loadAt.set('v' + r, code.pc); emitLoad(code, r, visualTable); }
  const cmpAt = new Map<number, number>();
  for (const s of VISUAL_CMP_SITES) {
    cmpAt.set(s.addr, code.pc);
    pushL(code, 0);                // save d0 (long)
    bsrW(code, loadAt.get('v0')!);
    cmpiW(code, s.k, 0);           // flags as the original cmpi.w #k,course_index
    movemPop(code, maskOf('d0'));  // restore d0 without touching the flags
    rts(code);
  }
  if (music) for (const s of MUSIC_LOAD_SITES) { if (!loadAt.has('m' + s.reg)) { loadAt.set('m' + s.reg, code.pc); emitLoad(code, s.reg, musicTable); } }
  const bytes = new Uint8Array(2 * THEME_TABLE_SIZE + code.words.length * 2);
  bytes.set(visual, 0);
  bytes.set(music ?? new Uint8Array(THEME_TABLE_SIZE), THEME_TABLE_SIZE);
  bytes.set(code.bytes(), 2 * THEME_TABLE_SIZE);
  const sites: ThemeCode['sites'] = [];
  const jsr6 = (a: number) => enc(c => c.w(...jsrAbs(a)));
  for (const s of VISUAL_LOAD_SITES) sites.push({ addr: s.addr, bytes: jsr6(loadAt.get('v' + s.reg)!), what: s.what });
  for (const s of VISUAL_CMP_SITES) sites.push({ addr: s.addr, bytes: enc(c => c.w(...jsrAbs(cmpAt.get(s.addr)!), NOP)), what: s.what });
  if (music) for (const s of MUSIC_LOAD_SITES) sites.push({ addr: s.addr, bytes: jsr6(loadAt.get('m' + s.reg)!), what: s.what });
  return { bytes, sites };
}

/** Size buildThemeCode will need (for allocation). */
export function themeCodeSize(music: boolean): number {
  return buildThemeCode(0, new Uint8Array(THEME_TABLE_SIZE), music ? new Uint8Array(THEME_TABLE_SIZE) : undefined).bytes.length;
}

/** Identity table: every (slot, hole) uses the slot's own course. */
export function identityThemeTable(): Uint8Array {
  const t = new Uint8Array(THEME_TABLE_SIZE);
  for (let s = 0; s < 4; s++) t.fill(s, s * 32, s * 32 + 32);
  return t;
}
