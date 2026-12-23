/** Pure helpers for the asset editor (no DOM), unit-tested. */
import type { UserAsset, AssetBehaviour } from '../core/model/asset';

export interface Rect { x: number; y: number; w: number; h: number }

export const LICENCES: { id: string; label: string }[] = [
  { id: 'CC0-1.0', label: 'CC0 1.0 (public domain)' },
  { id: 'CC-BY-4.0', label: 'CC BY 4.0 (credit required)' },
  { id: 'CC-BY-SA-4.0', label: 'CC BY-SA 4.0 (credit, share alike)' },
  { id: 'MIT', label: 'MIT' },
  { id: 'LicenseRef-Own', label: 'My own terms (all rights reserved)' },
];

export const OBJECT_BEHAVIOURS: { value: string; label: string; behaviour: AssetBehaviour }[] = [
  { value: 'obstacle-a', label: 'Obstacle (collides, like a palm tree)', behaviour: { kind: 'obstacle', gameType: 0x0a } },
  { value: 'obstacle-4', label: 'Obstacle (collides, like a round tree)', behaviour: { kind: 'obstacle', gameType: 4 } },
  { value: 'obstacle-5', label: 'Obstacle (collides, like a conifer)', behaviour: { kind: 'obstacle', gameType: 5 } },
  { value: 'decoration', label: 'Decoration (no collision)', behaviour: { kind: 'decoration', gameType: 0x0a } },
];

export function behaviourValue(b: AssetBehaviour): string {
  if (b.kind === 'decoration') return 'decoration';
  if (b.kind === 'obstacle') return b.gameType === 4 ? 'obstacle-4' : b.gameType === 5 ? 'obstacle-5' : 'obstacle-a';
  return 'obstacle-a';
}

export const SURFACES: { code: number; label: string }[] = [
  { code: 0, label: 'Fairway' }, { code: 1, label: 'Rough' }, { code: 2, label: 'Heavy rough' }, { code: 3, label: 'Green' },
  { code: 0xb, label: 'Bunker' }, { code: 8, label: 'Hard surface (cart path)' }, { code: 6, label: 'Water hazard' },
  { code: 7, label: 'Water / sea (out of play)' }, { code: 5, label: 'Out of bounds' },
];

/** Terrain sheet layout: 16x16 cells. Row/column of each piece in the guide grid. */
export const TERRAIN_PIECES: { name: string; col: number; row: number }[] = [
  { name: 'corner-nw', col: 0, row: 0 }, { name: 'edge-n', col: 1, row: 0 }, { name: 'corner-ne', col: 2, row: 0 },
  { name: 'edge-w', col: 0, row: 1 }, { name: 'fill', col: 1, row: 1 }, { name: 'edge-e', col: 2, row: 1 },
  { name: 'corner-sw', col: 0, row: 2 }, { name: 'edge-s', col: 1, row: 2 }, { name: 'corner-se', col: 2, row: 2 },
  { name: 'inner-nw', col: 0, row: 3 }, { name: 'inner-ne', col: 1, row: 3 },
  { name: 'inner-sw', col: 0, row: 4 }, { name: 'inner-se', col: 1, row: 4 },
];
export const TERRAIN_CELL = 16;

/**
 * How a terrain picture is used:
 *  - single: one 16x16 tile (the top-left 16x16 of the crop) repeated on every cell;
 *  - pattern: the whole crop (whole 16x16 cells, up to 128x128) is one repeating pattern; each
 *    16x16 cell of it becomes its own game tile, placed by map position so the pattern tiles;
 *  - sheet: a 3x5 guide sheet of fill, edge and corner pieces (only the fill is used in the game).
 */
