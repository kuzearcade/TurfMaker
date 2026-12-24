/**
 * Our own 68000 patch code for custom objects (hand-encoded from the 68000 instruction tables;
 * no game code is copied). Two hooks:
 *
 * 1. FRAME_SITE 0x3100 (tree handler for types 4, 5 and 0xA, after the handler has loaded its
 *    default frame into ($2C,a6) and its palette bank number into d1): the original
 *    "jsr 0xB9A22" (palette allocation) becomes "jsr frameHook". The hook looks up the actor's
 *    object record (pointer at $40(a6)) in an override table {u32 record, u32 frame, u16 bank},
 *    ended by a zero record. On a hit it stores the custom frame and replaces d1, then jumps on to
 *    0xB9A22, whose rts returns to 0x3106 exactly as before.
 *    The palette allocator turns d1 into the address 0xAD730 + d1*64, so a custom palette placed
 *    64-byte aligned anywhere at or above 0xAD730 is reached with d1 = (addr - 0xAD730) / 64.
 *
 * 2. NOHIT_SITE 0x7E06 (obstacle list builder, the 6 bytes that turn the record's type into a
 *    jump-table offset: moveq #0,d3 / move.b (a1),d3 / lsl.w #2,d3) becomes "jsr noHitHook".
 *    The hook does the same but leaves d3 = 0 when flag bit 7 of the record is set; type 0 jumps
 *    to the builder's skip path, so such a record never collides (a decoration).
 *    Flag bit 7 is unused by every original hole.
 *
 * 4. OVERLAY_SITE 0x3154 (tree actor, every frame while in view): "jsr 0x80B36" puts the actor
 *    into the per-frame list (20 entries, count at 0x10ECE2; a 21st entry halts the game) that
 *    positions the course tree's crown-and-shadow overlay sprites. For a record in the override
 *    table the hook returns without inserting it, so a custom object shows only its own picture
 *    and does not use one of the 20 overlay slots. Other records go on to the routine the site
 *    called before (0x80B36, or the canopy patch's insert when a slot mixes tree types).
 *
 * 3. TEEVIEW_SITE 0x678A2 (the pre-shot "behind the golfer" 3D view: every object actor of that
 *    view allocates its palette here, then calls the routine at 0x67FF4 which picks a pre-scaled
 *    frame from a per-type ladder {u32 frame, u32 threshold} by the actor's distance word $4C(a6)).
 *    The original "jsr 0xB9A22" becomes "jsr teeViewHook". The hook looks up the record ($40(a6))
 *    in a second table {u32 record, u32 ladder, u16 bank}. No hit: jmp 0xB9A22 (unchanged
 *    behaviour). Hit: allocate the custom palette, walk the custom ladder the same way the game
 *    walks its own (first entry whose threshold low word >= distance), store the frame and add 4
 *    to the return address so the "jsr 0x67FF4(pc)" at 0x678A8 is skipped. The code after it
 *    (0x678AC) recomputes d0/d1 itself, so nothing else depends on the skipped routine.
 */
import type { P1Image } from '../rom/p1';
import { CodeBuf, jsrAbs } from '../patches/m68k';

export const FRAME_SITE = 0x3100;
export const NOHIT_SITE = 0x7e06;
export const PALETTE_ALLOC = 0xb9a22;
export const PALETTE_BASE = 0xad730;
/** Flag bit (in the record's flag byte) that our obstacle hook treats as "no collision". */
export const NOHIT_FLAG = 0x80;

const FRAME_ORIG = [0x4eb9, 0x000b, 0x9a22];
const NOHIT_ORIG = [0x7600, 0x1611, 0xe54b];
export const OVERLAY_SITE = 0x3154;
export const OVERLAY_LIST_INSERT = 0x80b36;
const OVERLAY_ORIG = [0x4eb9, 0x0008, 0x0b36];
export const TEEVIEW_SITE = 0x678a2;
/** Per-type {u32 handler, u32 ladder} table of the 3D view's frame picker. */
export const TEEVIEW_LADDERS = 0x6800e;
const TEEVIEW_ORIG = [0x4eb9, 0x000b, 0x9a22, 0x4eba, 0x074a];

function expect(p1: P1Image, addr: number, words: number[], what: string): void {
  for (let i = 0; i < words.length; i++) if (p1.u16(addr + 2 * i) !== words[i])
    throw new Error(what + ' at 0x' + addr.toString(16) + ' does not hold the expected instructions; is this the original 200- ROM?');
}

export function checkObjectSites(p1: P1Image): void {
  expect(p1, FRAME_SITE, FRAME_ORIG, 'object frame hook site');
  expect(p1, NOHIT_SITE, NOHIT_ORIG, 'obstacle hook site');
  expect(p1, OVERLAY_SITE, OVERLAY_ORIG, 'tree overlay hook site');
}

/**
 * Where the overlay site leads now: the game's own insert, or the canopy patch's when a slot mixes tree
 * types (that patch is written first). The skip hook must go on to it, or the trees never reach its lists.
 */
export function overlayInsertTarget(image: P1Image): number {
  if (image.u16(OVERLAY_SITE) !== 0x4eb9) throw new Error('tree overlay hook site does not hold a call');
  return image.u32(OVERLAY_SITE + 2);
}

