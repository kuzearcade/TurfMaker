/**
 * Custom backdrop patch (our own 68000 code; see docs/format/custom-themes.md).
 *
 * The round screen's band routine starts at 0x63F38 with
 *   move.w course_index,d2 / andi.w #3,d2 / lsl.w #3,d2 / lea 0x612B4(pc),a0 /
 *   move.l 4(a0,d2.w),-(a7) / movea.l (a0,d2.w),a0
 * (24 bytes): it picks {u32 cell map, u32 palette list} from the 4-entry table by course and keeps
 * the palette list on the stack for the palette loader it jumps to at the end. The patch replaces
 * those 24 bytes with
 *   jsr pick / move.l 4(a0),-(a7) / movea.l (a0),a0 / 6 x nop
 * where 'pick' returns a0 = &entries[backdrop[(course_index & 3) * 32 + (hole & 31)]]: a 128-byte
 * table of entry numbers (0-3 = the original bands, copied first, 4+ = custom bands) and an
 * extended copy of the entry table. d2 is free here (the routine reloads it before use); d3 is
 * preserved. The entry 0x63F38 is also called from 0x6EE54 (same contract).
 */
import type { P1Image } from '../rom/p1';
import { Asm, D, A, abs, imm, idx, disp, dec, ind } from '../patches/asm';
import { COURSE_INDEX, HOLE_NUMBER, THEME_TABLE_SIZE } from '../patches/theme-hook';
import { BACKDROP_TABLE } from '../catalogue/themes';

export const BACKDROP_SITE = 0x63f38;
export const BACKDROP_SITE_SIZE = 24;
export const BACKDROP_TABLE_SIZE = THEME_TABLE_SIZE;

/** The original instruction sequence at the site, encoded with our assembler (used to check the ROM). */
export function originalSiteBytes(): Uint8Array {
  const a = new Asm(BACKDROP_SITE);
  a.move('w', abs(COURSE_INDEX), D(2));
  a.andi('w', 3, D(2));
  a.lslw(3, 2);
  a.w(0x41fa, (BACKDROP_TABLE - (BACKDROP_SITE + 12 + 2)) & 0xffff);   // lea d16(pc),a0
  a.move('l', idx(4, 0, 2), dec(7));
  a.move('l', idx(0, 0, 2), A(0));
  return a.assemble().bytes;
}

export function checkBackdropSite(p1: P1Image): void {
  const want = originalSiteBytes();
  const got = p1.slice(BACKDROP_SITE, want.length);
  for (let i = 0; i < want.length; i++) if (got[i] !== want[i])
    throw new Error('patch site 0x' + BACKDROP_SITE.toString(16) + ' (backdrop band) does not hold the expected instructions; is this the original 200- ROM?');
}

/** The pick routine at 'base' (table = 128 entry numbers, entries = extended {map, list} table). */
export function buildPickRoutine(base: number, table: number, entries: number): Uint8Array {
  const a = new Asm(base);
  a.push(1 << 3);                         // movem.l d3,-(a7)
  a.move('w', abs(COURSE_INDEX), D(2));
  a.andi('w', 3, D(2));
  a.lslw(5, 2);
  a.move('w', abs(HOLE_NUMBER), D(3));
  a.andi('w', 0x1f, D(3));
  a.add('w', D(3), 2);                    // bits do not overlap: same as or.w
  a.lea(abs(table), 0);
  a.moveq(0, 3);
  a.move('b', idx(0, 0, 2), D(3));
  a.lslw(3, 3);
  a.lea(abs(entries), 0);
  a.w(0xd0c3);                            // adda.w d3,a0
  a.pop(1 << 3);                          // movem.l (a7)+,d3
  a.rts();
  return a.assemble().bytes;
}

/** Replacement bytes for the 24-byte site. */
export function buildSiteBytes(pick: number): Uint8Array {
  const a = new Asm(BACKDROP_SITE);
  a.jsr(pick);
  a.move('l', disp(4, 0), dec(7));
  a.move('l', ind(0), A(0));
  while (a.assemble().bytes.length < BACKDROP_SITE_SIZE) a.nop();
  const b = a.assemble().bytes;
  if (b.length !== BACKDROP_SITE_SIZE) throw new Error('backdrop site replacement has the wrong size');
  return b;
}

export const PICK_ROUTINE_SIZE = buildPickRoutine(0, 0, 0).length;
void imm;
