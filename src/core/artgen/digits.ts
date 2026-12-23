/**
 * Number art that is baked into sprite frames: the round HUD "yardage Y / PAR n" label and the
 * scorecard par rows. The digit shapes are harvested at run time from the user's original frames
 * (whose numbers are known from the hole data), then drawn into a copy of an original frame with
 * the numbers changed.
 */
import type { IndexedImage } from './indexed';
import { cloneIndexed } from './indexed';

export interface Cell { x: number; y: number; w: number; h: number }
export type GlyphSet = Map<string, Uint8Array>; // char -> w*h indices for a given cell size

export function readCell(img: IndexedImage, c: Cell): Uint8Array {
  const out = new Uint8Array(c.w * c.h);
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
    const sx = c.x + x, sy = c.y + y;
    if (sx >= 0 && sy >= 0 && sx < img.width && sy < img.height) out[y * c.w + x] = img.px[sy * img.width + sx]!;
  }
  return out;
}

export function writeCell(img: IndexedImage, c: Cell, px: Uint8Array | null): void {
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
    const sx = c.x + x, sy = c.y + y;
    if (sx >= 0 && sy >= 0 && sx < img.width && sy < img.height) img.px[sy * img.width + sx] = px ? px[y * c.w + x]! : 0;
  }
}

/** Add glyphs seen in a sample: chars[i] is drawn in cells[i]. The first sighting wins. */
export function harvest(set: GlyphSet, img: IndexedImage, cells: Cell[], chars: string): void {
  for (let i = 0; i < cells.length && i < chars.length; i++) {
    const ch = chars[i]!;
    if (ch === ' ' || set.has(ch)) continue;
    set.set(ch, readCell(img, cells[i]!));
  }
}

/** HUD label (32x16): three yardage digits on the top row and the par digit after "PAR". */
export const HUD_YARD_CELLS: Cell[] = [0, 7, 14].map(x => ({ x, y: 3, w: 7, h: 6 }));
export const HUD_PAR_CELL: Cell = { x: 23, y: 10, w: 7, h: 6 };

export function hudLabel(template: IndexedImage, glyphs: GlyphSet, yards: string, par: number): { img: IndexedImage; missing: string[] } {
  const img = cloneIndexed(template); const missing: string[] = [];
  const chars = yards.padStart(3, ' ').slice(-3);
  HUD_YARD_CELLS.forEach((c, i) => {
    const ch = chars[i]!;
    const g = ch === ' ' ? null : glyphs.get(ch) ?? null;
    if (ch !== ' ' && !g) missing.push(ch);
    writeCell(img, c, g);
  });
  const pg = glyphs.get(String(par)) ?? null;
  if (!pg) missing.push(String(par));
  writeCell(img, HUD_PAR_CELL, pg);
  return { img, missing };
}

/** Scorecard par row (192x16): nine par digits, then a two-digit total. */
export const PAR_ROW_CELLS: Cell[] = [...Array(9).keys()].map(k => ({ x: 3 + 19 * k, y: 0, w: 7, h: 6 }));

/** Find the two total digits (ink columns right of the ninth par digit). */
export function totalCells(img: IndexedImage): Cell[] {
  const x0 = 3 + 19 * 8 + 8;
  const ink: boolean[] = [];
  for (let x = x0; x < img.width; x++) { let any = false; for (let y = 0; y < 8; y++) if (img.px[y * img.width + x]) any = true; ink.push(any); }
  const groups: [number, number][] = [];
  ink.forEach((v, i) => { if (!v) return; const g = groups[groups.length - 1]; if (g && g[1] >= i - 1) g[1] = i; else groups.push([i, i]); });
  if (groups.length < 2) return [{ x: 176, y: 0, w: 7, h: 6 }, { x: 184, y: 0, w: 7, h: 6 }];
  const a = groups[groups.length - 2]!, b = groups[groups.length - 1]!;
  return [{ x: x0 + a[0], y: 0, w: Math.min(8, b[0] - a[0]), h: 6 }, { x: x0 + b[0], y: 0, w: Math.min(8, img.width - x0 - b[0]), h: 6 }];
}

export function parRow(template: IndexedImage, parGlyphs: GlyphSet, totalGlyphs: GlyphSet, pars: number[], total: number): { img: IndexedImage; missing: string[] } {
  const img = cloneIndexed(template); const missing: string[] = [];
  PAR_ROW_CELLS.forEach((c, i) => {
    const ch = String(pars[i] ?? '');
    const g = parGlyphs.get(ch) ?? null; if (!g) missing.push(ch);
    writeCell(img, c, g);
  });
  const tc = totalCells(template);
  const t = String(Math.max(0, Math.min(99, total))).padStart(2, ' ');
  tc.forEach((c, i) => {
    const ch = t[i]!;
    const tg = totalGlyphs.get(ch);
    let g: Uint8Array | null = null;
    if (tg) { g = new Uint8Array(c.w * c.h); const tw = tg.length / 6; for (let y = 0; y < c.h; y++) for (let x = 0; x < Math.min(c.w, tw); x++) g[y * c.w + x] = tg[y * tw + x]!; }
    if (!g && ch !== ' ') {
      // fall back to a par digit squeezed into the cell
      const p = parGlyphs.get(ch);
      if (p) { g = new Uint8Array(c.w * c.h); for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) g[y * c.w + x] = p[y * 7 + Math.min(6, Math.floor(x * 7 / c.w))]!; }
      else missing.push(ch);
    }
    writeCell(img, c, g);
  });
  return { img, missing };
}

