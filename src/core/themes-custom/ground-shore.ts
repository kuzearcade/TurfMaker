/**
 * Ground colours of the far bank (docs/format/custom-themes.md). When a stretch of water across the line of
 * play reaches the horizon of the behind-the-golfer view, two screen lines between the sky and the water stay
 * empty and the screen's backdrop colour shows there as the grass of the far bank. The game loads that colour
 * as a palette of its own, one of four by distance. The patch loads the hole's own recoloured copy.
 */
import type { P1Image } from '../rom/p1';
import { readBankPalette, type Rgb5Color } from '../gfx/palette';
import { Asm, D, A, abs, idx } from '../patches/asm';
import { groundPalette, pickGround, type GroundKind } from './ground';

/** Four one-entry palette lists of 6 bytes: {slot 0xFF, bank, 0xFFFF}. The slot's last colour is the backdrop. */
export const SHORE_LISTS = 0x61dde, SHORE_LISTS_SIZE = 24;
const SHORE_LOADER = 0xb9cb6;
/** This loader counts its banks from 0xB7EF0, not from the start of the palettes (0xAD730). */
export const SHORE_BANK_BASE = (0xb7ef0 - 0xad730) / 64;
/** End of the routine that picks a list by distance: jsr SHORE_LOADER with a0 = list; only the target changes. */
export const SHORE_SITE = 0x61dd6;

export function shoreCall(to: number): Uint8Array { const a = new Asm(SHORE_SITE); a.jsr(to); return a.assemble().bytes; }

export function shoreGround(p1: P1Image, kind: GroundKind): { offset: number; palette: Rgb5Color[] }[] {
  const out: { offset: number; palette: Rgb5Color[] }[] = [];
  for (let o = 0; o < SHORE_LISTS_SIZE; o += 6) {
    const pal = readBankPalette(p1, SHORE_BANK_BASE + p1.u16(SHORE_LISTS + o + 2));
    out.push({ offset: o + 2, palette: groundPalette(kind, pal) ?? pal });
  }
  return out;
}

/** offsets: one long per ground number, the distance from the four lists to their recoloured copy (0 = the game's own). */
export function buildShoreCode(base: number, table: number, offsets: number): Uint8Array {
  const a = new Asm(base);                           // d1, d2 and a1 are the loader's own scratch registers
  a.push(1 << 8); pickGround(a, table);
  a.lea(abs(offsets), 0); a.move('l', idx(0, 0, 1), D(1));
  a.pop(1 << 8);
  a.add('l', A(0), 1); a.move('l', D(1), A(0));
  a.jmp(SHORE_LOADER);
  return a.assemble().bytes;
}
