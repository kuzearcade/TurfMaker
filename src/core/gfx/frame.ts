import type { P1Image } from '../rom/p1';
import type { RGB } from './neocolor';
import { createImage, blitIndexed, type RgbaImage } from './image';
import type { SpriteTiles } from './sprite-tile';

/**
 * Packed sprite frames ("frame bank", CPU 0x88000-0xAD730, 4444 frames).
 * Frame = {u8 partCount, u8 flags} then per part:
 *   {s16 x, s16 y, u8 columns, u8 rows, u16 tile[columns*rows]} (column-major).
 * Each part is drawn as `columns` hardware sprites side by side, each a vertical
 * strip of `rows` 16x16 tiles. The palette and flip come from the drawing
 * actor; flag bits 0/1 (h/v flip) are XORed with the actor's.
 * Part y counts upwards (hardware sprite Y convention): screen top = -y.
 */
export const FRAME_BANK_START = 0x88000;
export const FRAME_BANK_END = 0xad730;

export interface FramePart { x: number; y: number; columns: number; rows: number; tiles: Uint16Array }
export interface Frame { addr: number; flags: number; parts: FramePart[]; size: number }

export function parseFrame(p1: P1Image, addr: number): Frame {
  const count = p1.u8(addr);
  const flags = p1.u8(addr + 1);
  let a = addr + 2;
  const parts: FramePart[] = [];
  for (let i = 0; i < count; i++) {
    const x = p1.s16(a), y = p1.s16(a + 2), columns = p1.u8(a + 4), rows = p1.u8(a + 5);
    const n = columns * rows;
    const tiles = new Uint16Array(n);
    for (let k = 0; k < n; k++) tiles[k] = p1.u16(a + 6 + 2 * k);
    parts.push({ x, y, columns, rows, tiles });
    a += 6 + 2 * n;
  }
  return { addr, flags, parts, size: a - addr };
}

/** Walk the whole frame bank in order. */
export function parseFrameBank(p1: P1Image, start = FRAME_BANK_START, end = FRAME_BANK_END): Frame[] {
  const out: Frame[] = [];
  for (let a = start; a < end;) {
    const f = parseFrame(p1, a);
    if (f.size <= 2 && f.parts.length === 0 && p1.u8(a) === 0) { a += 2; continue; }
    out.push(f); a += f.size;
  }
  return out;
}

export interface FrameBounds { left: number; top: number; right: number; bottom: number }
export function frameBounds(f: Frame): FrameBounds {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of f.parts) {
    left = Math.min(left, p.x); top = Math.min(top, -p.y);
    right = Math.max(right, p.x + p.columns * 16); bottom = Math.max(bottom, -p.y + p.rows * 16);
  }
  if (!isFinite(left)) return { left: 0, top: 0, right: 0, bottom: 0 };
  return { left: left + 0, top: top + 0, right: right + 0, bottom: bottom + 0 };
}

/**
 * Render a frame to RGBA with one 16-colour palette. Flip mirrors the whole
 * frame around its bounding box (an approximation of the hardware path).
 */
export function renderFrame(f: Frame, tiles: SpriteTiles, palette: readonly RGB[], opts: { hflip?: boolean; vflip?: boolean } = {}): { image: RgbaImage; bounds: FrameBounds } {
  const b = frameBounds(f);
  const w = Math.max(1, b.right - b.left), h = Math.max(1, b.bottom - b.top);
  const image = createImage(w, h);
  const hf = !!opts.hflip !== !!(f.flags & 1), vf = !!opts.vflip !== !!(f.flags & 2);
  for (const p of f.parts) {
    for (let c = 0; c < p.columns; c++) {
      for (let r = 0; r < p.rows; r++) {
        const t = p.tiles[c * p.rows + r]!;
        let dx = p.x + c * 16 - b.left, dy = -p.y + r * 16 - b.top;
        if (hf) dx = w - 16 - dx;
        if (vf) dy = h - 16 - dy;
        blitIndexed(image, tiles.get(t), 16, palette, dx, dy, { hflip: hf, vflip: vf });
      }
    }
  }
  return { image, bounds: b };
}
