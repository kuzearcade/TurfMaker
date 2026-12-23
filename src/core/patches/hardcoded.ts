/**
 * Hole-specific behaviour hard-coded in the game program, made to follow the holes (our own code).
 * See docs/format/hardcoded.md for the full audit.
 *
 * 1. Hole flags (one 128-byte table, index slot * 32 + hole):
 *    bit 0 WIND_ALT  - the wind indicator is drawn at its alternative position. Originally a list of
 *                      (course << 8 | hole) keys at 0x55622 scanned by 0x555EA (14 holes).
 *    bit 1 DISTANCE  - the special distance-marker setup of 0x61C08. Originally two compare
 *                      immediates (course 0 hole 12 and course 3 hole 3).
 *    Sites: 0x555EA (28 bytes: key build + list scan) -> jsr wind / bcc.w 0x5561C / bra.s 0x55606;
 *           0x61C08 (6 bytes) -> jmp distance. The distance routine rebuilds d0 = course << 8 | hole as the
 *           original did, tests the flag, and continues at 0x61C2A or returns with carry clear.
 * 2. Hole intro voices: table 0x7A280, 72 rows x 3 sound words (hole number, yardage, par) by
 *    course * 18 + hole - 1, played by 0x78F4E. A word of 0 is made silent by a small hook on the
 *    three play calls (0x78F76, 0x78FA8, 0x78FD6: jsr 0x804DE -> jsr voice).
 * 3. Hole-picture x offsets: records {course << 8 | hole, s16 dx} from 0x7A86C (72 rows, -1 ends),
 *    added to the hole picture's x by 0x799EA. Helpers only; the hole pictures belong to the identity code.
 */
import type { P1Image } from '../rom/p1';
import { Asm, D, A, abs, idx } from './asm';

export const COURSE_INDEX = 0x10d4b8;
export const HOLE_NUMBER = 0x10d4bc;
export const HOLE_FLAG_WIND_ALT = 1;
export const HOLE_FLAG_DISTANCE = 2;
export const HOLE_FLAGS_SIZE = 128;
export const flagIndex = (slot: number, hole: number) => slot * 32 + hole;
/**
 * The 14 original WIND_ALT holes are exactly the holes whose map is at least 160 cells tall: their
 * top-right hole strip (fixed scale, 20 map units per pixel) reaches down to the wind indicator's
 * usual spot, so it moves aside. Custom holes use the same rule.
 */
export const WIND_ALT_MIN_ROWS = 160;
export const windAltForHeight = (rows: number) => rows >= WIND_ALT_MIN_ROWS;

export const WIND_SITE = 0x555ea, WIND_KEYS = 0x55622, WIND_KEY_CAPACITY = 14;
export const DISTANCE_SITE = 0x61c08, DISTANCE_CONT = 0x61c2a;
const WIND_FOUND = 0x55606, WIND_NOT_FOUND = 0x5561c;

const WIND_ORIG = [0x3039, 0x0010, 0xd4b8, 0xe148, 0xd079, 0x0010, 0xd4bc, 0x41fa, 0x0028, 0x3218, 0x6700, 0x001c, 0xb240, 0x66f6];
const DIST_ORIG = [0x3039, 0x0010, 0xd4b8, 0xe148, 0x1039, 0x0010, 0xd4bd, 0x0c40, -1, 0x6700, 0x000e, 0x0c40, -1, 0x6700, 0x0006, 0xc040, 0x4e75, 0x4eba];

function checkWords(p1: P1Image, addr: number, words: number[], what: string): void {
  words.forEach((w, i) => { if (w >= 0 && p1.u16(addr + 2 * i) !== w) throw new Error(what + ' at 0x' + addr.toString(16) + ' does not hold the expected instructions; is this the original 200- ROM?'); });
}
export function checkHoleFlagSites(p1: P1Image): void {
  checkWords(p1, WIND_SITE, WIND_ORIG, 'wind indicator placement');
  checkWords(p1, DISTANCE_SITE, DIST_ORIG, 'distance-marker special case');
}

