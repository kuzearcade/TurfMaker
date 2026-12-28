/**
 * applyIdentity: give one course slot a new name and newly generated artwork.
 *
 * Writes into the ROM set's working copies (P1, C1, C2). Pictures are generated from the slot's
 * holes (or taken from user overrides), quantised onto the palette the game uses for them (or
 * the best-fitting bank palette where the palette id comes from a per-course table), cut into
 * de-duplicated sprite tiles placed in tiles that only the replaced art used, and the frame
 * records are rewritten in place when they fit or placed in free P1 space and repointed.
 */
import type { RomSet } from '../rom/romset';
import type { P1Image } from '../rom/p1';
import { FreeSpaceAllocator } from '../rom/alloc';
import type { Hole } from '../course/types';
import { readCourse } from '../course/directory';
import { parseFrame, FRAME_BANK_START, FRAME_BANK_END, type Frame } from '../gfx/frame';
import { bankPaletteRgb, PALETTE_BANK_COUNT } from '../gfx/palette';
import type { RgbaImage } from '../gfx/image';
import type { UserAsset } from '../model/asset';
import { quantize, bestBankPalette, type Dither, type IndexedImage } from '../artgen/indexed';
import { TilePool, buildFrame, frameToIndexed, TileBudgetError } from '../artgen/frame-build';
import { TerrainColorCache, holeCellColors, type CellColors } from '../artgen/hole-colors';
import { holePicture, holeStrip, styleFromPalette, type MapStyle } from '../artgen/pictures';
import { learnStripStyle } from './strip-style';
import { TREE_TYPES } from '../artgen/hole-colors';
import { cardPhoto, panelSilhouette, greenEmblem } from '../artgen/identity-art';
import { fairwayYardage } from './yardage';
import { setSecondLayer, originalSecondLayers } from '../patches/australia-picture';
import { BigFont, AsciiFont } from '../artgen/font';
import { textArt, textColors, stack, trim } from '../artgen/text-art';
import { hudLabel, parRow, harvest, harvestTotals, completeDigits, HUD_YARD_CELLS, HUD_PAR_CELL, PAR_ROW_CELLS, type GlyphSet } from '../artgen/digits';
import { decodePng, base64ToBytes } from '../artgen/png';
import {
  identityFrames, stripNudges, cardRecords, panelRecords, LOGO_PALETTES, HOLE_PICTURE_PALETTE, STRIP_PALETTE,
  PANEL_MAP_PALETTE, PANEL_LABEL_PALETTE, CARD_NAME_PALETTE, PAR_ROWS, COURSE_INTRO_RECORDS, COURSE_INTRO_STRIDE,
  SCENERY_MAPS, SCENERY_PALETTES, PANEL_LABEL_X, PANEL_LABEL_Y, PANEL_MAP_X, PANEL_MAP_Y, type IdentityFrameSlot,
} from './tables';
import { writeBestScoreName, writeMemcardName, writeYardage, readYardage, formatYardage } from './names';
import { THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, frameThumbnail, prepareThumbnail, storeThumbnailPalette } from './thumbnail';
import { buildTileRefIndex, exclusiveTiles, spareBlankTiles, knownBlankTile } from './tiles';

export type PictureKey = string; // 'holePicture/1'..'/18', 'strip/N', 'hudLabel/N', 'parRow/front|back', 'banner/stroke|match', 'logo/emblem|text', 'panel/map|label', 'card/photo|name'

export interface IdentityOptions {
  /** best-score table name and card name, 1..8 chars (A-Z 0-9 space . - ') */
  shortName: string;
  /** memory-card name, centre-panel label, banner text; 1..12 chars */
  label: string;
  /** tournament titles (art only); defaults built from the label */
  strokeTitle?: string;
  matchTitle?: string;
  /** the slot's 18 holes (defaults to what the slot holds in the working P1) */
  holes?: Hole[];
  /** yardage per hole (index 0 = hole 1); missing entries are computed */
  yardages?: (number | undefined)[];
  /** user pictures per picture key: decoded RGBA, or an artwork UserAsset (first frame used) */
  overrides?: Record<PictureKey, RgbaImage | UserAsset>;
  /** hole used for the card photo, emblem and panel map (1-based, default 1) */
  featuredHole?: number;
  /** card photo camera turn in 1/16 turns left (-) or right (+) of the tee->green line */
  cameraAngle?: number;
  dither?: Dither;
  /** picture keys to leave as they are */
  keep?: PictureKey[];
  /**
   * original course (0 USA, 1 Germany, 2 Japan, 3 Australia) whose scenery the course intro and
   * best-score screens show for this slot (default: leave as it is). Pass the slot's visual theme.
   */
  sceneryCourse?: number;
}

