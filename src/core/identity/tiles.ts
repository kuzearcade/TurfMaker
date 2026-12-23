/**
 * Which C-ROM tiles can be overwritten with new art.
 *
 * Two sources, most trusted first:
 * 1. Tiles owned ONLY by identity frames that are being replaced (no other frame in the frame
 *    bank uses them, and each replaced frame is referenced only from the identity tables we
 *    repoint). These are proven free once the slot gets new art.
 * 2. Optional spare tiles: long runs of all-blank tiles that no frame references, outside the
 *    hole-map tile range. Not proven unused (cell maps and computed tile numbers are not fully
 *    traced), so they are only used when the caller allows it, and the report says so.
 */
import type { P1Image } from '../rom/p1';
import { parseFrameBank, type Frame } from '../gfx/frame';
import { spriteTileIsBlank, spriteTileCount } from '../gfx/sprite-tile';

/** Hole-map art: tile = 0x5000 + (map word & 0x1FFF). Never handed out. */
export const TERRAIN_TILE_RANGE = { start: 0x5000, end: 0x7000 } as const;

export interface TileRefIndex {
  frames: Frame[];
  byAddr: Map<number, Frame>;
  /** tile -> frame addresses using it */
  users: Map<number, Set<number>>;
}

export function buildTileRefIndex(p1: P1Image): TileRefIndex {
  const frames = parseFrameBank(p1);
  const byAddr = new Map<number, Frame>();
  const users = new Map<number, Set<number>>();
  for (const f of frames) {
    byAddr.set(f.addr, f);
    for (const p of f.parts) for (const t of p.tiles) {
      let s = users.get(t); if (!s) { s = new Set(); users.set(t, s); }
      s.add(f.addr);
    }
  }
  return { frames, byAddr, users };
}

/** Every even address in P1 holding one of the given 32-bit values (one pass over the image). */
export function longRefs(p1: P1Image, values: Iterable<number>): Map<number, number[]> {
  const want = new Set(values); const out = new Map<number, number[]>();
  for (const v of want) out.set(v, []);
  const b = p1.bytes;
  for (let i = 0; i + 3 < b.length; i += 2) {
    const v = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
    if (want.has(v)) out.get(v)!.push(i < 0x100000 ? i : i + 0x100000);
  }
  return out;
}

/**
 * Tiles that only the given frames use. 'allowedRefs' are the pointer locations we will
 * repoint; a frame also referenced from anywhere else keeps its tiles.
 */
export function exclusiveTiles(p1: P1Image, idx: TileRefIndex, frames: { frame: number; ptrAddr: number[] }[]): { tiles: Set<number>; skippedFrames: number[] } {
  const set = new Set(frames.map(f => f.frame));
  const allowed = new Map<number, Set<number>>();
  for (const f of frames) { let s = allowed.get(f.frame); if (!s) { s = new Set(); allowed.set(f.frame, s); } for (const a of f.ptrAddr) s.add(a); }
  const skipped: number[] = [];
  const ok = new Set<number>();
  const allRefs = longRefs(p1, set);
  for (const fa of set) {
    if (!idx.byAddr.has(fa)) { skipped.push(fa); continue; }
    const refs = allRefs.get(fa)!;
    if (refs.every(r => allowed.get(fa)!.has(r))) ok.add(fa); else skipped.push(fa);
  }
  const tiles = new Set<number>();
  for (const fa of ok) for (const p of idx.byAddr.get(fa)!.parts) for (const t of p.tiles) {
    if (t >= TERRAIN_TILE_RANGE.start && t < TERRAIN_TILE_RANGE.end) continue;
    const us = idx.users.get(t)!;
    let only = true;
    for (const u of us) if (!ok.has(u)) { only = false; break; }
    if (only) tiles.add(t);
  }
  return { tiles, skippedFrames: skipped };
}

/** Spare blank tiles (see module comment): runs of at least minRun blank, unreferenced tiles. */
export function spareBlankTiles(c1: Uint8Array, c2: Uint8Array, idx: TileRefIndex, minRun = 64): number[] {
  const n = spriteTileCount(c1);
  const out: number[] = [];
  let run: number[] = [];
  const flush = () => { if (run.length >= minRun) out.push(...run); run = []; };
  for (let t = 0; t < n; t++) {
    const ok = !(t >= TERRAIN_TILE_RANGE.start && t < TERRAIN_TILE_RANGE.end) && !idx.users.has(t) && spriteTileIsBlank(c1, c2, t);
    if (ok) run.push(t); else flush();
  }
  flush();
  return out;
}

/** A blank tile that frames already use as a blank (safe to reference, never written). */
export function knownBlankTile(c1: Uint8Array, c2: Uint8Array, idx: TileRefIndex): number {
  let best = -1, bestUsers = 0;
  for (const [t, us] of idx.users) {
    if (us.size > bestUsers && spriteTileIsBlank(c1, c2, t)) { best = t; bestUsers = us.size; }
  }
  if (best < 0) throw new Error('no blank tile found in the frame bank');
  return best;
}
