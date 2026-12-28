/**
 * Turn an indexed picture into a sprite frame (frame-bank record format, see
 * docs/format/graphics.md) and write its tiles into C1/C2 through a TilePool.
 */
import type { IndexedImage } from './indexed';
import { encodeSpriteTile, decodeSpriteTile } from '../gfx/sprite-tile';
import type { Frame, FramePart } from '../gfx/frame';

function tileKey(px: Uint8Array): string {
  let s = '';
  for (let i = 0; i < 256; i += 2) s += String.fromCharCode((px[i]! << 4) | px[i + 1]!);
  return s;
}

export class TileBudgetError extends Error {}

/**
 * Hands out C-ROM tile numbers for new art. 'free' lists tiles that may be overwritten
 * (proven unused, or owned only by art that is being replaced). Identical tiles are stored once.
 */
export class TilePool {
  private free: number[];
  private next = 0;
  private byKey = new Map<string, number>();
  readonly written: number[] = [];
  reused = 0;

  constructor(readonly c1: Uint8Array, readonly c2: Uint8Array, free: Iterable<number>, readonly blankTile: number) {
    this.free = [...new Set(free)].sort((a, b) => a - b);
  }

  get remaining(): number { return this.free.length - this.next; }
  get capacity(): number { return this.free.length; }

  /** Add more overwritable tiles (e.g. a second slot's freed art). */
  addFree(tiles: Iterable<number>): void {
    const have = new Set(this.free);
    for (const t of tiles) if (!have.has(t)) this.free.push(t);
    const head = this.free.slice(0, this.next), tail = this.free.slice(this.next).sort((a, b) => a - b);
    this.free = [...head, ...tail];
  }

  /** Add overwritable tiles that are used only after all others (art an export no longer shows). */
  addReserve(tiles: Iterable<number>): void {
    const have = new Set(this.free);
    for (const t of tiles) if (!have.has(t)) { have.add(t); this.free.push(t); }
  }

  /** How many new tiles storing these would take. */
  missing(tiles: Iterable<Uint8Array>): number {
    const fresh = new Set<string>();
    for (const px of tiles) if (px.some(v => v)) { const k = tileKey(px); if (!this.byKey.has(k)) fresh.add(k); }
    return fresh.size;
  }

  /** Store a tile (256 colour indices) and return its tile number. */
  place(px: Uint8Array): number {
    let blank = true;
    for (let i = 0; i < 256; i++) if (px[i]) { blank = false; break; }
    if (blank) return this.blankTile;
    const k = tileKey(px);
    const hit = this.byKey.get(k);
    if (hit !== undefined) { this.reused++; return hit; }
    if (this.next >= this.free.length) throw new TileBudgetError('out of free sprite tiles (' + this.free.length + ' available)');
    const t = this.free[this.next++]!;
    const enc = encodeSpriteTile(px);
    this.c1.set(enc.c1, t * 64); this.c2.set(enc.c2, t * 64);
    this.byKey.set(k, t);
    this.written.push(t);
    return t;
  }
}

export interface BuiltFrame { frame: Frame; bytes: Uint8Array; tiles: number }

