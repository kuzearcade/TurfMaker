/**
 * Custom (user-made) objects: picture -> tiles + frame + palette, and the export step that writes
 * them into the ROM with the override table and hooks of ./patches-objects.ts.
 */
import type { P1Image } from '../rom/p1';
import type { FreeSpaceAllocator } from '../rom/alloc';
import type { UserAsset } from '../model/asset';
import type { Rgb5Color } from '../gfx/palette';
import { readBankPalette, PALETTE_BANK_COUNT, rgb5ToGameWord } from '../gfx/palette';
import { neoWordToRgb, rgb5ToNeoWord, type RGB } from '../gfx/neocolor';
import type { RgbaImage } from '../gfx/image';
import { decodePng, base64ToBytes } from '../artgen/png';
import type { IndexedImage } from '../artgen/indexed';
import { indexedToRgba } from '../artgen/indexed';
import { buildFrame, TilePool } from '../artgen/frame-build';
import { buildTileRefIndex, spareBlankTiles, knownBlankTile } from '../identity/tiles';
import { toIndexed, type DitherMode } from './quantize';
import {
  checkObjectSites, overlayInsertTarget, buildFrameHook, buildNoHitHook, siteBytes, encodeOverrideTable, paletteBankFor,
  FRAME_SITE, NOHIT_SITE, NOHIT_FLAG, PALETTE_BASE, type OverrideEntry,
  TEEVIEW_SITE, TEEVIEW_LADDERS, teeViewSiteOk, buildTeeViewHook, OVERLAY_SITE, buildOverlaySkipHook,
} from './patches-objects';
import { parseFrame } from '../gfx/frame';
import { CodeBuf } from '../patches/m68k';

/** Game object types a custom object can borrow its behaviour from (all share the hooked tree handler). */
export const CUSTOM_OBJECT_TYPES = [4, 5, 0x0a] as const;
/**
 * Pixels the overhead handler moves the sprite down by, per type (types 4 and 5 subtract 14 from
 * the sprite's hardware y, which counts upwards). The frame is built 14 rows taller above the anchor
 * to compensate, so the picture's anchor sits on the record point for every type (checked in MAME).
 */
export const TYPE_DROP: Readonly<Record<number, number>> = { 4: 14, 5: 14, 0x0a: 0 };

export interface PreparedObject {
  id: string;
  gameType: number;
  decoration: boolean;
  img: IndexedImage;
  palette: Rgb5Color[];
  anchor: { x: number; y: number };
}

export class CustomAssetError extends Error {}

/** Instruction addresses whose 32-bit immediate is the default (overhead) frame of each tree type. */
const DEFAULT_FRAME_OPERAND: Readonly<Record<number, number>> = { 4: 0x30da, 5: 0x30e8, 0x0a: 0x30f6 };

export interface LadderStep { frame: number; threshold: number; top: number }

/** The 3D view's frame ladder of a type, read from the ROM (ends with the 0x7FFFFFFF entry). */
export function teeViewLadder(p1: P1Image, type: number): LadderStep[] {
  const start = p1.u32(TEEVIEW_LADDERS + 8 * type + 4);
  const out: LadderStep[] = [];
  for (let a = start, i = 0; i < 96; i++, a += 8) {
    const frame = p1.u32(a), threshold = p1.u32(a + 4);
    const f = parseFrame(p1, frame);
    out.push({ frame, threshold, top: Math.max(1, ...f.parts.map(p => p.y)) });
    if (threshold === 0x7fffffff) return out;
  }
  throw new CustomAssetError('3D view ladder of type ' + type + ' has no end marker');
}

/** Height above the anchor of a type's overhead frame. */
export function overheadTop(p1: P1Image, type: number): number {
  const op = DEFAULT_FRAME_OPERAND[type];
  if (op === undefined) throw new CustomAssetError('no default frame for type ' + type);
  return Math.max(1, ...parseFrame(p1, p1.u32(op + 2)).parts.map(p => p.y));
}

/** Nearest-neighbour scale of an indexed picture (pixel art stays crisp). */
export function scaleIndexed(img: IndexedImage, s: number): IndexedImage {
  const w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s));
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(img.height - 1, Math.floor((y + 0.5) / s));
    for (let x = 0; x < w; x++) px[y * w + x] = img.px[sy * img.width + Math.min(img.width - 1, Math.floor((x + 0.5) / s))]!;
  }
  return { width: w, height: h, px };
}

