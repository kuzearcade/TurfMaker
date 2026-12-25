/**
 * Course thumbnail: the user's own picture on the course's card of the course select screen
 * (picture key 'card/photo'). Framing (crop or fit) to the card's fixed size, reduction to 15
 * hardware colours of its own, and a preview with the course name on top, as the game shows it.
 * Pure TS, no DOM; the card size and layout facts are in docs/format/artwork.md.
 */
import type { P1Image } from '../rom/p1';
import { createImage, type RgbaImage } from '../gfx/image';
import type { RGB } from '../gfx/neocolor';
import { bankPaletteRgb, PALETTE_BANK_COUNT, RGB555_TABLE_ADDR, type Rgb5Color } from '../gfx/palette';
import { neoWordToRgb } from '../gfx/neocolor';
import { parseFrame, type Frame } from '../gfx/frame';
import { indexedToRgba, type IndexedImage } from '../artgen/indexed';
import { BigFont } from '../artgen/font';
import { textArt, textColors, trim } from '../artgen/text-art';
import { toIndexed, type DitherMode } from '../customassets/quantize';
import { encodePalette, findIdenticalBankPalette, hardwareColours } from '../customassets/objects';
import { PALETTE_BASE, paletteBankFor } from '../customassets/patches-objects';
import type { FreeSpaceAllocator } from '../rom/alloc';
import { CARD_NAME_PALETTE, identityFrames } from './tables';

/** Picture key of the card photo. */
export const THUMBNAIL_KEY = 'card/photo';
/** Visible photo window of a card (the same on all four): 5 x 4 sprite tiles whose last 8 columns and rows stay empty, or the picture would cover the card's frame. */
export const THUMBNAIL_WIDTH = 72, THUMBNAIL_HEIGHT = 56;
export const MAX_THUMBNAIL_ZOOM = 8;

