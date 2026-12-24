/**
 * Ground colours of the solid hole picture on the hole intro board (docs/format/custom-themes.md).
 * All 72 original pictures and the ones the editor makes share one palette, which the picture's actor
 * asks for at one site. The patch asks for the hole's own copy instead; the pictures stay as they are.
 */
import type { P1Image } from '../rom/p1';
import { readBankPalette, type Rgb5Color } from '../gfx/palette';
import { HOLE_PICTURE_PALETTE } from '../identity/tables';
import { Asm, D, abs, idx, imm } from '../patches/asm';
import { groundPalette, isGrass, pickGround, siteCode, PALETTE_ALLOC, type GroundKind } from './ground';

/** hole_picture_actor: move.w #HOLE_PICTURE_PALETTE,d1 / jsr PALETTE_ALLOC (10 bytes). */
export const HOLE_PICTURE_SITE = 0x79168;

/** The picture palette with its fairway, rough and tree shades recoloured. Its brightest greens draw the putting green only and stay. */
export function holePictureGround(p1: P1Image, kind: GroundKind): Rgb5Color[] {
  const pal = readBankPalette(p1, HOLE_PICTURE_PALETTE);
  return groundPalette(kind, pal, c => isGrass(c) && c.g < 25) ?? pal;
}

export function holePictureSiteBytes(): Uint8Array {
  const a = new Asm(HOLE_PICTURE_SITE); a.move('w', imm(HOLE_PICTURE_PALETTE), D(1)); a.jsr(PALETTE_ALLOC);
  return a.assemble().bytes;
}

export function checkHolePictureSite(p1: P1Image): void {
  const want = holePictureSiteBytes(), got = p1.slice(HOLE_PICTURE_SITE, want.length);
  if (want.some((v, i) => got[i] !== v)) throw new Error('patch site 0x' + HOLE_PICTURE_SITE.toString(16) + ' (hole picture colours) does not hold the expected instructions; is this the original 200- ROM?');
}

/** Routine at 'base': d1 = the hole's palette bank, then the palette allocator. table: ground numbers; banks: one long per ground number. */
export function buildHolePictureCode(base: number, table: number, banks: number): Uint8Array {
  const a = new Asm(base), keep = (1 << 2) | (1 << 8); // d2, a0
  a.push(keep); pickGround(a, table);
  a.lea(abs(banks), 0); a.move('l', idx(0, 0, 1), D(1));
  a.pop(keep);
  a.jmp(PALETTE_ALLOC);
  return a.assemble().bytes;
}

/** Writes the routine, its bank table (ground number 0 = the original palette) and the site. False when there is no space. */
export function writeHolePictureGround(image: P1Image, alloc: (size: number, align: number, label: string) => number | undefined, table: number, banks: number[]): boolean {
  const all = [HOLE_PICTURE_PALETTE, ...banks];
  const b = alloc(all.length * 4, 2, 'ground hole picture palettes');
  const c = alloc(buildHolePictureCode(0, 0, 0).length, 2, 'ground hole picture routine');
  if (b === undefined || c === undefined) return false;
  all.forEach((v, i) => image.w32(b + 4 * i, v));
  image.write(c, buildHolePictureCode(c, table, b));
  image.write(HOLE_PICTURE_SITE, siteCode(HOLE_PICTURE_SITE, 10, c));
  return true;
}
