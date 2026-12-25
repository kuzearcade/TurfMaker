/**
 * Per-hole song patch (our own code). At every shot setup the game sends the sound request of the course being
 * played: at 0x58862 it loads course_index, doubles it and reads a word from the 4-entry table at 0x58876, then
 * calls its sound queue. The patch replaces those three instructions with a call to a routine that reads the
 * request word from a 4 x 32 table (slot, hole), so a hole can use any song, also ones added to the sound program.
 */
import type { P1Image } from '../rom/p1';
import { CodeBuf, NOP, moveWAbsToD, andiW, lslW, orW, leaAbsA0, movemPush, movemPop, rts, jsrAbs, maskOf } from './m68k';
import { COURSE_INDEX, HOLE_NUMBER } from './theme-hook';

export const SONG_SITE = 0x58862, SONG_TABLE = 0x58876;
const SITE_LEN = 12;

/** Request word of an original course's music. */
export const courseSongRequest = (p1: P1Image, course: number): number => p1.u16(SONG_TABLE + 2 * course);

export function checkSongSite(p1: P1Image): void {
  const c = new CodeBuf(SONG_SITE);
  moveWAbsToD(c, COURSE_INDEX, 0);
  c.w(0xd040);                                              // add.w d0,d0
  c.w(0x303b, SONG_TABLE - (SONG_SITE + 10));               // move.w table(pc,d0.w),d0
  const want = c.bytes(), got = p1.slice(SONG_SITE, SITE_LEN);
  if (want.some((x, i) => got[i] !== x)) throw new Error('patch site 0x' + SONG_SITE.toString(16) + ' (course music) does not hold the expected instructions; is this the original 200- ROM?');
}

/** requests: 128 words, index slot * 32 + hole number. */
export function buildSongHook(base: number, requests: ArrayLike<number>): { bytes: Uint8Array; site: { addr: number; bytes: Uint8Array } } {
  if (requests.length !== 128) throw new Error('the song table needs 128 entries');
  const c = new CodeBuf(base);
  const table = base + SONG_HOOK_CODE;
  const save = maskOf('d3', 'a0');
  movemPush(c, save);
  moveWAbsToD(c, COURSE_INDEX, 0); andiW(c, 3, 0); lslW(c, 5, 0);
  moveWAbsToD(c, HOLE_NUMBER, 3); andiW(c, 0x1f, 3); orW(c, 3, 0);
  c.w(0xd040);
  leaAbsA0(c, table);
  c.w(0x3030, 0x0000);                                      // move.w (a0,d0.w),d0
  movemPop(c, save); rts(c);
  const code = c.bytes();
  if (code.length > SONG_HOOK_CODE) throw new Error('song routine is longer than planned');
  const bytes = new Uint8Array(SONG_HOOK_SIZE); bytes.set(code);
  for (let i = 0; i < 128; i++) { bytes[SONG_HOOK_CODE + 2 * i] = requests[i]! >> 8; bytes[SONG_HOOK_CODE + 2 * i + 1] = requests[i]! & 255; }
  const s = new CodeBuf(SONG_SITE); s.w(...jsrAbs(base), NOP, NOP, NOP);
  return { bytes, site: { addr: SONG_SITE, bytes: s.bytes() } };
}
const SONG_HOOK_CODE = 64;
export const SONG_HOOK_SIZE = SONG_HOOK_CODE + 256;