export type TextureMode = 'single' | 'pattern' | 'sheet';
export const TEXTURE_MODES: { value: TextureMode; label: string }[] = [
  { value: 'single', label: 'Single tile (16x16)' },
  { value: 'pattern', label: 'Repeating pattern (whole picture)' },
  { value: 'sheet', label: 'Piece sheet (fill + edges, 48x80 guide)' },
];
export const MAX_PATTERN = 128;
/** sensible layout for a picture size: 48x80 (or 48x48 without inner corners) is the piece-sheet guide, anything else larger than 16 is a pattern */
export function guessTextureMode(w: number, h: number): TextureMode {
  if (w === 3 * TERRAIN_CELL && (h === 5 * TERRAIN_CELL || h === 3 * TERRAIN_CELL)) return 'sheet';
  return w >= 2 * TERRAIN_CELL || h >= 2 * TERRAIN_CELL ? 'pattern' : 'single';
}
/** pattern size used for a crop: whole 16x16 cells, at least one, at most MAX_PATTERN per side */
export function patternSize(w: number, h: number): { w: number; h: number; cols: number; rows: number } {
  const cols = Math.max(1, Math.min(MAX_PATTERN / TERRAIN_CELL, Math.floor(w / TERRAIN_CELL)));
  const rows = Math.max(1, Math.min(MAX_PATTERN / TERRAIN_CELL, Math.floor(h / TERRAIN_CELL)));
  return { w: cols * TERRAIN_CELL, h: rows * TERRAIN_CELL, cols, rows };
}
/** layout warnings for a terrain crop */
export function textureModeWarnings(mode: TextureMode, w: number, h: number): string[] {
  const out: string[] = [];
  if (mode === 'single' && (w > TERRAIN_CELL || h > TERRAIN_CELL))
    out.push('Single tile uses only the top-left 16x16 of the ' + w + 'x' + h + ' picture. Choose "Repeating pattern" to use all of it.');
  if (mode === 'pattern') {
    const p = patternSize(w, h);
    if (p.w !== w || p.h !== h) out.push('The pattern uses whole 16x16 cells: ' + p.w + 'x' + p.h + ' of the ' + w + 'x' + h + ' picture' + (w > MAX_PATTERN || h > MAX_PATTERN ? ' (128x128 at most)' : '') + '.');
    if (p.cols * p.rows > 16) out.push('A ' + p.cols + 'x' + p.rows + ' pattern needs ' + p.cols * p.rows + ' free game tiles of this surface; large patterns may not fit next to other textures.');
  }
  if (mode === 'sheet' && (w < 3 * TERRAIN_CELL || h < 2 * TERRAIN_CELL))
    out.push('A piece sheet is 48x80 (3x5 pieces); the fill is the middle piece of row 2.');
  return out;
}
export const MAX_OBJECT_SIZE = 256;

/** Rectangle from two drag points, clamped to the image. */
export function rectFromPoints(ax: number, ay: number, bx: number, by: number, w: number, h: number): Rect {
  const x0 = Math.max(0, Math.min(w, Math.floor(Math.min(ax, bx)))), y0 = Math.max(0, Math.min(h, Math.floor(Math.min(ay, by))));
  const x1 = Math.max(0, Math.min(w, Math.ceil(Math.max(ax, bx)))), y1 = Math.max(0, Math.min(h, Math.ceil(Math.max(ay, by))));
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/** Bounding box of opaque pixels (alpha >= 128, optionally ignoring a transparent colour). */
export function opaqueBounds(data: Uint8ClampedArray, w: number, h: number, transparent?: string): Rect | undefined {
  const t = transparent ? parseInt(transparent.slice(1), 16) : -1;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    if (data[o + 3]! < 128) continue;
    if (t >= 0 && ((data[o]! << 16) | (data[o + 1]! << 8) | data[o + 2]!) === t) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? undefined : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export function hexColour(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}

/** Default anchor: bottom centre (where an object stands on the ground). */
export function defaultAnchor(w: number, h: number): { x: number; y: number } { return { x: Math.floor(w / 2), y: h - 1 }; }

/** Default collision box: the lower third of the picture, centred on the anchor (relative to the anchor). */
export function defaultCollision(w: number, h: number): Rect {
  const cw = Math.max(4, Math.round(w / 3)), ch = Math.max(4, Math.round(h / 6));
  return { x: -Math.floor(cw / 2), y: -ch, w: cw, h: ch };
}

export interface EditorProblems { errors: string[]; warnings: string[] }

export function checkDraft(a: UserAsset, img: { width: number; height: number } | undefined): EditorProblems {
  const errors: string[] = [], warnings: string[] = [];
  if (!img) errors.push('Import a picture first.');
  if (!a.name.trim()) errors.push('Give the asset a name.');
  if (!a.licence) errors.push('Choose a licence.');
  if (a.kind === 'object' && img && (img.width > MAX_OBJECT_SIZE || img.height > MAX_OBJECT_SIZE))
    errors.push('Objects can be at most ' + MAX_OBJECT_SIZE + 'x' + MAX_OBJECT_SIZE + ' pixels; crop the picture (now ' + img.width + 'x' + img.height + ').');
  if (a.kind === 'terrain' && !(a.pieces && 'fill' in a.pieces)) errors.push('A terrain texture needs at least the fill piece.');
  if (a.kind === 'object' && img && (a.anchor.x < 0 || a.anchor.y < 0 || a.anchor.x >= img.width || a.anchor.y >= img.height))
    warnings.push('The anchor point is outside the picture.');
  if (a.kind === 'object' && a.behaviour.kind === 'obstacle' && !a.collision) warnings.push('No collision box set; the game uses its tree shape.');
  return { errors, warnings };
}
