/**
 * Ground colours of the grass tuft under the golfer (docs/format/custom-themes.md). When the ball lies in
 * the rough or the heavy rough, a few scene objects draw grass around the golfer's feet. All of them ask
 * for the same palette at one place, and no golfer, ball or shadow uses it, so the patch asks for the
 * hole's own recoloured copy there. The pictures stay the game's own.
 */
import type { P1Image } from '../rom/p1';
import { readBankPalette, type Rgb5Color } from '../gfx/palette';
import { Asm, D, abs, idx, imm } from '../patches/asm';
import { groundPalette, pickGround, PALETTE_ALLOC, type GroundKind } from './ground';

export const TUFT_PALETTE = 0xac;
/** Tuft object start: move.w #TUFT_PALETTE,d1 / jsr PALETTE_ALLOC (10 bytes). */
export const TUFT_SITE = 0x6817a;

export function tuftSiteOriginal(): Uint8Array {
  const a = new Asm(TUFT_SITE); a.move('w', imm(TUFT_PALETTE), D(1)); a.jsr(PALETTE_ALLOC);
  return a.assemble().bytes;
}

/** The tuft's blades follow the ground's shades; the few entries that are not green stay. */
export function tuftGround(p1: P1Image, kind: GroundKind): Rgb5Color[] {
  const pal = readBankPalette(p1, TUFT_PALETTE);
  return groundPalette(kind, pal, c => c.g > c.r && c.g > c.b) ?? pal;
}

/** banks: one long per ground number, the tuft's palette bank. Only d1 changes, as at the original call. */
export function buildTuftCode(base: number, table: number, banks: number): Uint8Array {
  const a = new Asm(base), keep = (1 << 2) | (1 << 8);   // d2, a0
  a.push(keep); pickGround(a, table);
  a.lea(abs(banks), 0); a.move('l', idx(0, 0, 1), D(1));
  a.pop(keep);
  a.jmp(PALETTE_ALLOC);
  return a.assemble().bytes;
}