/**
 * Scales for the 3D view: the base type's ladder relative to its overhead frame, capped at maxScale
 * and snapped to steps of sqrt(2) so only a few distinct frames are stored.
 */
export function teeViewScales(ladder: LadderStep[], top: number, maxScale = 4): { scales: number[]; pick: number[] } {
  const steps: number[] = [];
  for (let s = maxScale; s >= 1 / 8; s /= Math.SQRT2) steps.push(s);
  const pick = ladder.map(l => {
    const want = Math.min(maxScale, l.top / top);
    let best = 0;
    steps.forEach((s, i) => { if (Math.abs(Math.log(s / want)) < Math.abs(Math.log(steps[best]! / want))) best = i; });
    return best;
  });
  return { scales: steps, pick };
}

/** Behaviour of an asset as an object: which game type it borrows and whether it collides. */
export function objectBehaviour(a: UserAsset): { gameType: number; decoration: boolean } {
  const b = a.behaviour;
  if (b.kind !== 'obstacle' && b.kind !== 'decoration') throw new CustomAssetError('asset ' + a.id + ' is not an object (behaviour ' + b.kind + ')');
  const gameType = (CUSTOM_OBJECT_TYPES as readonly number[]).includes(b.gameType) ? b.gameType : 0x0a;
  return { gameType, decoration: b.kind === 'decoration' };
}

/** Decode, quantise and keep the first frame (the game draws objects with one still frame). */
export function prepareObject(a: UserAsset, decode: (b64: string) => RgbaImage = b => decodePng(base64ToBytes(b))): PreparedObject {
  if (a.kind !== 'object') throw new CustomAssetError('asset ' + a.id + ' has kind ' + a.kind + ', expected object');
  const f = a.frames[0];
  if (!f) throw new CustomAssetError('asset ' + a.id + ' has no frames');
  const rgba = decode(f.png);
  if (rgba.width > 256 || rgba.height > 256) throw new CustomAssetError('asset ' + a.id + ' is larger than 256x256 pixels');
  const dither: DitherMode = a.dither;
  const { img, palette } = toIndexed(rgba, { transparent: a.transparent, dither });
  const beh = objectBehaviour(a);
  return { id: a.id, ...beh, img, palette, anchor: { x: a.anchor.x, y: a.anchor.y } };
}

/** Display colours as the hardware would show them (uses the game's own RGB555 table when a P1 is given). */
export function hardwareColours(palette: Rgb5Color[], p1?: P1Image): RGB[] {
  return palette.map(c => neoWordToRgb(p1 ? rgb5ToGameWord(p1, c) : rgb5ToNeoWord(c.r, c.g, c.b)));
}

/** Hardware-accurate RGBA preview of a prepared object. */
export function previewObject(o: PreparedObject, p1?: P1Image): RgbaImage {
  return indexedToRgba(o.img, hardwareColours(o.palette, p1));
}

/** Bank palette identical to the given one (all 15 visible colours), if any. */
export function findIdenticalBankPalette(p1: P1Image, pal: Rgb5Color[]): number | undefined {
  outer: for (let i = 0; i < PALETTE_BANK_COUNT; i++) {
    const b = readBankPalette(p1, i);
    for (let k = 1; k < 16; k++) { const x = b[k]!, y = pal[k]!; if (x.r !== y.r || x.g !== y.g || x.b !== y.b) continue outer; }
    return i;
  }
  return undefined;
}

export function encodePalette(pal: Rgb5Color[]): Uint8Array {
  const out = new Uint8Array(64);
  pal.slice(0, 16).forEach((c, k) => { out[4 * k] = c.r & 31; out[4 * k + 1] = c.g & 31; out[4 * k + 2] = c.b & 31; });
  return out;
}

/** One placed custom object record (after hole placement). */
export interface CustomRecord { slot: number; hole: number; index: number; record: number; asset: string }

export interface CustomObjectsReport {
  issues: { level: 'error' | 'warning'; code: string; message: string; slot?: number; hole?: number }[];
  assets: { id: string; frame: number; bank: number; tiles: number; newTiles: number; frameBytes: number; paletteAddr?: number; ladder?: number; teeFrames?: number; teeBytes?: number }[];
  records: number;
  tilesUsed: number;
  tilesFree: number;
  p1Bytes: number;
  patched: boolean;
}

