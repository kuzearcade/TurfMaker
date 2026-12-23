/**
 * Course picture before the best-score table (our own code).
 *
 * course_map_draw (0x73D7C) draws the slot's scenery cell map (table 0x74570, palette stream
 * 0x74580). For course 3 only it first draws that map and then a second, hard-coded cell map on
 * top (the code compares course_index with 3 and loads a fixed address). The patch replaces the
 * compare with a call to a small routine that looks the second layer up in a 4-long table indexed
 * by slot (0 = none), so any slot can show any course's two-layer scenery and slot 3 can show a
 * one-layer one.
 *
 * Original at 0x73DA8 (24 bytes): cmpi.w #3,course_index / bne.w 0x73DC0 / jsr 0x73B56 /
 * lea <second layer>.l,a0 -- followed at 0x73DC0 by bra.w 0x73B56 (left as it is).
 * Patched: jsr hook / 9 x nop.
 * Hook (base + 16; the table is at base):
 *   movem.l d0/a1,-(a7); moveq #0,d0; move.w course_index,d0; andi.w #3,d0; lsl.w #2,d0;
 *   lea table,a1; move.l (0,a1,d0.w),d0; beq.s done; move.l a0,-(a7); move.l d0,-(a7);
 *   jsr 0x73B56; movea.l (a7)+,a0; addq.l #4,a7; done: movem.l (a7)+,d0/a1; rts
 */
import type { P1Image } from '../rom/p1';
import { CodeBuf, NOP, jsrAbs, movemPush, movemPop, maskOf, moveWAbsToD, andiW, lslW, rts } from './m68k';

export const PICTURE_SITE = 0x73da8;
export const PICTURE_SITE_LEN = 24;
export const COURSE_INDEX = 0x10d4b8;
export const DRAW_MAP = 0x73b56;
export const PICTURE_HOOK_SIZE = 16 + 50;

/** The instruction words the site holds in the original ROM; word 10-11 is the hard-coded second layer. */
export function originalWords(second: number): number[] {
  return [0x0c79, 0x0003, COURSE_INDEX >>> 16, COURSE_INDEX & 0xffff, 0x6600, 0x000e, ...jsrAbs(DRAW_MAP), 0x41f9, second >>> 16, second & 0xffff];
}

/** The hard-coded second layer of the original ROM (read from the lea operand). */
export function originalSecondLayer(p1: P1Image): number { return p1.u32(PICTURE_SITE + 20); }

export function checkPictureSite(p1: P1Image): void {
  const w = originalWords(originalSecondLayer(p1));
  for (let i = 0; i < w.length; i++) if (p1.u16(PICTURE_SITE + 2 * i) !== w[i])
    throw new Error('best-score picture site 0x73da8 does not hold the expected instructions; is this the original 200- ROM?');
}

/** Second layers of the four slots in the original game: only course 3 has one. */
export function originalSecondLayers(original: P1Image): number[] {
  const s = originalSecondLayer(original);
  return [0, 0, 0, s];
}

/** Hook address if the patch is installed, else undefined. */
export function installedPictureHook(p1: P1Image): number | undefined {
  if (p1.u16(PICTURE_SITE) !== 0x4eb9) return undefined;
  for (let i = 3; i < 12; i++) if (p1.u16(PICTURE_SITE + 2 * i) !== NOP) return undefined;
  return p1.u32(PICTURE_SITE + 2);
}

export function buildPictureHook(base: number, table: readonly number[]): { bytes: Uint8Array; site: { addr: number; bytes: Uint8Array } } {
  if (table.length !== 4) throw new Error('picture table needs 4 entries');
  if (base & 1) throw new Error('hook must be word aligned');
  const c = new CodeBuf(base);
  for (const v of table) c.l(v >>> 0);
  const regs = maskOf('d0', 'a1');
  movemPush(c, regs);
  c.w(0x7000);                         // moveq #0,d0
  moveWAbsToD(c, COURSE_INDEX, 0);
  andiW(c, 3, 0);
  lslW(c, 2, 0);
  c.w(0x43f9).l(base);                 // lea table.l,a1
  c.w(0x2031, 0x0000);                 // move.l (0,a1,d0.w),d0
  c.w(0x670e);                         // beq.s done (+14)
  const skipFrom = c.pc;
  c.w(0x2f08);                         // move.l a0,-(a7)   first layer
  c.w(0x2f00);                         // move.l d0,-(a7)   second layer
  c.w(...jsrAbs(DRAW_MAP));            // draw the first layer
  c.w(0x205f);                         // movea.l (a7)+,a0  second layer for the caller's bra
  c.w(0x588f);                         // addq.l #4,a7
  if (c.pc - skipFrom !== 14) throw new Error('picture hook layout');
  movemPop(c, regs);
  rts(c);
  if (c.pc - base !== PICTURE_HOOK_SIZE) throw new Error('picture hook size ' + (c.pc - base));
  const s = new CodeBuf(PICTURE_SITE);
  s.w(...jsrAbs(base + 16));
  for (let i = 0; i < 9; i++) s.w(NOP);
  return { bytes: c.bytes(), site: { addr: PICTURE_SITE, bytes: s.bytes() } };
}

/**
 * Set slot's second layer (0 = none). Installs the patch (code from alloc) the first time a slot
 * needs something different from the original game; later calls only change the table.
 * Returns the hook address, or undefined when no patch was needed.
 */
export function setSecondLayer(p1: P1Image, original: P1Image, slot: number, layer: number, alloc: (size: number) => number): number | undefined {
  const hook = installedPictureHook(p1);
  if (hook !== undefined) { p1.w32(hook - 16 + 4 * slot, layer); return hook; }
  const table = originalSecondLayers(original);
  if (table[slot] === layer) return undefined;
  checkPictureSite(p1);
  table[slot] = layer;
  const base = alloc(PICTURE_HOOK_SIZE);
  const b = buildPictureHook(base, table);
  p1.write(base, b.bytes);
  p1.write(b.site.addr, b.site.bytes);
  return base + 16;
}