export interface IdentityContext {
  /** P1 free space (e.g. built from the export report's pool.freeRanges). Default: the zero tail of the banked half. */
  alloc?: FreeSpaceAllocator;
  /** also use long runs of blank, unreferenced tiles when the slot's own tiles run out (not proven unused) */
  allowSpareTiles?: boolean;
}

export interface PictureReport { key: PictureKey; frame: number; inPlace: boolean; bytes: number; tiles: number; palette: number; width: number; height: number; source: 'generated' | 'override' }

export interface IdentityReport {
  slot: number;
  names: { shortName: string; label: string; memcardAddr: number; yardages: string[] };
  pictures: PictureReport[];
  tiles: { poolCapacity: number; written: number; deduplicated: number; spareUsed: number };
  bytesAllocated: number;
  palettes: { addr: number; from: number; to: number }[];
  /** best-score picture patch hook address when it was installed or updated */
  pictureHook?: number;
  warnings: string[];
}

const DEFAULT_TAIL = { start: 0x250000, end: 0x300000 };

/** Default P1 space: the zero tail of the banked half, shrunk to what is still zero. */
export function defaultIdentityAllocator(p1: P1Image): FreeSpaceAllocator {
  let end = DEFAULT_TAIL.end;
  let start = end;
  while (start > DEFAULT_TAIL.start && p1.u8(start - 1) === 0) start--;
  // keep a margin after whatever precedes the zero run
  start = Math.min(end, (start + 0x100 + 0xf) & ~0xf);
  return new FreeSpaceAllocator(start < end ? [{ start, end }] : []);
}

function overrideImage(o: RgbaImage | UserAsset): RgbaImage {
  if ('data' in o) return o;
  const f = o.frames[0];
  if (!f) throw new Error('artwork asset ' + o.name + ' has no picture');
  return decodePng(base64ToBytes(f.png));
}

function bounds(f: Frame): { left: number; top: number; right: number; bottom: number } {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of f.parts) { left = Math.min(left, p.x); top = Math.min(top, -p.y); right = Math.max(right, p.x + 16 * p.columns); bottom = Math.max(bottom, -p.y + 16 * p.rows); }
  if (!isFinite(left)) return { left: 0, top: 0, right: 16, bottom: 16 };
  return { left, top, right, bottom };
}

/** Widest banner text: the bar behind it is 256 pixels wide, and the letters should not touch its ends. */
export const BANNER_MAX_WIDTH = 244;

/** Origin that puts the middle of a picture on the middle of the art it replaces (pixels around the frame's anchor). */
export function centreOnInk(img: { width: number; height: number }, ink: { left: number; top: number; width: number; height: number }): { ox: number; oy: number } {
  return { ox: Math.round(img.width / 2 - (ink.left + ink.width / 2)), oy: Math.round(img.height / 2 - (ink.top + ink.height / 2)) };
}

interface Built { img: IndexedImage; ox: number; oy: number; palette: number; source: 'generated' | 'override' }