/** Cut the picture into tiles; image pixel (ox, oy) is the actor's position. */
export function buildFrame(img: IndexedImage, ox: number, oy: number, pool: TilePool, flags = 0): BuiltFrame {
  const cols = Math.ceil(img.width / 16), rows = Math.ceil(img.height / 16);
  const tilePx = (c: number, r: number): Uint8Array => {
    const out = new Uint8Array(256);
    for (let y = 0; y < 16; y++) {
      const sy = r * 16 + y; if (sy >= img.height) break;
      for (let x = 0; x < 16; x++) {
        const sx = c * 16 + x; if (sx >= img.width) break;
        out[y * 16 + x] = img.px[sy * img.width + sx]!;
      }
    }
    return out;
  };
  const grid: (Uint8Array | null)[][] = [];
  for (let c = 0; c < cols; c++) {
    const col: (Uint8Array | null)[] = [];
    for (let r = 0; r < rows; r++) { const t = tilePx(c, r); col.push(t.some(v => v) ? t : null); }
    grid.push(col);
  }
  // vertical runs per column (a single blank tile inside a run is kept to save sprites)
  type Run = { c: number; r0: number; n: number };
  const runs: Run[] = [];
  for (let c = 0; c < cols; c++) {
    const col = grid[c]!;
    let r = 0;
    while (r < rows) {
      if (!col[r]) { r++; continue; }
      let end = r + 1;
      while (end < rows && (col[end] || (end + 1 < rows && col[end + 1]))) end++;
      runs.push({ c, r0: r, n: end - r });
      r = end;
    }
  }
  // merge neighbouring columns with the same run shape into one part
  runs.sort((a, b) => a.r0 - b.r0 || a.n - b.n || a.c - b.c);
  const parts: FramePart[] = [];
  const used = new Set<Run>();
  for (const run of runs) {
    if (used.has(run)) continue;
    const group = [run]; used.add(run);
    for (;;) {
      const last = group[group.length - 1]!;
      const nxt = runs.find(q => !used.has(q) && q.c === last.c + 1 && q.r0 === run.r0 && q.n === run.n);
      if (!nxt || group.length >= 32) break;
      group.push(nxt); used.add(nxt);
    }
    const tiles = new Uint16Array(group.length * run.n);
    group.forEach((g, gi) => {
      for (let k = 0; k < run.n; k++) {
        const t = grid[g.c]![g.r0 + k];
        tiles[gi * run.n + k] = t ? pool.place(t) : pool.blankTile;
      }
    });
    parts.push({ x: run.c * 16 - ox, y: -(run.r0 * 16 - oy), columns: group.length, rows: run.n, tiles });
  }
  parts.sort((a, b) => a.x - b.x || b.y - a.y);
  if (parts.length > 255) throw new Error('frame has too many parts');
  const bytes = encodeFrame(parts, flags);
  return { frame: { addr: 0, flags, parts, size: bytes.length }, bytes, tiles: parts.reduce((s, p) => s + p.tiles.length, 0) };
}

/** Frame record bytes (big-endian, as stored in P1). */
export function encodeFrame(parts: FramePart[], flags = 0): Uint8Array {
  let size = 2;
  for (const p of parts) size += 6 + 2 * p.columns * p.rows;
  const b = new Uint8Array(size);
  b[0] = parts.length; b[1] = flags;
  let o = 2;
  const w16 = (v: number) => { b[o++] = (v >> 8) & 0xff; b[o++] = v & 0xff; };
  for (const p of parts) {
    w16(p.x & 0xffff); w16(p.y & 0xffff); b[o++] = p.columns; b[o++] = p.rows;
    for (const t of p.tiles) w16(t);
  }
  return b;
}

/** Decode a frame back to an indexed image (for tests and previews). Returns image and the actor offset in it. */
export function frameToIndexed(f: Frame, c1: Uint8Array, c2: Uint8Array): { img: IndexedImage; ox: number; oy: number } {
  let l = Infinity, t = Infinity, r = -Infinity, bt = -Infinity;
  for (const p of f.parts) { l = Math.min(l, p.x); t = Math.min(t, -p.y); r = Math.max(r, p.x + 16 * p.columns); bt = Math.max(bt, -p.y + 16 * p.rows); }
  if (!isFinite(l)) return { img: { width: 1, height: 1, px: new Uint8Array(1) }, ox: 0, oy: 0 };
  const w = r - l, h = bt - t;
  const img: IndexedImage = { width: w, height: h, px: new Uint8Array(w * h) };
  const buf = new Uint8Array(256);
  for (const p of f.parts) for (let c = 0; c < p.columns; c++) for (let k = 0; k < p.rows; k++) {
    decodeSpriteTile(c1, c2, p.tiles[c * p.rows + k]!, buf);
    const dx = p.x + c * 16 - l, dy = -p.y + k * 16 - t;
    for (let i = 0; i < 256; i++) { const v = buf[i]!; if (v) img.px[(dy + (i >> 4)) * w + dx + (i & 15)] = v; }
  }
  return { img, ox: -l, oy: -t };
}
