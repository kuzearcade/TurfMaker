/**
 * Text drawing with the game's own glyphs, read from the user's ROM at run time:
 * - BigFont: the 16x16 fix-layer font on S1 page 0x0B (also used for the memory-card
 *   country names), glyph i's top-left tile is 0x0B00 + (i div 8) * 0x20 + (i mod 8) * 2,
 *   with the lower half 0x10 tiles further on.
 * - AsciiFont: the 8x8 fix font on S1 page 0, tile = ASCII code.
 * Glyphs are returned as level maps (0 = empty, 1..15 = the font's own shading levels),
 * so a caller can map levels to colours of any target palette.
 */
import { decodeFixTile } from '../gfx/fix-tile';

/** levels: 0 empty; for outlined fonts 15 = outline and 1..7 = fill shading (7 brightest); plain fonts use 1 = ink */
export interface Glyph { width: number; height: number; levels: Uint8Array; advance: number }

export const BIG_FONT_BASE = 0x0b00;
/** Character -> glyph number in the big font. */
export const BIG_FONT_CHARS: Record<string, number> = (() => {
  const m: Record<string, number> = {};
  for (let i = 0; i < 26; i++) m[String.fromCharCode(65 + i)] = i;
  for (let d = 1; d <= 9; d++) m[String(d)] = 25 + d;
  m['0'] = 35;
  const punct = "!?$%'#\"&,";
  for (let i = 0; i < punct.length; i++) m[punct[i]!] = 36 + i;
  m['.'] = 46; // 45 is a "No." sign
  m['/'] = 47;
  return m;
})();

export function bigGlyphTile(i: number): number { return BIG_FONT_BASE + Math.floor(i / 8) * 0x20 + (i % 8) * 2; }

function trimGlyph(levels: Uint8Array, w: number, h: number, minAdvance: number): Glyph {
  let l = w, r = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (levels[y * w + x]) { l = Math.min(l, x); r = Math.max(r, x); }
  if (r < 0) return { width: 0, height: h, levels: new Uint8Array(0), advance: minAdvance };
  const nw = r - l + 1; const out = new Uint8Array(nw * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < nw; x++) out[y * nw + x] = levels[y * w + x + l]!;
  return { width: nw, height: h, levels: out, advance: nw + 1 };
}

export class BigFont {
  private cache = new Map<string, Glyph>();
  constructor(private s1: Uint8Array) {}
  has(ch: string): boolean { return ch === ' ' || ch in BIG_FONT_CHARS; }
  glyph(ch: string): Glyph {
    let g = this.cache.get(ch);
    if (g) return g;
    if (ch === ' ' || !(ch in BIG_FONT_CHARS)) { g = { width: 0, height: 16, levels: new Uint8Array(0), advance: 7 }; this.cache.set(ch, g); return g; }
    const t = bigGlyphTile(BIG_FONT_CHARS[ch]!);
    const lv = new Uint8Array(256); const buf = new Uint8Array(64);
    const quads: [number, number, number][] = [[0, 0, t], [8, 0, t + 1], [0, 8, t + 0x10], [8, 8, t + 0x11]];
    for (const [dx, dy, tt] of quads) {
      decodeFixTile(this.s1, tt, buf);
      for (let i = 0; i < 64; i++) lv[(dy + (i >> 3)) * 16 + dx + (i & 7)] = buf[i]!;
    }
    g = trimGlyph(lv, 16, 16, 7);
    this.cache.set(ch, g);
    return g;
  }
}

/**
 * page 3 (default): outlined 8x8 capitals and digits (tile = 0x300 + ASCII code), same shading
 * scheme as the big font. page 0: plain 8x8 ASCII (colour 1 = ink, 2 = background).
 */
export class AsciiFont {
  private cache = new Map<string, Glyph>();
  constructor(private s1: Uint8Array, private page = 3) {}
  glyph(ch: string): Glyph {
    let g = this.cache.get(ch);
    if (g) return g;
    const code = ch.charCodeAt(0);
    if (ch === ' ' || code < 0x21 || code > 0x7e) { g = { width: 0, height: 8, levels: new Uint8Array(0), advance: 4 }; this.cache.set(ch, g); return g; }
    const buf = decodeFixTile(this.s1, this.page * 0x100 + code);
    if (this.page === 0) for (let i = 0; i < 64; i++) buf[i] = buf[i] === 1 ? 7 : 0;
    g = trimGlyph(buf, 8, 8, 4);
    g.advance = Math.max(1, g.advance - 1);
    this.cache.set(ch, g);
    return g;
  }
}

export interface FontLike { glyph(ch: string): Glyph }

export function textWidth(font: FontLike, text: string, spacing = 0): number {
  let w = 0;
  for (const ch of text) w += font.glyph(ch).advance + spacing;
  return Math.max(0, w - 1 - spacing);
}

/**
 * Draw text into a level-callback target: put(x, y, level) for every non-empty glyph pixel.
 * scale: integer horizontal/vertical scale factors (nearest neighbour).
 */
export function drawText(font: FontLike, text: string, x: number, y: number, put: (x: number, y: number, level: number) => void, spacing = 0, sx = 1, sy = 1): number {
  let cx = x;
  for (const ch of text) {
    const g = font.glyph(ch);
    for (let gy = 0; gy < g.height; gy++) for (let gx = 0; gx < g.width; gx++) {
      const v = g.levels[gy * g.width + gx]!;
      if (!v) continue;
      for (let yy = 0; yy < sy; yy++) for (let xx = 0; xx < sx; xx++) put(cx + gx * sx + xx, y + gy * sy + yy, v);
    }
    cx += (g.advance + spacing) * sx;
  }
  return cx - x;
}

/** A bitmap font harvested from game art: char -> mask (1 = ink) of fixed cell size. */
export class MaskFont implements FontLike {
  constructor(readonly glyphs: Map<string, Glyph>, readonly fallback?: FontLike) {}
  glyph(ch: string): Glyph {
    return this.glyphs.get(ch) ?? this.fallback?.glyph(ch) ?? { width: 0, height: 0, levels: new Uint8Array(0), advance: 4 };
  }
}