export function applyIdentity(rom: RomSet, slot: number, opts: IdentityOptions, ctx: IdentityContext = {}): IdentityReport {
  if (!(slot >= 0 && slot < 4)) throw new RangeError('slot must be 0..3');
  const p1 = rom.p1(), orig = rom.originalP1();
  const c1 = rom.c1, c2 = rom.c2, s1 = rom.s1;
  const oc1 = rom.original('200-c1.c1'), oc2 = rom.original('200-c2.c2');
  const warnings: string[] = [];
  const alloc = ctx.alloc ?? defaultIdentityAllocator(p1);
  const before = alloc.report().used;
  const dither = opts.dither ?? 'ordered';
  const keep = new Set(opts.keep ?? []);
  const holes = opts.holes ?? readCourse(p1, slot).holes;
  if (holes.length !== 18) throw new Error('a course needs 18 holes');
  const featured = Math.min(18, Math.max(1, opts.featuredHole ?? 1));

  // ---- names
  writeBestScoreName(p1, slot, opts.shortName);
  const memcardAddr = writeMemcardName(p1, slot, opts.label, s1, alloc);
  const yardages: string[] = [];
  holes.forEach((h, i) => { const y = opts.yardages?.[i] ?? fairwayYardage(p1, h); writeYardage(p1, slot, i + 1, y); yardages.push(formatYardage(y)); });

  // ---- glyphs harvested from the original art
  const hudGlyphs: GlyphSet = new Map(), parGlyphs: GlyphSet = new Map(), totalGlyphs: GlyphSet = new Map();
  for (let c = 0; c < 4; c++) {
    const oh = readCourse(orig, c).holes;
    const ofr = identityFrames(orig, c);
    for (let h = 1; h <= 18; h++) {
      const fb = ofr.find(f => f.key === 'hudLabel/' + h)!;
      const { img } = frameToIndexed(parseFrame(orig, fb.frame), oc1, oc2);
      harvest(hudGlyphs, img, HUD_YARD_CELLS, readYardage(orig, c, h));
      harvest(hudGlyphs, img, [HUD_PAR_CELL], String(oh[h - 1]!.par));
    }
    for (const half of [0, 1]) {
      const { img } = frameToIndexed(parseFrame(orig, orig.u32(PAR_ROWS + 8 * c + 4 * half)), oc1, oc2);
      const pars = oh.slice(half * 9, half * 9 + 9).map(h => h.par);
      harvest(parGlyphs, img, PAR_ROW_CELLS, pars.join(''));
      const total = half ? oh.reduce((s, h) => s + h.par, 0) : pars.reduce((s, p) => s + p, 0);
      harvestTotals(totalGlyphs, img, total);
    }
  }
  // digits the original frames never show (a scorecard total of 71, a par 6): drawn from the other
  // harvested digit styles or the game's 8x8 font, in the target style's box and ink colour
  {
    const plain = new AsciiFont(s1, 0);
    const font: GlyphSet = new Map();
    for (const ch of '0123456789') { const g = plain.glyph(ch); if (!g.width) continue; const c = new Uint8Array(8 * g.height); for (let y = 0; y < g.height; y++) for (let x = 0; x < g.width; x++) c[y * 8 + x] = g.levels[y * g.width + x]!; font.set(ch, c); }
    const src = (glyphs: GlyphSet, h = 6) => ({ glyphs, h });
    const widest = (s: GlyphSet) => Math.max(7, ...[...s.values()].map(v => v.length / 6));
    completeDigits(totalGlyphs, [src(parGlyphs), src(hudGlyphs), src(font, 8)], 6, Math.min(8, widest(totalGlyphs)));
    completeDigits(parGlyphs, [src(totalGlyphs), src(hudGlyphs), src(font, 8)], 6, 7);
    completeDigits(hudGlyphs, [src(parGlyphs), src(totalGlyphs), src(font, 8)], 6, 7);
  }

  // ---- what gets replaced, and the tiles that frees
  const slots = identityFrames(p1, slot).filter(s => !keep.has(s.key));
  const origSlots = new Map(identityFrames(orig, slot).map(s => [s.key, s] as [string, IdentityFrameSlot]));
  const idx = buildTileRefIndex(p1);
  // art of this slot that an export already disconnected (e.g. strips of the holes it replaced)
  const current = new Set(slots.map(s => s.frame));
  const orphans = [...origSlots.values()].filter(o => !keep.has(o.key) && !current.has(o.frame)).map(o => ({ frame: o.frame, ptrAddr: [] as number[] }));
  const excl = exclusiveTiles(p1, idx, [...slots, ...orphans]);
  for (const o of orphans) excl.skippedFrames = excl.skippedFrames.filter(f => f !== o.frame);
  const pool = new TilePool(c1, c2, excl.tiles, knownBlankTile(c1, c2, idx));
  let spareAdded = 0;
  const frameUse = new Map<number, number>();
  for (const s of slots) frameUse.set(s.frame, (frameUse.get(s.frame) ?? 0) + 1);
  const skipped = new Set(excl.skippedFrames);

  // ---- picture inputs
  const cache = new TerrainColorCache(p1, c1, c2);
  const ccs: CellColors[] = holes.map(h => holeCellColors(cache, h));
  const big = new BigFont(s1), small = new AsciiFont(s1);
  const pal = (i: number) => bankPaletteRgb(p1, i);
  const origFrame = (key: string) => { const o = origSlots.get(key)!; return parseFrame(orig, o.frame); };
  const centred = (img: IndexedImage, key: string): { ox: number; oy: number } => {
    const b = bounds(origFrame(key));
    return { ox: Math.round(img.width / 2 - (b.left + b.right) / 2), oy: Math.round(img.height / 2 - (b.top + b.bottom) / 2) };
  };
  const palettes: { addr: number; from: number; to: number }[] = [];
  const setPalette = (addr: number, to: number) => { const from = p1.u16(addr); if (from !== to) { p1.w16(addr, to); palettes.push({ addr, from, to }); } };
  const ov = (key: string) => opts.overrides?.[key];
  const fromRgba = (key: string, rgba: RgbaImage, palette: number | 'best', place: 'centre' | { ox: number; oy: number }, fit?: { w: number; h: number }): Built => {
    let src = rgba;
    const o = ov(key);
    if (o) { src = overrideImage(o); if (fit && (src.width > fit.w || src.height > fit.h)) warnings.push(key + ': override larger than the original art (' + src.width + 'x' + src.height + ')'); }
    const pi = palette === 'best' ? bestBankPalette(p1, src).index : palette;
    const img = quantize(src, pal(pi), dither);
    const at = place === 'centre' ? centred(img, key) : place;
    return { img, ...at, palette: pi, source: o ? 'override' : 'generated' };
  };

  // The banner lies in a coloured bar on the scorecard. The original letters sit in the middle of that bar, but
  // not in the middle of their two rows of tiles, so ours are centred on the letters, not on the tiles.
  const inBar = (img: IndexedImage, key: string): { ox: number; oy: number } => {
    const o = frameToIndexed(origFrame(key), oc1, oc2), ink = trim(o.img);
    return centreOnInk(img, { left: -o.ox + ink.dx, top: -o.oy + ink.dy, width: ink.img.width, height: ink.img.height });
  };
  const title = (t: string, key: string, palette: number): Built => {
    const b = bounds(origFrame(key));
    const o = ov(key);
    if (o) { const r = fromRgba(key, overrideImage(o), palette, 'centre'); return { ...r, ...inBar(r.img, key) }; }
    const img = trim(textArt(big, t, textColors(pal(palette)), { maxWidth: Math.max(160, Math.min(BANNER_MAX_WIDTH, b.right - b.left + 32)) })).img;
    return { img, ...inBar(img, key), palette, source: 'generated' };
  };

  // flat map colours like the original pictures: strips learned from the original strips, hole pictures
  // from the picture palette's entries nearest to plain golf-map colours
  let stripStyle: MapStyle | undefined, pictureStyle: MapStyle | undefined;
  const getStripStyle = () => stripStyle ??= learnStripStyle(orig, oc1, oc2, pal(STRIP_PALETTE));
  const getPictureStyle = () => pictureStyle ??= styleFromPalette(pal(HOLE_PICTURE_PALETTE));
  const gens = new Map<string, () => Built>();
  for (let h = 1; h <= 18; h++) {
    const hole = holes[h - 1]!, cc = ccs[h - 1]!;
    gens.set('holePicture/' + h, () => {
      const b = bounds(origFrame('holePicture/' + h));
      const w = Math.min(192, b.right - b.left), hh = Math.min(200, b.bottom - b.top);
      return fromRgba('holePicture/' + h, holePicture(cc, hole, Math.max(120, w - 8), Math.max(80, Math.min(hh, 128)), 6, getPictureStyle()), HOLE_PICTURE_PALETTE, 'centre');
    });
    gens.set('strip/' + h, () => fromRgba('strip/' + h, holeStrip(cc, 20, getStripStyle(), hole.objects.filter(o => TREE_TYPES.has(o.type))), STRIP_PALETTE, { ox: 1, oy: 1 }));
    gens.set('hudLabel/' + h, () => {
      const o = frameToIndexed(origFrame('hudLabel/' + h), oc1, oc2);
      const r = hudLabel(o.img, hudGlyphs, yardages[h - 1]!, hole.par);
      if (r.missing.length) warnings.push('hudLabel/' + h + ': no digit art for ' + r.missing.join(','));
      return { img: r.img, ox: o.ox, oy: o.oy, palette: slots.find(s => s.key === 'hudLabel/' + h)?.palette ?? 0x19, source: 'generated' };
    });
  }
  for (const [half, name] of [[0, 'front'], [1, 'back']] as const) gens.set('parRow/' + name, () => {
    const key = 'parRow/' + name;
    const o = frameToIndexed(origFrame(key), oc1, oc2);
    const pars = holes.slice(half * 9, half * 9 + 9).map(h => h.par);
    const total = half ? holes.reduce((s, h) => s + h.par, 0) : pars.reduce((s, p) => s + p, 0);
    const r = parRow(o.img, parGlyphs, totalGlyphs, pars, total);
    if (r.missing.length) warnings.push(key + ': no digit art for ' + r.missing.join(','));
    return { img: r.img, ox: o.ox, oy: o.oy, palette: slots.find(s => s.key === key)!.palette!, source: 'generated' };
  });
  const L = opts.label.toUpperCase();
  gens.set('banner/stroke', () => title(opts.strokeTitle ?? L + ' OPEN', 'banner/stroke', slots.find(s => s.key === 'banner/stroke')!.palette!));
  gens.set('banner/match', () => title(opts.matchTitle ?? L + ' MATCH PLAY', 'banner/match', slots.find(s => s.key === 'banner/match')!.palette!));
  gens.set('logo/text', () => {
    const key = 'logo/text', palette = slots.find(s => s.key === key)!.palette!;
    const o = ov(key); if (o) return fromRgba(key, overrideImage(o), palette, 'centre');
    const b = bounds(origFrame(key)); const col = textColors(pal(palette));
    const img = trim(stack([textArt(big, opts.shortName, col, { maxWidth: Math.max(64, b.right - b.left) }), textArt(small, 'GOLF COURSE', col, { maxWidth: Math.max(64, b.right - b.left), shadow: false })], 0)).img;
    return { img, ...centred(img, key), palette, source: 'generated' };
  });
  gens.set('logo/emblem', () => {
    const b = bounds(origFrame('logo/emblem'));
    // the featured green with its flag, as wide as the original emblem (it sits behind the logo text)
    const w = Math.max(48, Math.min(112, b.right - b.left)), hh = Math.max(32, Math.min(56, b.bottom - b.top));
    const img = greenEmblem(ccs[featured - 1]!, holes[featured - 1]!, w, hh);
    return fromRgba('logo/emblem', img, ov('logo/emblem') ? 'best' : pickPalette(p1, img, 'emblem'), 'centre');
  });
  let panelPin: [number, number] | undefined;
  gens.set('panel/map', () => {
    const b = bounds(origFrame('panel/map'));
    const sil = panelSilhouette(ccs[featured - 1]!, holes[featured - 1]!, Math.max(64, b.right - b.left), Math.max(48, b.bottom - b.top));
    const r = fromRgba('panel/map', sil.img, PANEL_MAP_PALETTE, 'centre');
    if (r.source === 'generated') panelPin = [sil.pin[0] - r.ox, sil.pin[1] - r.oy];
    return r;
  });
  gens.set('panel/label', () => {
    const key = 'panel/label';
    const o = ov(key); if (o) return fromRgba(key, overrideImage(o), PANEL_LABEL_PALETTE, 'centre');
    const t = frameToIndexed(origFrame(key), oc1, oc2);
    const img = relabelBar(t.img, textArt(big, L, textColors(pal(PANEL_LABEL_PALETTE)), { maxWidth: t.img.width - 8 }));
    return { img, ox: t.ox, oy: t.oy, palette: PANEL_LABEL_PALETTE, source: 'generated' };
  });
  gens.set('card/photo', () => {
    const b = bounds(origFrame('card/photo'));
    const o = ov('card/photo');
    if (o) {
      // the user's course thumbnail: framed to the card, with 15 colours of its own when a palette fits in free space
      const src = frameThumbnail(overrideImage(o));
      const t = prepareThumbnail(src, 'data' in o ? dither : o.dither);
      const own = storeThumbnailPalette(p1, t.palette, alloc, 'slot ' + slot + ' thumbnail palette');
      if (own !== undefined) return { img: t.img, ox: -b.left, oy: -b.top, palette: own, source: 'override' };
      warnings.push('card/photo: no room for the thumbnail\'s own colours; the closest palette of the game is used');
      const pi = bestBankPalette(p1, src).index;
      return { img: quantize(src, pal(pi), dither), ox: -b.left, oy: -b.top, palette: pi, source: 'override' };
    }
    const w = THUMBNAIL_WIDTH, hh = THUMBNAIL_HEIGHT;
    const img = cardPhoto(ccs[featured - 1]!, holes[featured - 1]!, w, hh, opts.cameraAngle ?? 0);
    return fromRgba('card/photo', img, pickPalette(p1, img, 'photo'), { ox: -b.left, oy: -b.top });
  });
  gens.set('card/name', () => {
    const key = 'card/name';
    const o = ov(key); if (o) return fromRgba(key, overrideImage(o), CARD_NAME_PALETTE, 'centre');
    const b = bounds(origFrame(key));
    const img = trim(textArt(big, opts.shortName, textColors(pal(CARD_NAME_PALETTE)), { maxWidth: Math.max(72, b.right - b.left) })).img;
    return { img, ...centred(img, key), palette: CARD_NAME_PALETTE, source: 'generated' };
  });

  // ---- build all pictures first (generation reads original art), then write
  const built: { slot: IdentityFrameSlot; b: Built }[] = [];
  for (const s of slots) {
    const g = gens.get(s.key);
    if (!g) continue;
    built.push({ slot: s, b: g() });
  }
  const pictures: PictureReport[] = [];
  for (const { slot: s, b } of built) {
    let res;
    for (;;) {
      try { res = buildFrame(b.img, b.ox, b.oy, pool); break; }
      catch (e) {
        if (e instanceof TileBudgetError && ctx.allowSpareTiles && !spareAdded) {
          const spare = spareBlankTiles(c1, c2, idx); pool.addFree(spare); spareAdded = spare.length;
          warnings.push('used spare blank tiles (not proven unused) for ' + s.key);
          continue;
        }
        throw e;
      }
    }
    const cur = parseFrame(p1, s.frame);
    const inBank = s.frame >= FRAME_BANK_START && s.frame < FRAME_BANK_END;
    const canInPlace = inBank && !skipped.has(s.frame) && frameUse.get(s.frame) === 1 && res.bytes.length <= cur.size;
    let addr = s.frame;
    if (canInPlace) {
      p1.write(addr, res.bytes);
      for (let a = addr + res.bytes.length; a < addr + cur.size; a++) p1.w8(a, 0);
    } else {
      addr = alloc.alloc(res.bytes.length, 2, 'slot ' + slot + ' ' + s.key);
      p1.write(addr, res.bytes);
      for (const pa of s.ptrAddr) p1.w32(pa, addr);
    }
    pictures.push({ key: s.key, frame: addr, inPlace: canInPlace, bytes: res.bytes.length, tiles: res.tiles, palette: b.palette, width: b.img.width, height: b.img.height, source: b.source });
    // palettes chosen by best fit go where the game reads them
    if (s.key === 'logo/emblem') { setPalette(LOGO_PALETTES + 4 * slot, b.palette); for (const r of panelRecords(p1, slot, orig)) setPalette(r.addr + 0x14, b.palette); }
    if (s.key === 'card/photo') for (const r of cardRecords(p1, slot)) setPalette(r.addr + 0xc, b.palette);
  }
  // hole-intro strip nudges were tuned for the original art
  if (!keep.has('strip/1')) for (const n of stripNudges(p1, slot)) if (n.dx) p1.w16(n.addr + 2, 0);

  // centre-panel label: move it so its arrow points at the dot on the generated map
  const labelBuilt = built.find(x => x.slot.key === 'panel/label');
  if (panelPin && labelBuilt) {
    const tip = arrowTip(labelBuilt.b.img);
    if (tip) {
      const lx = Math.max(0x70, Math.min(0xd0, PANEL_MAP_X + panelPin[0] - (tip[0] - labelBuilt.b.ox)));
      const ly = Math.max(0x150, Math.min(0x1a0, PANEL_MAP_Y - panelPin[1] + (tip[1] - labelBuilt.b.oy)));
      for (const r of panelRecords(p1, slot, orig)) { p1.w16(r.addr + PANEL_LABEL_X, lx); p1.w16(r.addr + PANEL_LABEL_Y, ly); }
    }
  }

  // ---- scenery of the course intro and best-score screens
  let pictureHook: number | undefined;
  if (opts.sceneryCourse !== undefined) {
    const t = opts.sceneryCourse;
    if (!(t >= 0 && t < 4)) throw new RangeError('sceneryCourse must be 0..3');
    for (let i = 0; i < COURSE_INTRO_STRIDE; i += 2) p1.w16(COURSE_INTRO_RECORDS + COURSE_INTRO_STRIDE * slot + i, orig.u16(COURSE_INTRO_RECORDS + COURSE_INTRO_STRIDE * t + i));
    p1.w32(SCENERY_MAPS + 4 * slot, orig.u32(SCENERY_MAPS + 4 * t));
    p1.w32(SCENERY_PALETTES + 4 * slot, orig.u32(SCENERY_PALETTES + 4 * t));
    pictureHook = setSecondLayer(p1, orig, slot, originalSecondLayers(orig)[t]!, size => alloc.alloc(size, 2, 'best-score picture patch'));
  }

  return {
    slot,
    names: { shortName: opts.shortName, label: opts.label, memcardAddr, yardages },
    pictures,
    tiles: { poolCapacity: pool.capacity, written: pool.written.length, deduplicated: pool.reused, spareUsed: Math.max(0, pool.written.length - excl.tiles.size) },
    bytesAllocated: alloc.report().used - before,
    palettes,
    pictureHook,
    warnings,
  };
}