/** A set of digit glyphs and their row count (cells are glyph.length / h wide). */
export interface DigitSource { glyphs: GlyphSet; h: number }

interface Box { x0: number; y0: number; x1: number; y1: number } // inclusive

function inkBox(src: DigitSource, ink: (v: number) => boolean): Box | undefined {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (const g of src.glyphs.values()) {
    const w = g.length / src.h;
    for (let y = 0; y < src.h; y++) for (let x = 0; x < w; x++) if (ink(g[y * w + x]!)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  return x1 < 0 ? undefined : { x0, y0, x1, y1 };
}

/** Draw source glyph g (its ink pixels) into a w*h cell, mapping the source digit box onto the target box. */
function mapGlyph(g: Uint8Array, sh: number, ink: (v: number) => boolean, sb: Box, db: Box, w: number, h: number, colour: number): Uint8Array {
  const sw = g.length / sh, out = new Uint8Array(w * h);
  const bw = db.x1 - db.x0 + 1, bh = db.y1 - db.y0 + 1, sbw = sb.x1 - sb.x0 + 1, sbh = sb.y1 - sb.y0 + 1;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const sx = sb.x0 + Math.floor((x + 0.5) * sbw / bw), sy = sb.y0 + Math.floor((y + 0.5) * sbh / bh);
    if (sx < sw && sy < sh && ink(g[sy * sw + sx]!)) { const tx = db.x0 + x, ty = db.y0 + y; if (tx < w && ty < h) out[ty * w + tx] = colour; }
  }
  return out;
}

/**
 * Fill digits a glyph set lacks (a scorecard total of 71 when the originals only show 36 and 72)
 * from other digit styles harvested from the game: the source's ink pixels (the colour subset
 * that best reproduces the digits both sets share, so drop shadows are left out) are mapped from
 * the source's digit box onto the target's digit box and drawn in the target's ink colour.
 * Returns the digits that are still missing.
 */
export function completeDigits(target: GlyphSet, sources: DigitSource[], h = 6, width?: number): string[] {
  const w = width ?? (target.size ? Math.max(...[...target.values()].map(v => v.length / h)) : 7);
  const counts = new Map<number, number>();
  for (const g of target.values()) for (const v of g) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  const colour = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1;
  const dstInk = (v: number) => v !== 0;
  const db: Box = inkBox({ glyphs: target, h }, dstInk) ?? { x0: 0, y0: 0, x1: Math.min(w, 6) - 1, y1: h - 1 };
  // per source: the best ink subset and how well it reproduces the shared digits
  const plans = sources.map(src => {
    const idx = new Set<number>(); for (const g of src.glyphs.values()) for (const v of g) if (v) idx.add(v);
    const subsets: ((v: number) => boolean)[] = [v => v !== 0, ...[...idx].map(i => (v: number) => v === i)];
    let best: { ink: (v: number) => boolean; sb: Box; score: number } | undefined;
    for (const ink of subsets) {
      const sb = inkBox(src, ink); if (!sb) continue;
      let same = 0, total = 0;
      for (const [ch, d] of target) {
        const s = src.glyphs.get(ch); if (!s) continue;
        const m = mapGlyph(s, src.h, ink, sb, db, d.length / h, h, 1);
        for (let k = 0; k < d.length; k++) { total++; if ((m[k]! !== 0) === (d[k]! !== 0)) same++; }
      }
      const score = total ? same / total : 0.5; // no shared digits: usable, but rank below matched sources
      if (!best || score > best.score) best = { ink, sb, score };
    }
    return best;
  });
  const missing: string[] = [];
  for (const ch of '0123456789') {
    if (target.has(ch)) continue;
    let pick = -1;
    sources.forEach((s, k) => { if (s.glyphs.has(ch) && plans[k] && (pick < 0 || plans[k]!.score > plans[pick]!.score)) pick = k; });
    if (pick < 0) { missing.push(ch); continue; }
    const p = plans[pick]!;
    target.set(ch, mapGlyph(sources[pick]!.glyphs.get(ch)!, sources[pick]!.h, p.ink, p.sb, db, w, h, colour));
  }
  return missing;
}

export function harvestTotals(set: GlyphSet, img: IndexedImage, total: number): void {
  const tc = totalCells(img); const t = String(total).padStart(2, ' ');
  tc.forEach((c, i) => { const ch = t[i]!; if (ch !== ' ' && !set.has(ch)) set.set(ch, readCell(img, c)); });
}