export interface ThumbnailFraming {
  /** crop: fill the card and cut what sticks out; fit: whole picture with bars in the background colour */
  mode: 'crop' | 'fit';
  /** crop only: 1 (as much as possible) .. MAX_THUMBNAIL_ZOOM */
  zoom?: number;
  /** crop only: which part to keep, 0 (left / top) .. 1 (right / bottom); default 0.5 */
  x?: number;
  y?: number;
  /** bars and transparent parts (default black) */
  background?: RGB;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Area-averaged resample of the source window (x0, y0, w, h) to outW x outH, flattened onto bg; opaque. */
export function resampleArea(src: RgbaImage, x0: number, y0: number, w: number, h: number, outW: number, outH: number, bg: RGB = [0, 0, 0]): RgbaImage {
  const out = createImage(outW, outH, bg);
  const sx = w / outW, sy = h / outH;
  for (let y = 0; y < outH; y++) for (let x = 0; x < outW; x++) {
    const ax = x0 + x * sx, bx = ax + sx, ay = y0 + y * sy, by = ay + sy;
    let r = 0, g = 0, b = 0, cover = 0;
    for (let j = Math.max(0, Math.floor(ay)); j < Math.min(src.height, by); j++) {
      const wy = Math.min(by, j + 1) - Math.max(ay, j); if (wy <= 0) continue;
      for (let i = Math.max(0, Math.floor(ax)); i < Math.min(src.width, bx); i++) {
        const wx = Math.min(bx, i + 1) - Math.max(ax, i); if (wx <= 0) continue;
        const o = (j * src.width + i) * 4, k = wx * wy * src.data[o + 3]! / 255;
        r += src.data[o]! * k; g += src.data[o + 1]! * k; b += src.data[o + 2]! * k; cover += k;
      }
    }
    const rest = Math.max(0, 1 - cover / (sx * sy)), n = sx * sy, d = (y * outW + x) * 4;
    out.data[d] = Math.round(r / n + bg[0] * rest); out.data[d + 1] = Math.round(g / n + bg[1] * rest); out.data[d + 2] = Math.round(b / n + bg[2] * rest);
  }
  return out;
}

/** The user's picture framed to the card: always THUMBNAIL_WIDTH x THUMBNAIL_HEIGHT and opaque. A picture of exactly that size is kept as it is. */
export function frameThumbnail(src: RgbaImage, f: ThumbnailFraming = { mode: 'crop' }): RgbaImage { return framePicture(src, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, f); }

/** Any picture framed to W x H, opaque (also used for the full-screen scene pictures). */
export function framePicture(src: RgbaImage, W: number, H: number, f: ThumbnailFraming = { mode: 'crop' }): RgbaImage {
  if (!(src.width > 0 && src.height > 0)) throw new Error('the picture is empty');
  const bg = f.background ?? [0, 0, 0];
  if (f.mode === 'fit') {
    const s = Math.min(W / src.width, H / src.height), w = W / s, h = H / s;
    return resampleArea(src, (src.width - w) / 2, (src.height - h) / 2, w, h, W, H, bg);
  }
  const s = Math.max(W / src.width, H / src.height) * clamp(f.zoom ?? 1, 1, MAX_THUMBNAIL_ZOOM);
  const w = W / s, h = H / s;
  return resampleArea(src, (src.width - w) * clamp(f.x ?? 0.5, 0, 1), (src.height - h) * clamp(f.y ?? 0.5, 0, 1), w, h, W, H, bg);
}

export interface PreparedThumbnail { img: IndexedImage; palette: Rgb5Color[] }

/** 15 colours of the picture's own plus the unused transparent entry. */
export function prepareThumbnail(framed: RgbaImage, dither: DitherMode): PreparedThumbnail {
  const { img, palette } = toIndexed(framed, { dither });
  return { img, palette };
}

/**
 * Bank number of the thumbnail's palette: an identical palette of the game's bank, or a new 64-byte
 * palette in free space. The game reads bank n at PALETTE_BASE + 64 n, so only free space at those
 * addresses counts. undefined = no such room.
 */
export function storeThumbnailPalette(p1: P1Image, palette: Rgb5Color[], alloc: FreeSpaceAllocator, label = 'thumbnail palette'): number | undefined {
  const same = findIdenticalBankPalette(p1, palette);
  if (same !== undefined) return same;
  for (const r of alloc.report().freeRanges) {
    const start = PALETTE_BASE + Math.max(0, Math.ceil((r.start - PALETTE_BASE) / 64)) * 64;
    if (start + 64 > r.end || (start - PALETTE_BASE) / 64 > 0xffff) continue;
    alloc.reserve(start, 64, label);
    p1.write(start, encodePalette(palette));
    return paletteBankFor(start);
  }
  return undefined;
}

/** Display colours of a palette by bank number, also for palettes an export stored past the original bank. */
export function storedPaletteRgb(p1: P1Image, bank: number): RGB[] {
  if (bank < PALETTE_BANK_COUNT) return bankPaletteRgb(p1, bank);
  const base = PALETTE_BASE + 64 * bank;
  return Array.from({ length: 16 }, (_, k) => {
    const v = ((p1.u8(base + 4 * k) & 31) << 10) | ((p1.u8(base + 4 * k + 1) & 31) << 5) | (p1.u8(base + 4 * k + 2) & 31);
    return neoWordToRgb(p1.u16(RGB555_TABLE_ADDR + 2 * v));
  });
}

/** Picture as the hardware shows it (without the course name). */
export function thumbnailRgba(t: PreparedThumbnail, p1?: P1Image): RgbaImage { return indexedToRgba(t.img, hardwareColours(t.palette, p1)); }

function box(f: Frame): { left: number; top: number; right: number; bottom: number } {
  return {
    left: Math.min(...f.parts.map(p => p.x)), top: Math.min(...f.parts.map(p => -p.y)),
    right: Math.max(...f.parts.map(p => p.x + 16 * p.columns)), bottom: Math.max(...f.parts.map(p => -p.y + 16 * p.rows)),
  };
}

export interface CardPreview { image: RgbaImage; /** where the photo sits in the image */ photo: { x: number; y: number } }

/**
 * The card as the select screen shows it: the thumbnail with the generated course name over its
 * lower edge, placed as the export places it. 'p1' and 's1' are the user's original files.
 */
export function previewCard(p1: P1Image, s1: Uint8Array, t: PreparedThumbnail, shortName: string, slot: number, background: RGB = [0, 0, 0]): CardPreview {
  const frames = identityFrames(p1, slot);
  const photo = box(parseFrame(p1, frames.find(f => f.key === THUMBNAIL_KEY)!.frame));
  const name = box(parseFrame(p1, frames.find(f => f.key === 'card/name')!.frame));
  const pal = bankPaletteRgb(p1, CARD_NAME_PALETTE);
  const text = shortName.trim() ? trim(textArt(new BigFont(s1), shortName, textColors(pal), { maxWidth: Math.max(72, name.right - name.left) })).img : undefined;
  // name position relative to the photo's top left corner (the name is centred on the original one)
  const nx = text ? Math.round((name.left + name.right) / 2 - text.width / 2) - photo.left : 0;
  const ny = text ? Math.round((name.top + name.bottom) / 2 - text.height / 2) - photo.top : 0;
  const pad = 4;
  const x0 = Math.min(0, nx) - pad, y0 = Math.min(0, ny) - pad;
  const x1 = Math.max(THUMBNAIL_WIDTH, nx + (text?.width ?? 0)) + pad, y1 = Math.max(THUMBNAIL_HEIGHT, ny + (text?.height ?? 0)) + pad;
  const image = createImage(x1 - x0, y1 - y0, background);
  const put = (src: RgbaImage, dx: number, dy: number) => {
    for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) {
      const s = (y * src.width + x) * 4; if (!src.data[s + 3]) continue;
      image.data.set(src.data.subarray(s, s + 4), ((y + dy) * image.width + x + dx) * 4);
    }
  };
  put(thumbnailRgba(t, p1), -x0, -y0);
  if (text) put(indexedToRgba(text, pal), nx - x0, ny - y0);
  return { image, photo: { x: -x0, y: -y0 } };
}