/** Best bank palette among those that have the colours a picture must show (falls back to any). */
function pickPalette(p1: P1Image, img: RgbaImage, need: 'emblem' | 'photo'): number | 'best' {
  const cands: number[] = [];
  for (let i = 0; i < PALETTE_BANK_COUNT; i++) {
    const pal = bankPaletteRgb(p1, i).slice(1);
    const red = pal.some(c => c[0] > 180 && c[1] < 90 && c[2] < 90);
    const white = pal.some(c => c[0] > 220 && c[1] > 220 && c[2] > 220);
    const sky = pal.some(c => c[2] > 200 && c[2] > c[0] + 60);
    const greens = pal.filter(c => c[1] > c[0] + 30 && c[1] > c[2] + 30).length;
    if (need === 'emblem' ? red && white && greens >= 3 : sky && greens >= 4 && (red || white)) cands.push(i);
  }
  return cands.length ? bestBankPalette(p1, img, cands).index : 'best';
}

/** Lowest point of a label's arrow: centre of the bottom-most opaque row (frame pixel coords). */
function arrowTip(img: IndexedImage): [number, number] | undefined {
  for (let y = img.height - 1; y >= 0; y--) {
    let s = 0, n = 0;
    for (let x = 0; x < img.width; x++) if (img.px[y * img.width + x]) { s += x; n++; }
    if (n) return [Math.round(s / n), y];
  }
  return undefined;
}

