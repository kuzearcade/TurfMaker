import type { P1Image } from '../rom/p1';
import { neoWordToRgb, type RGB } from './neocolor';

/**
 * Palette bank: 767 palettes x 16 colours, each colour 4 bytes {R,G,B,pad} with
 * channels 0..31, at CPU 0xAD730. The game converts a colour to a hardware word
 * through a 32768-entry RGB555 -> colour-word lookup table at CPU 0xBA030.
 */
export const PALETTE_BANK_ADDR = 0xad730;
export const PALETTE_BANK_COUNT = 767;
export const RGB555_TABLE_ADDR = 0xba030;

export interface Rgb5Color { r: number; g: number; b: number }
/** 16 colours; index 0 is transparent for sprites. */
export type Rgb5Palette = Rgb5Color[];

export function readBankPalette(p1: P1Image, index: number): Rgb5Palette {
  if (index < 0 || index >= PALETTE_BANK_COUNT) throw new RangeError('palette bank index ' + index);
  const base = PALETTE_BANK_ADDR + index * 64;
  const out: Rgb5Palette = [];
  for (let k = 0; k < 16; k++) out.push({ r: p1.u8(base + 4 * k), g: p1.u8(base + 4 * k + 1), b: p1.u8(base + 4 * k + 2) });
  return out;
}

/** Hardware colour word for an RGB555 colour, using the game's own table. */
export function rgb5ToGameWord(p1: P1Image, c: Rgb5Color): number {
  return p1.u16(RGB555_TABLE_ADDR + 2 * (((c.r & 31) << 10) | ((c.g & 31) << 5) | (c.b & 31)));
}

/** Bank palette -> 16 hardware colour words (as the game would upload them). */
export function bankPaletteWords(p1: P1Image, index: number): number[] {
  return readBankPalette(p1, index).map((c) => rgb5ToGameWord(p1, c));
}

/** Bank palette -> 16 display colours. */
export function bankPaletteRgb(p1: P1Image, index: number): RGB[] {
  return bankPaletteWords(p1, index).map(neoWordToRgb);
}

/**
 * A palette request list: {u16 hardware slot, u16 bank index} pairs ended by
 * 0xFFFF. Used by the game to fill hardware palette slots.
 */
export interface PaletteRequest { slot: number; bank: number }
export function readPaletteRequestList(p1: P1Image, addr: number, max = 256): PaletteRequest[] {
  const out: PaletteRequest[] = [];
  for (let a = addr; out.length < max; a += 4) {
    const slot = p1.u16(a);
    if (slot === 0xffff) break;
    out.push({ slot, bank: p1.u16(a + 2) });
  }
  return out;
}

/**
 * Hardware palette RAM image: 256 palettes x 16 colour words. Build one from
 * request lists, the same way the game fills palette RAM.
 */
export class HwPalettes {
  readonly words = new Uint16Array(256 * 16);
  load(p1: P1Image, list: PaletteRequest[]): this {
    for (const { slot, bank } of list) {
      if (slot > 0xff || bank >= PALETTE_BANK_COUNT) continue;
      this.words.set(bankPaletteWords(p1, bank), slot * 16);
    }
    return this;
  }
  /** 16 display colours of one hardware palette. */
  rgb(slot: number): RGB[] {
    const out: RGB[] = [];
    for (let k = 0; k < 16; k++) out.push(neoWordToRgb(this.words[(slot & 0xff) * 16 + k]!));
    return out;
  }
}

/**
 * Palette request lists used by the round (both fill hardware slots 0x10-0x3A):
 * - OVERHEAD_PALETTE_LIST_ADDR (0x57A24): loaded when a shot is launched
 *   (0x58498 / 0x586D8); the overhead ball-flight view draws the hole map with
 *   these, so they are the palettes of the top-down map art. During flight the
 *   game swaps slots 0x11/0x13/0x14/0x15/0x17 for shaded variants from the
 *   graded series at banks 0x1E0-0x1F6 (index table at 0x26C0), so those five
 *   slots vary slightly in play.
 * - PERSPECTIVE_PALETTE_LIST_ADDR (0x57AD2): loaded at shot setup (0x582F6)
 *   for the behind-the-golfer perspective view, whose ground uses other tiles.
 * MAME checks showed both lists identical for all four courses, so the map
 * palettes are shared by every course.
 */
export const OVERHEAD_PALETTE_LIST_ADDR = 0x57a24;
export const PERSPECTIVE_PALETTE_LIST_ADDR = 0x57ad2;

/** Palettes for drawing hole maps top-down (overhead view). */
export function terrainPalettes(p1: P1Image): HwPalettes {
  return new HwPalettes().load(p1, readPaletteRequestList(p1, OVERHEAD_PALETTE_LIST_ADDR));
}
