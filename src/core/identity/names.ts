/**
 * Text that names a course inside the ROM: the best-score table name, the AES memory-card
 * country name, and the per-hole yardage shown on the hole intro board.
 */
import { dhypot } from '../artgen/detmath';
import type { P1Image } from '../rom/p1';
import type { FreeSpaceAllocator } from '../rom/alloc';
import type { Hole } from '../course/types';
import {
  BEST_SCORE_NAMES, BEST_SCORE_NAME_STRIDE, BEST_SCORE_NAME_MAX, MEMCARD_NAME_PTRS, YARDAGE_TABLE, YARDAGE_STRIDE,
} from './tables';
import { BIG_FONT_CHARS, bigGlyphTile } from '../artgen/font';
import { decodeFixTile } from '../gfx/fix-tile';

export const SHORT_NAME_CHARS = /^[A-Z0-9 .\-']+$/;
export const LABEL_CHARS = /^[A-Z0-9 .\-'!]+$/;
export const LABEL_MAX = 12;

export class NameError extends Error {}

export function readBestScoreName(p1: P1Image, slot: number): string {
  let s = '';
  for (let i = 0; i < BEST_SCORE_NAME_STRIDE; i++) {
    const c = p1.u8(BEST_SCORE_NAMES + BEST_SCORE_NAME_STRIDE * slot + i);
    if (c === 0xfe) break;
    if (c !== 0xff) s += String.fromCharCode(c);
  }
  return s;
}

/** Write the 8-character best-score name (0xFE terminator, 0xFF padding, as the originals). */
export function writeBestScoreName(p1: P1Image, slot: number, name: string): void {
  if (!name.length || name.length > BEST_SCORE_NAME_MAX) throw new NameError('short name must be 1..' + BEST_SCORE_NAME_MAX + ' characters');
  if (!SHORT_NAME_CHARS.test(name)) throw new NameError("short name may only use A-Z, 0-9, space and . - '");
  const base = BEST_SCORE_NAMES + BEST_SCORE_NAME_STRIDE * slot;
  for (let i = 0; i < BEST_SCORE_NAME_STRIDE; i++) p1.w8(base + i, 0xff);
  for (let i = 0; i < name.length; i++) p1.w8(base + i, name.charCodeAt(i));
  p1.w8(base + name.length, 0xfe);
  // the originals pad after the terminator; the record stride is fixed at 9 so the last byte stays 0xFE when full
  if (name.length === BEST_SCORE_NAME_MAX) p1.w8(base + 8, 0xfe);
}

/** Memory-card string (fix-layer big-font words, 0xFFFF end). */
export function readMemcardName(p1: P1Image, slot: number): string {
  const inv = new Map<number, string>();
  for (const [ch, i] of Object.entries(BIG_FONT_CHARS)) inv.set(bigGlyphTile(i), ch);
  let a = p1.u32(MEMCARD_NAME_PTRS + 4 * slot), s = '';
  for (let k = 0; k < 32; k++, a += 2) {
    const w = p1.u16(a);
    if (w === 0xffff) break;
    s += inv.get(w & 0x0fff) ?? ' ';
  }
  return s;
}

/**
 * A fix tile word usable for a space: the top-left tile of a 2x2 block of blank tiles
 * (t, t+1, t+0x10, t+0x11) on the big-font page.
 */
export function findBlankBigGlyph(s1: Uint8Array): number | undefined {
  const blank = (t: number) => decodeFixTile(s1, t).every(v => v === 0);
  const glyphTiles = new Set<number>();
  for (let i = 0; i < 48; i++) glyphTiles.add(bigGlyphTile(i));
  const ok = (t: number) => !glyphTiles.has(t) && blank(t) && blank(t + 1) && blank(t + 0x10) && blank(t + 0x11);
  for (let t = 0x0b00; t < 0x0c00 - 0x11; t += 2) if ((t & 0x10) === 0 && ok(t)) return t;
  // anywhere else in the fix ROM (the word is a plain fix tile number with palette 0)
  const n = Math.min(0x1000, Math.floor(s1.length / 32));
  for (let t = 0; t < n - 0x11; t += 2) if ((t & 0x10) === 0 && ok(t)) return t;
  return undefined;
}

export function encodeMemcardName(label: string, spaceTile: number | undefined): number[] {
  const out: number[] = [];
  for (const ch of label) {
    if (ch === ' ') { if (spaceTile === undefined) throw new NameError('no blank glyph for a space'); out.push(spaceTile); continue; }
    const i = BIG_FONT_CHARS[ch];
    if (i === undefined) throw new NameError('the memory-card font has no "' + ch + '"');
    out.push(bigGlyphTile(i));
  }
  out.push(0xffff);
  return out;
}

/**
 * Write the label as the slot's memory-card name. Reuses the original string's bytes when it
 * fits, otherwise allocates a new string and repoints the slot's entry. Returns the string address.
 */
export function writeMemcardName(p1: P1Image, slot: number, label: string, s1: Uint8Array, alloc?: FreeSpaceAllocator): number {
  if (!label.length || label.length > LABEL_MAX) throw new NameError('label must be 1..' + LABEL_MAX + ' characters');
  if (!LABEL_CHARS.test(label)) throw new NameError("label may only use A-Z, 0-9, space and . - ' !");
  // the big font has no hyphen: it becomes a space on the memory-card screen
  const words = encodeMemcardName(label.replace(/-/g, ' '), findBlankBigGlyph(s1));
  const cur = p1.u32(MEMCARD_NAME_PTRS + 4 * slot);
  let oldLen = 0;
  while (oldLen < 32 && p1.u16(cur + 2 * oldLen) !== 0xffff) oldLen++;
  let addr = cur;
  if (words.length > oldLen + 1) {
    if (!alloc) throw new NameError('the new memory-card name is longer than the original; free P1 space is needed');
    addr = alloc.alloc(words.length * 2, 2, 'memcard name slot ' + slot);
    p1.w32(MEMCARD_NAME_PTRS + 4 * slot, addr);
  }
  words.forEach((w, i) => p1.w16(addr + 2 * i, w));
  return addr;
}

export function readYardage(p1: P1Image, slot: number, hole: number): string {
  let s = '';
  for (let i = 0; i < 3; i++) s += String.fromCharCode(p1.u8(YARDAGE_TABLE + YARDAGE_STRIDE * slot + (hole - 1) * 3 + i));
  return s;
}

export function formatYardage(yards: number): string {
  const y = Math.max(0, Math.min(999, Math.round(yards)));
  return String(y).padStart(3, ' ');
}

export function writeYardage(p1: P1Image, slot: number, hole: number, yards: number): void {
  const s = formatYardage(yards);
  for (let i = 0; i < 3; i++) p1.w8(YARDAGE_TABLE + YARDAGE_STRIDE * slot + (hole - 1) * 3 + i, s.charCodeAt(i));
}

/**
 * Straight-line yardage: tee to the middle of the 8 pin positions, in yards (4 map units per
 * yard). applyIdentity uses fairwayYardage (identity/yardage.ts), which follows the playing line
 * and is much closer to the original numbers; prefer that where the P1 image is at hand.
 */
export function holeYardage(h: Hole): number {
  const tee = h.objects.find(o => o.type === 7);
  if (!tee || !h.pins.length) return 0;
  const px = h.pins.reduce((s, p) => s + p.x, 0) / h.pins.length, py = h.pins.reduce((s, p) => s + p.y, 0) / h.pins.length;
  return dhypot(px - tee.x, py - tee.y) / 4;
}