/** Replace the text on a label bar: rows that are (almost) full width are the bar. */
function relabelBar(tpl: IndexedImage, text: IndexedImage): IndexedImage {
  const W = tpl.width, H = tpl.height;
  const out = { width: W, height: H, px: tpl.px.slice() };
  const full: number[] = [];
  for (let y = 0; y < H; y++) { let n = 0; for (let x = 0; x < W; x++) if (tpl.px[y * W + x]) n++; if (n >= W * 0.7) full.push(y); }
  if (!full.length) return out;
  const y0 = full[0]!, y1 = full[full.length - 1]!;
  // clear the bar's interior to the colour of its 3rd column on each row (removes the old text)
  for (let y = y0; y <= y1; y++) {
    let l = 0; while (l < W && !tpl.px[y * W + l]) l++;
    let r = W - 1; while (r > 0 && !tpl.px[y * W + r]) r--;
    const c = tpl.px[y * W + Math.min(r, l + 3)]!;
    for (let x = l + 4; x <= r - 4; x++) out.px[y * W + x] = c;
  }
  // clear anything above the bar that is not bar (old text overhang), keep below (arrow)
  for (let y = 0; y < y0; y++) for (let x = 0; x < W; x++) out.px[y * W + x] = 0;
  const tx = Math.floor((W - text.width) / 2), ty = Math.floor((y0 + y1 + 1) / 2 - text.height / 2);
  for (let y = 0; y < text.height; y++) for (let x = 0; x < text.width; x++) {
    const v = text.px[y * text.width + x]!; const X = tx + x, Y = ty + y;
    if (v && X >= 0 && Y >= 0 && X < W && Y < H) out.px[Y * W + X] = v;
  }
  return out;
}
