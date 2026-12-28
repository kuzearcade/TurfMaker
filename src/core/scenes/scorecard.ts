/**
 * Background of the scorecard screens (docs/format/artwork.md, "Scorecard background"): the standings after every
 * hole, the half-way and final scorecards of one or two players, and the match-play standing. All of them
 * read the same three tables by course: a palette list and two 20 x 16 cell maps, drawn one over the other.
 *
 * A course that brings its own look gets a background made from what the export has already stored for it: one of
 * its full-screen pictures, or the panorama of its sky. Only palettes (toned down, so the panels stand out), a
 * list and sometimes a cell map are new, no sprite tiles. The four original photos are never changed, because the
 * staff roll shows them as well.
 */
import type { P1Image } from '../rom/p1';
import type { FreeSpaceAllocator } from '../rom/alloc';
import { readPaletteRequestList, type Rgb5Color } from '../gfx/palette';
import { encodePalette } from '../customassets/objects';
import { PALETTE_BASE } from '../customassets/patches-objects';
import { CodeBuf } from '../patches/m68k';
import { SLOT_THEME_TABLES } from '../export/themes';
import { SCENE_PALETTE_BASE, type SceneKey } from './model';
import { SceneStore, SpaceError } from './store';

export const SCORECARD_LISTS = 0x775e2, SCORECARD_BACK = 0x775f2, SCORECARD_FRONT = 0x77602;
export const SCORECARD_COLUMNS = 20, SCORECARD_ROWS = 16;
const CELLS = SCORECARD_COLUMNS * SCORECARD_ROWS, FLIP_Y = 2;

type PaletteEntry = readonly [slot: number, bank: number];

/**
 * Point the slot's tables at a picture. Both layers get the same map: the picture is opaque, and the screen always
 * draws two. The palettes the slot's list loaded before stay in it, because match-play screens load the same
 * list and draw other pictures with them. Returns the list's address.
 */
export function setScorecard(image: P1Image, store: SceneStore, slot: number, map: number, entries: readonly PaletteEntry[]): number {
  const c = new CodeBuf(0);
  for (const e of readPaletteRequestList(image, image.u32(SCORECARD_LISTS + 4 * slot), 64)) if (!entries.some(n => n[0] === e.slot)) c.w(e.slot, e.bank);
  for (const [s, b] of entries) c.w(s, b);
  c.w(0xffff);
  const list = store.put(c.bytes(), 'palette list of the scorecard background');
  image.w32(SCORECARD_LISTS + 4 * slot, list);
  image.w32(SCORECARD_BACK + 4 * slot, map); image.w32(SCORECARD_FRONT + 4 * slot, map);
  return list;
}

/** Toned down for a background: less saturated and darker. */
export function toneColour(c: Rgb5Color, level: number): Rgb5Color {
  const grey = 0.3 * c.r + 0.59 * c.g + 0.11 * c.b;
  const f = (v: number) => Math.max(0, Math.min(31, Math.round((v * 0.85 + grey * 0.15) * level)));
  return { r: f(c.r), g: f(c.g), b: f(c.b) };
}
const MAIN_TONE = 0.8, REFLECTION_TONE = 0.6;

function tonedPalette(image: P1Image, bank: number, level: number): Uint8Array {
  const at = PALETTE_BASE + 64 * bank;
  return encodePalette(Array.from({ length: 16 }, (_, k) => toneColour({ r: image.u8(at + 4 * k), g: image.u8(at + 4 * k + 1), b: image.u8(at + 4 * k + 2) }, level)));
}

/** A picture the export has stored: cells column by column, 'stride' rows per column. */
export interface StoredPicture { map: number; list: number; columns: number; rows: number }

/**
 * Fills the screen from a wide, low picture: its top row goes on upwards, and below it comes its mirror image,
 * like a reflection in water or ice. Returns the cells (tile word, attribute without palette) and, per cell, the
 * hardware palette it had and whether it belongs to the reflection.
 */