/** The hole flags of the original ROM (read from the key list and the two compare immediates). */
export function originalHoleFlags(p1: P1Image): Uint8Array {
  const t = new Uint8Array(HOLE_FLAGS_SIZE);
  for (let a = WIND_KEYS; a < WIND_KEYS + 2 * (WIND_KEY_CAPACITY + 1); a += 2) {
    const k = p1.u16(a); if (k === 0) break;
    const c = k >> 8, h = k & 0xff; if (c < 4 && h < 32) t[flagIndex(c, h)]! |= HOLE_FLAG_WIND_ALT;
  }
  for (const a of [DISTANCE_SITE + 16, DISTANCE_SITE + 24]) {
    const k = p1.u16(a); const c = k >> 8, h = k & 0xff; if (c < 4 && h < 32) t[flagIndex(c, h)]! |= HOLE_FLAG_DISTANCE;
  }
  return t;
}

/** Hole flags of one original (course, hole). */
export function originalHoleFlag(p1: P1Image, course: number, hole: number): number { return originalHoleFlags(p1)[flagIndex(course, hole)]!; }

const putIndex = (a: Asm, dn: number) => {
  a.move('w', abs(COURSE_INDEX), D(dn)).lslw(5, dn).add('w', abs(HOLE_NUMBER), dn);
};

/** Table + two routines. Layout: table at base (128 bytes), then the code. */
export function buildHoleFlagsCode(base: number, table: Uint8Array): { bytes: Uint8Array; sites: { addr: number; bytes: Uint8Array; what: string }[] } {
  if (table.length !== HOLE_FLAGS_SIZE) throw new Error('hole flag table must be 128 bytes');
  const a = new Asm(base);
  a.b(...table);
  // wind: carry set = alternative position. Clobbers d0, d1, a0 like the original scan (a1 is kept).
  a.label('wind');
  putIndex(a, 0);
  a.lea(abs(base), 0);
  a.btsti(0, idx(0, 0, 0)).bcc('eq', 'wNo');
  a.orToCcr(1).rts();
  a.label('wNo');
  a.andi('w', 0xffff, D(0)); // clears carry (d0 unchanged)
  a.rts();
  // distance: replaces the key build/compare of 0x61C08 (jumped to; the caller's return address is on the stack)
  a.label('distance');
  a.move('w', abs(COURSE_INDEX), D(0)).lslw(8, 0).move('b', abs(HOLE_NUMBER + 1), D(0));
  a.push((1 << 1) | (1 << 8));
  putIndex(a, 1);
  a.lea(abs(base), 0);
  a.btsti(1, idx(0, 0, 1));
  a.pop((1 << 1) | (1 << 8));
  a.bcc('eq', 'dNo');
  a.jmp(DISTANCE_CONT);
  a.label('dNo');
  a.w(0xc040); // and.w d0,d0: clears carry, as the original
  a.rts();
  const { bytes, labels } = a.assemble();
  void A;
  const wind = labels.get('wind')!, distance = labels.get('distance')!;
  const site1 = new Uint8Array(12);
  site1.set([0x4e, 0xb9, wind >>> 24, (wind >>> 16) & 0xff, (wind >>> 8) & 0xff, wind & 0xff]);
  const bccAt = WIND_SITE + 6, d1 = WIND_NOT_FOUND - (bccAt + 2);
  site1.set([0x64, 0x00, (d1 >> 8) & 0xff, d1 & 0xff], 6);          // bcc.w not found
  const braAt = WIND_SITE + 10, d2 = WIND_FOUND - (braAt + 2);
  site1.set([0x60, d2 & 0xff], 10);                                 // bra.s found
  const site2 = new Uint8Array([0x4e, 0xf9, distance >>> 24, (distance >>> 16) & 0xff, (distance >>> 8) & 0xff, distance & 0xff]);
  return { bytes, sites: [{ addr: WIND_SITE, bytes: site1, what: 'wind indicator placement' }, { addr: DISTANCE_SITE, bytes: site2, what: 'distance-marker special case' }] };
}
export function holeFlagsCodeSize(): number { return buildHoleFlagsCode(0, new Uint8Array(HOLE_FLAGS_SIZE)).bytes.length; }