/** 30 bytes: skip the overlay list for records in the override table ('table'), else go on to 'insert'. */
export function buildOverlaySkipHook(base: number, table: number, insert = OVERLAY_LIST_INSERT): Uint8Array {
  const c = new CodeBuf(base);
  c.w(0x206e, 0x0040);        // +0  movea.l $40(a6),a0
  c.w(0x43f9).l(table);       // +4  lea table,a1
  c.w(0x2019);                // +10 loop: move.l (a1)+,d0
  c.w(0x670a);                // +12 beq.s notfound (+24)
  c.w(0xb088);                // +14 cmp.l a0,d0
  c.w(0x6704);                // +16 beq.s found (+22)
  c.w(0x5c89);                // +18 addq.l #6,a1
  c.w(0x60f4);                // +20 bra.s loop
  c.w(0x4e75);                // +22 found: rts (not inserted)
  c.w(0x4ef9).l(insert);      // +24 notfound: jmp insert
  if (c.pc !== base + 30) throw new Error('overlay hook layout');
  return c.bytes();
}

/** True when the 3D-view hook site holds the original code. */
export function teeViewSiteOk(p1: P1Image): boolean {
  try { expect(p1, TEEVIEW_SITE, TEEVIEW_ORIG, '3D view hook site'); return true; } catch { return false; }
}

/** 66 bytes. 'table' holds {u32 record, u32 ladder, u16 bank} entries ended by a zero long. */
export function buildTeeViewHook(base: number, table: number): Uint8Array {
  const c = new CodeBuf(base);
  c.w(0x206e, 0x0040);        // +0  movea.l $40(a6),a0
  c.w(0x43f9).l(table);       // +4  lea table,a1
  c.w(0x2019);                // +10 loop: move.l (a1)+,d0
  c.w(0x670e);                // +12 beq.s notfound (+28)
  c.w(0xb088);                // +14 cmp.l a0,d0
  c.w(0x6704);                // +16 beq.s found (+22)
  c.w(0x5c89);                // +18 addq.l #6,a1
  c.w(0x60f4);                // +20 bra.s loop
  c.w(0x2059);                // +22 found: movea.l (a1)+,a0   ladder
  c.w(0x3211);                // +24 move.w (a1),d1            bank
  c.w(0x6006);                // +26 bra.s go (+34)
  c.w(0x4ef9).l(PALETTE_ALLOC); // +28 notfound: jmp 0xB9A22
  c.w(0x2f08);                // +34 go: move.l a0,-(sp)
  c.w(0x4eb9).l(PALETTE_ALLOC); // +36 jsr 0xB9A22
  c.w(0x205f);                // +42 movea.l (sp)+,a0
  c.w(0x302e, 0x004c);        // +44 move.w $4c(a6),d0         distance
  c.w(0xb068, 0x0006);        // +48 lp: cmp.w 6(a0),d0
  c.w(0x6304);                // +52 bls.s done (+58)
  c.w(0x5048);                // +54 addq.w #8,a0
  c.w(0x60f6);                // +56 bra.s lp
  c.w(0x2d50, 0x002c);        // +58 done: move.l (a0),$2c(a6)
  c.w(0x5897);                // +62 addq.l #4,(sp)            skip jsr 0x67FF4(pc)
  c.w(0x4e75);                // +64 rts
  if (c.pc !== base + 66) throw new Error('3D view hook layout');
  return c.bytes();
}

/** 34 bytes. 'table' is the absolute address of the override table. */
export function buildFrameHook(base: number, table: number): Uint8Array {
  const c = new CodeBuf(base);
  c.w(0x206e, 0x0040);        // +0  movea.l $40(a6),a0      record of this actor
  c.w(0x43f9).l(table);       // +4  lea table,a1
  c.w(0x2019);                // +10 loop: move.l (a1)+,d0
  c.w(0x670e);                // +12 beq.s done (+28)
  c.w(0xb088);                // +14 cmp.l a0,d0
  c.w(0x6704);                // +16 beq.s found (+22)
  c.w(0x5c89);                // +18 addq.l #6,a1             skip frame + bank
  c.w(0x60f4);                // +20 bra.s loop (+10)
  c.w(0x2d59, 0x002c);        // +22 found: move.l (a1)+,$2c(a6)
  c.w(0x3211);                // +26 move.w (a1),d1
  c.w(0x4ef9).l(PALETTE_ALLOC); // +28 done: jmp 0xB9A22
  if (c.pc !== base + 34) throw new Error('frame hook layout');
  return c.bytes();
}

/** 16 bytes. */
export function buildNoHitHook(base: number): Uint8Array {
  const c = new CodeBuf(base);
  c.w(0x7600);                // moveq #0,d3
  c.w(0x0829, 0x0007, 0x0001); // btst #7,1(a1)
  c.w(0x6602);                // bne.s +2 (skip the type load)
  c.w(0x1611);                // move.b (a1),d3
  c.w(0xe54b);                // lsl.w #2,d3
  c.w(0x4e75);                // rts
  if (c.pc !== base + 16) throw new Error('no-hit hook layout');
  return c.bytes();
}

export function siteBytes(addr: number, hook: number): { addr: number; bytes: Uint8Array } {
  const c = new CodeBuf(addr); c.w(...jsrAbs(hook));
  return { addr, bytes: c.bytes() };
}

export interface OverrideEntry { record: number; frame: number; bank: number }

/** Override table bytes: 10 bytes per entry + a zero long. */
export function encodeOverrideTable(entries: OverrideEntry[]): Uint8Array {
  const c = new CodeBuf(0);
  for (const e of entries) { if (!e.record) throw new Error('record address 0'); c.l(e.record).l(e.frame).w(e.bank); }
  c.l(0);
  return c.bytes();
}

/** d1 value that makes the palette allocator read a palette stored at 'addr'. */
export function paletteBankFor(addr: number): number {
  const off = addr - PALETTE_BASE;
  if (off < 0 || off % 64 || off / 64 > 0xffff) throw new Error('palette address 0x' + addr.toString(16) + ' not reachable');
  return off / 64;
}