export function reflectedCells(image: P1Image, p: StoredPicture): { tile: number; attr: number; from: number; reflected: boolean }[] {
  const above = 1 + Math.max(1, Math.floor((SCORECARD_ROWS - 2 - p.rows) * 3 / 8)), left = Math.floor((p.columns - SCORECARD_COLUMNS) / 2);
  const out = [];
  for (let x = 0; x < SCORECARD_COLUMNS; x++) for (let y = 0; y < SCORECARD_ROWS; y++) {
    let r = y - above, flip = false;
    const reflected = r >= p.rows;
    if (r < 0) { flip = !!(r & 1); r = 0; }
    else { r %= 2 * p.rows; if (r >= p.rows) { r = 2 * p.rows - 1 - r; flip = true; } }
    const a = p.map + 4 * ((left + x) * p.rows + r), at = image.u16(a + 2);
    out.push({ tile: image.u16(a), attr: (at & 0xff) ^ (flip ? FLIP_Y : 0), from: at >> 8, reflected });
  }
  return out;
}

export type ScorecardSource = 'picture' | Exclude<SceneKey, 'scene/scorecard'> | 'sky' | 'original';
export interface ScorecardReport {
  slot: number;
  /** what the background is made from: the course's own scorecard picture, another of its pictures, its sky, or an original photo */
  source: ScorecardSource;
  /** original course whose photo is shown (source 'original') */
  course?: number;
  p1Bytes: number;
}

/** Copy an original course's background and panel colours to the slot. */
export function copyScorecard(base: P1Image, image: P1Image, slot: number, course: number): void {
  for (const t of SLOT_THEME_TABLES.scorecard) {
    if (t.size === 4) image.w32(t.addr + 4 * slot, base.u32(t.addr + 4 * course)); else image.w16(t.addr + 2 * slot, base.u16(t.addr + 2 * course));
  }
}

/** Cell maps of the original scorecard and match-play photos (the staff roll shows them too, so they must stay). */
export function scorecardPhotos(p1: P1Image): number[] {
  return [...new Set([0x775f2, 0x77602, 0x77612, 0x77622].flatMap(t => [0, 1, 2, 3].map(c => p1.u32(t + 4 * c))))];
}

/** Build the slot's background from a stored picture; bytes used, or undefined when there is no room (then nothing has changed). */
export function derivedScorecard(image: P1Image, pool: FreeSpaceAllocator, slot: number, p: StoredPicture): number | undefined {
  // full-screen maps already have the scorecard's layout; everything is tried on a copy of the free space first
  const place = (store: SceneStore, target: P1Image): void => {
    const banks = new Map(readPaletteRequestList(image, p.list, 64).map(e => [e.slot, e.bank]));
    if (p.rows === SCORECARD_ROWS) {
      const used = new Set<number>(); for (let i = 0; i < CELLS; i++) used.add(image.u16(p.map + 4 * i + 2) >> 8);
      const slots = [...used].filter(s => banks.has(s)).sort((a, b) => a - b);
      const toned = store.putPalettes(slots.map(s => tonedPalette(image, banks.get(s)!, MAIN_TONE)), 'colours of the scorecard background');
      setScorecard(target, store, slot, p.map, slots.map((s, i) => [s, toned[i]!] as const));
      return;
    }
    const cells = reflectedCells(image, p), from = [...new Set(cells.map(c => c.from))].sort((a, b) => a - b);
    const darker = from.length <= 8;   // 16 palette slots: enough for darker colours in the reflection
    const levels = darker ? [MAIN_TONE, REFLECTION_TONE] : [MAIN_TONE];
    const toned = store.putPalettes(levels.flatMap(l => from.map(s => tonedPalette(image, banks.get(s) ?? 0, l))), 'colours of the scorecard background');
    const c = new CodeBuf(0);
    for (const x of cells) c.w(x.tile, ((SCENE_PALETTE_BASE + from.indexOf(x.from) + (darker && x.reflected ? from.length : 0)) << 8) | x.attr);
    setScorecard(target, store, slot, store.put(c.bytes(), 'scorecard background'), toned.map((b, i) => [SCENE_PALETTE_BASE + i, b] as const));
  };
  try { place(new SceneStore(image.clone(), pool.clone()), image.clone()); }
  catch (e) { if (e instanceof SpaceError) return undefined; throw e; }
  const store = new SceneStore(image, pool);
  place(store, image);
  return store.bytes;
}
