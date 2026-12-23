/**
 * Mixed tree types (our own code). The obstacle list builder picks ONE collision shape for all trees from
 * the slot's tree type (0x10D4C0, loaded from the per-course table 0x5A194): 4 -> shape 4, 5 -> 8, 0xA -> 0xC.
 * The patch makes each tree record (types 4, 5, 0xA) use the shape of its own type instead, so trees from
 * several courses can share one hole.
 *
 * Original at 0x7E6E (12 bytes): move.w 4(a1),d0 / cmp.w d2,d0 / bgt.w 0x7EB6 / move.w d1,d4
 * Patched: jsr hook / bgt.w 0x7EB6 (same address, same displacement) / nop
 * Hook: moveq #0,d4 / move.b (a1),d4 / move.b shape(pc,d4.w),d4 / move.w 4(a1),d0 / cmp.w d2,d0 / rts / shape table
 */
import type { P1Image } from '../rom/p1';
import { CodeBuf, NOP, jsrAbs } from './m68k';

export const TREE_SITE = 0x7e6e;
/** type -> collision shape index, as the game assigns them per course */
export const TREE_SHAPE: Readonly<Record<number, number>> = { 4: 4, 5: 8, 0x0a: 0x0c };

const ORIGINAL = [0x3029, 0x0004, 0xb042, 0x6e00, 0x0040, 0x3801]; // the instruction forms listed above, re-encoded

export function checkTreeSite(p1: P1Image): void {
  for (let i = 0; i < ORIGINAL.length; i++) if (p1.u16(TREE_SITE + 2 * i) !== ORIGINAL[i])
    throw new Error('tree collision site 0x7e6e does not hold the expected instructions; is this the original 200- ROM?');
}

export function buildTreeHook(base: number): { bytes: Uint8Array; site: { addr: number; bytes: Uint8Array } } {
  const c = new CodeBuf(base);
  c.w(0x7800);          // moveq #0,d4
  c.w(0x1811);          // move.b (a1),d4
  c.w(0x183b, 0x400a);  // move.b (10,pc,d4.w),d4  -> table at base+16
  c.w(0x3029, 0x0004);  // move.w 4(a1),d0
  c.w(0xb042);          // cmp.w d2,d0
  c.w(0x4e75);          // rts
  if (c.pc !== base + 16) throw new Error('tree hook layout');
  const table = new Uint8Array(16);
  for (const [t, s] of Object.entries(TREE_SHAPE)) table[Number(t)] = s;
  const bytes = new Uint8Array(32);
  bytes.set(c.bytes(), 0); bytes.set(table, 16);
  const s = new CodeBuf(TREE_SITE);
  s.w(...jsrAbs(base), 0x6e00, 0x0040, NOP); // bgt.w at 0x7E74 keeps displacement 0x40 -> 0x7EB6
  return { bytes, site: { addr: TREE_SITE, bytes: s.bytes() } };
}