/**
 * Write the custom objects. 'records' lists every custom record with its final ROM address;
 * 'assets' resolves an asset id. c1/c2 are working copies that receive the new tiles.
 * Records of decorations must already carry NOHIT_FLAG (the bridge sets it).
 */
export function applyCustomObjects(base: P1Image, image: P1Image, c1: Uint8Array, c2: Uint8Array, records: CustomRecord[],
  assets: ReadonlyMap<string, UserAsset>, pool: FreeSpaceAllocator,
  opts: { decode?: (b64: string) => RgbaImage; teeView?: boolean; teeViewMaxScale?: number; /** the export's shared tile pool (default: one of its own) */ tiles?: TilePool } = {}): CustomObjectsReport {
  const rep: CustomObjectsReport = { issues: [], assets: [], records: records.length, tilesUsed: 0, tilesFree: 0, p1Bytes: 0, patched: false };
  if (!records.length) return rep;
  try { checkObjectSites(base); } catch (e) { rep.issues.push({ level: 'error', code: 'custom-site', message: (e as Error).message }); return rep; }
  const alloc = (size: number, align: number, label: string, min = 0): number | undefined => {
    // palettes must sit at or above the palette bank base; try until an address qualifies
    const tried: number[] = [];
    let a: number | undefined;
    for (;;) {
      a = pool.tryAlloc(size, align, label);
      if (a === undefined || a >= min) break;
      tried.push(a);
    }
    for (const t of tried) pool.release(t);
    if (a !== undefined) rep.p1Bytes += size;
    return a;
  };
  // tiles: the shared pool, or blank unreferenced runs outside the terrain range
  const tilePool = opts.tiles ?? (() => { const idx = buildTileRefIndex(base); return new TilePool(c1, c2, spareBlankTiles(c1, c2, idx), knownBlankTile(c1, c2, idx)); })();
  const writtenBefore = tilePool.written.length;
  const teeView = opts.teeView !== false && teeViewSiteOk(base);
  if (opts.teeView !== false && !teeView) rep.issues.push({ level: 'warning', code: 'custom-teeview', message: 'the 3D view hook site is not original; custom objects keep the base type\'s 3D picture' });
  const placed = new Map<string, { frame: number; bank: number; ladder?: number }>();
  for (const id of [...new Set(records.map(r => r.asset))].sort()) {
    const a = assets.get(id);
    if (!a) { rep.issues.push({ level: 'error', code: 'custom-missing', message: 'custom asset "' + id + '" is used but not supplied' }); continue; }
    let o: PreparedObject;
    try { o = prepareObject(a, opts.decode); } catch (e) { rep.issues.push({ level: 'error', code: 'custom-asset', message: (e as Error).message }); continue; }
    const before = tilePool.written.length;
    let built;
    try { built = buildFrame(o.img, o.anchor.x, o.anchor.y + (TYPE_DROP[o.gameType] ?? 0), tilePool); }
    catch (e) { rep.issues.push({ level: 'error', code: 'custom-tiles', message: 'asset ' + id + ': ' + (e as Error).message }); continue; }
    const frame = alloc(built.bytes.length, 2, 'custom frame ' + id);
    if (frame === undefined) { rep.issues.push({ level: 'error', code: 'custom-space', message: 'no ROM space for the frame of asset ' + id }); continue; }
    image.write(frame, built.bytes);
    let bank = findIdenticalBankPalette(base, o.palette);
    let paletteAddr: number | undefined;
    if (bank === undefined) {
      // the allocator reads 0xAD730 + d1*64, so the palette must sit at an address congruent to 0xAD730 mod 64
      const block = alloc(128, 16, 'custom palette ' + id, PALETTE_BASE);
      paletteAddr = block === undefined ? undefined : block + ((PALETTE_BASE - block) % 64 + 64) % 64;
      if (paletteAddr === undefined) { rep.issues.push({ level: 'error', code: 'custom-space', message: 'no ROM space for the palette of asset ' + id }); continue; }
      image.write(paletteAddr, encodePalette(o.palette));
      bank = paletteBankFor(paletteAddr);
    }
    // 3D view: pre-scaled frames following the base type's own ladder
    let ladderAddr: number | undefined, teeFrames = 0, teeBytes = 0;
    if (teeView) {
      try {
        const ladder = teeViewLadder(base, o.gameType);
        const { scales, pick } = teeViewScales(ladder, overheadTop(base, o.gameType), opts.teeViewMaxScale ?? 4);
        const frames = new Map<number, number>();
        for (const i of [...new Set(pick)].sort((a, b) => a - b)) {
          const s = scales[i]!;
          const b = buildFrame(scaleIndexed(o.img, s), Math.round(o.anchor.x * s), Math.round(o.anchor.y * s), tilePool);
          const fa = alloc(b.bytes.length, 2, 'custom 3D frame ' + id);
          if (fa === undefined) throw new Error('no ROM space for the 3D view frames');
          image.write(fa, b.bytes); frames.set(i, fa); teeFrames++; teeBytes += b.bytes.length;
        }
        const lc = new CodeBuf(0);
        ladder.forEach((l, k) => lc.l(frames.get(pick[k]!)!).l(l.threshold));
        const lb = lc.bytes();
        ladderAddr = alloc(lb.length, 2, 'custom 3D ladder ' + id);
        if (ladderAddr === undefined) throw new Error('no ROM space for the 3D view ladder');
        image.write(ladderAddr, lb); teeBytes += lb.length;
      } catch (e) { rep.issues.push({ level: 'error', code: 'custom-tiles', message: 'asset ' + id + ' (3D view): ' + (e as Error).message }); continue; }
    }
    placed.set(id, { frame, bank, ...(ladderAddr !== undefined ? { ladder: ladderAddr } : {}) });
    rep.assets.push({ id, frame, bank, tiles: built.tiles, newTiles: tilePool.written.length - before, frameBytes: built.bytes.length,
      ...(paletteAddr !== undefined ? { paletteAddr } : {}), ...(ladderAddr !== undefined ? { ladder: ladderAddr, teeFrames, teeBytes } : {}) });
  }
  rep.tilesUsed = tilePool.written.length - writtenBefore; rep.tilesFree = tilePool.remaining;
  if (rep.issues.some(i => i.level === 'error')) return rep;
  const entries: OverrideEntry[] = records.map(r => { const p = placed.get(r.asset)!; return { record: r.record, frame: p.frame, bank: p.bank }; });
  const table = encodeOverrideTable(entries);
  const tAddr = alloc(table.length, 2, 'custom object table');
  const count = entries.length, insert = overlayInsertTarget(image);
  const fAddr = alloc(buildFrameHook(0, { addr: 0, count }).length, 2, 'custom frame hook');
  const nAddr = alloc(16, 2, 'custom no-hit hook');
  const oAddr = alloc(buildOverlaySkipHook(0, { addr: 0, count }).length, 2, 'custom overlay hook');
  if (tAddr === undefined || fAddr === undefined || nAddr === undefined || oAddr === undefined) { rep.issues.push({ level: 'error', code: 'custom-space', message: 'no ROM space for the custom object table' }); return rep; }
  image.write(tAddr, table);
  image.write(fAddr, buildFrameHook(fAddr, { addr: tAddr, count }));
  image.write(nAddr, buildNoHitHook(nAddr));
  image.write(oAddr, buildOverlaySkipHook(oAddr, { addr: tAddr, count }, insert));
  for (const s of [siteBytes(FRAME_SITE, fAddr), siteBytes(NOHIT_SITE, nAddr), siteBytes(OVERLAY_SITE, oAddr)]) image.write(s.addr, s.bytes);
  if (teeView) {
    const t3 = encodeOverrideTable(records.map(r => { const p = placed.get(r.asset)!; return { record: r.record, frame: p.ladder!, bank: p.bank }; }));
    const t3Addr = alloc(t3.length, 2, 'custom 3D table');
    const hAddr = alloc(buildTeeViewHook(0, { addr: 0, count }).length, 2, 'custom 3D hook');
    if (t3Addr === undefined || hAddr === undefined) { rep.issues.push({ level: 'error', code: 'custom-space', message: 'no ROM space for the 3D view table' }); return rep; }
    image.write(t3Addr, t3);
    image.write(hAddr, buildTeeViewHook(hAddr, { addr: t3Addr, count }));
    const s = siteBytes(TEEVIEW_SITE, hAddr); image.write(s.addr, s.bytes);
  }
  rep.tilesUsed = tilePool.written.length - writtenBefore; rep.tilesFree = tilePool.remaining;
  rep.patched = true;
  return rep;
}

export { NOHIT_FLAG };