// ---------------------------------------------------------------- hole intro voices
export const INTRO_VOICES = 0x7a280;
export const INTRO_PLAY_SITES = [0x78f76, 0x78fa8, 0x78fd6];
export const SOUND_COMMAND = 0x804de;

export interface IntroVoice { hole: number; yardage: number; par: number }
export function readIntroVoice(p1: P1Image, slot: number, hole: number): IntroVoice {
  const a = INTRO_VOICES + (slot * 18 + hole - 1) * 6;
  return { hole: p1.u16(a), yardage: p1.u16(a + 2), par: p1.u16(a + 4) };
}
export function writeIntroVoice(p1: P1Image, slot: number, hole: number, v: IntroVoice): void {
  const a = INTRO_VOICES + (slot * 18 + hole - 1) * 6;
  p1.w16(a, v.hole); p1.w16(a + 2, v.yardage); p1.w16(a + 4, v.par);
}
export function checkIntroVoiceSites(p1: P1Image): void {
  for (const s of INTRO_PLAY_SITES) checkWords(p1, s, [0x4eb9, SOUND_COMMAND >>> 16, SOUND_COMMAND & 0xffff], 'hole intro voice call');
}
/** tst.w d0 / beq.s +6 / jmp 0x804DE / rts : a 0 word plays nothing. */
export function buildSilentVoiceHook(base: number): { bytes: Uint8Array; sites: { addr: number; bytes: Uint8Array; what: string }[] } {
  const a = new Asm(base);
  a.tst('w', D(0)).w(0x6706).jmp(SOUND_COMMAND).rts();
  const { bytes } = a.assemble();
  const j = new Uint8Array([0x4e, 0xb9, base >>> 24, (base >>> 16) & 0xff, (base >>> 8) & 0xff, base & 0xff]);
  return { bytes, sites: INTRO_PLAY_SITES.map(addr => ({ addr, bytes: j, what: 'hole intro voice call' })) };
}

// ---------------------------------------------------------------- hole-picture x offsets (for the identity code)
export const HOLE_PICTURE_DX = 0x7a86c;
export const HOLE_PICTURE_DX_ROWS = 72;
function dxRecord(p1: P1Image, slot: number, hole: number): number | undefined {
  const key = (slot << 8) | hole;
  for (let i = 0, a = HOLE_PICTURE_DX; i < 128; i++, a += 4) {
    const k = p1.u16(a);
    if (k & 0x8000) return undefined;
    if (k === key) return a;
  }
  return undefined;
}
/** x offset (pixels) added to the hole picture of (slot, hole) on the hole intro board; 0 when there is no record. */
export function readHolePictureDx(p1: P1Image, slot: number, hole: number): number {
  const a = dxRecord(p1, slot, hole); if (a === undefined) return 0;
  const v = p1.u16(a + 2); return v & 0x8000 ? v - 0x10000 : v;
}
/** Rewrite an existing record in place (all 72 (slot, hole) keys exist in the original table). */
export function writeHolePictureDx(p1: P1Image, slot: number, hole: number, dx: number): void {
  const a = dxRecord(p1, slot, hole);
  if (a === undefined) throw new Error('no hole-picture offset record for slot ' + slot + ' hole ' + hole);
  if (!Number.isInteger(dx) || dx < -128 || dx > 127) throw new Error('hole-picture offset out of range');
  p1.w16(a + 2, dx & 0xffff);
}
