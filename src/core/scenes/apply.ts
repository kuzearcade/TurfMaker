/**
 * Export step for scene pictures: tiles into the shared tile pool, cell maps, palettes and palette lists into
 * free program ROM space, then the table entries (course intro, best-score screen) and the patches (./patch.ts).
 * Identical tiles, maps, palettes and lists are stored once, whatever slot or screen they belong to.
 */
import type { P1Image } from '../rom/p1';
import type { FreeSpaceAllocator } from '../rom/alloc';
import type { RgbaImage } from '../gfx/image';
import type { TilePool } from '../artgen/frame-build';
import { TileBudgetError } from '../artgen/frame-build';
import type { PreparedPicture } from '../customassets/tile-picture';
import { encodePalette } from '../customassets/objects';
import { PALETTE_BASE, paletteBankFor } from '../customassets/patches-objects';
import { CodeBuf } from '../patches/m68k';
import { setSecondLayer } from '../patches/australia-picture';
import { COURSE_INTRO_RECORDS, COURSE_INTRO_STRIDE, SCENERY_MAPS, SCENERY_PALETTES } from '../identity/tables';
import { SCENE_KEYS, SCENE_PALETTE_BASE, SCENE_SIZES, prepareSceneAsset, type SceneKey, type SlotScenes } from './model';
import { buildClubCode, buildReactionCode, checkSceneSites, clubSiteBytes, reactionSiteBytes, REACTION_COLUMNS, REACTION_SITE, SCENE_COLUMNS } from './patch';

export interface SceneIssue { level: 'error' | 'warning'; code: string; message: string; slot?: number }
export interface PreparedScene { slot: number; key: SceneKey; picture: PreparedPicture }

export interface ScenePictureReport {
  slot: number; key: SceneKey;
  /** cell map (columns x rows, stored column by column) and palette list */
  map: number; list: number; columns: number; rows: number;
  /** first map row inside the picture (the full-screen maps have one hidden row above and below) */
  firstRow: number;
  tiles: number; newTiles: number; palettes: number;
}
export interface ScenesReport { issues: SceneIssue[]; pictures: ScenePictureReport[]; tilesUsed: number; tilesFree: number; p1Bytes: number }

const LABEL: Record<SceneKey, string> = { 'scene/intro': 'course intro picture', 'scene/clubhouse': 'clubhouse picture', 'scene/reaction': 'picture between holes' };

/** Decode and quantise the pictures of every slot; one that cannot be read is left out with a warning. */
export function prepareScenes(slots: readonly { slot: number; scenes?: SlotScenes }[], decode?: (b64: string) => RgbaImage): { scenes: PreparedScene[]; issues: SceneIssue[] } {
  const scenes: PreparedScene[] = [], issues: SceneIssue[] = [];
  for (const s of slots) for (const key of SCENE_KEYS) {
    const a = s.scenes?.[key]; if (!a) continue;
    try { scenes.push({ slot: s.slot, key, picture: prepareSceneAsset(key, a, decode) }); }
    catch (e) { issues.push({ level: 'warning', slot: s.slot, code: 'scene-picture', message: 'slot ' + s.slot + ': the ' + LABEL[key] + ' could not be read (' + (e as Error).message + '); the original picture is kept' }); }
  }
  return { scenes, issues };
}

/** Attribute bits that mirror a tile left to right / top to bottom. */
const FLIP_X = 1, FLIP_Y = 2;

/**
 * Cell map column by column: {u16 tile, u16 attribute = palette slot << 8 | tile bits 16-19 << 4 | flip}.
 * border: one more row above and below, mirrored from the picture's edge (only seen while the intro zooms in).
 * columns: more than the picture has = its mirror image follows on the right (the reaction screen pans slowly).
 */
export function encodeSceneMap(tiles: readonly number[], palette: readonly number[], rows: number, border: boolean, columns = tiles.length / rows): Uint8Array {
  const c = new CodeBuf(0), own = tiles.length / rows;
  for (let x = 0; x < columns; x++) for (let y = border ? -1 : 0; y < rows + (border ? 1 : 0); y++) {
    const mirrored = x >= own, i = (mirrored ? 2 * own - 1 - x : x) * rows + Math.max(0, Math.min(rows - 1, y)), t = tiles[i]!;
    c.w(t & 0xffff, ((SCENE_PALETTE_BASE + palette[i]!) << 8) | (((t >> 16) & 0xf) << 4) | (mirrored ? FLIP_X : 0) | (y < 0 || y >= rows ? FLIP_Y : 0));
  }
  return c.bytes();
}

class SpaceError extends Error {}

export function applyScenes(base: P1Image, image: P1Image, scenes: readonly PreparedScene[], tiles: TilePool, pool: FreeSpaceAllocator): ScenesReport {
  const start = tiles.written.length;
  const rep: ScenesReport = { issues: [], pictures: [], tilesUsed: 0, tilesFree: tiles.remaining, p1Bytes: 0 };
  if (!scenes.length) return rep;
  try { checkSceneSites(base); } catch (e) { rep.issues.push({ level: 'error', code: 'scene-site', message: (e as Error).message }); return rep; }
  const alloc = (size: number, align: number, label: string, min = 0): number => {
    const tried: number[] = [];
    let a: number | undefined;
    for (;;) { a = pool.tryAlloc(size, align, label); if (a === undefined || a >= min) break; tried.push(a); }
    for (const t of tried) pool.release(t);
    if (a === undefined) throw new SpaceError('no program ROM space for the ' + label);
    rep.p1Bytes += size;
    return a;
  };
  const stored = new Map<string, number>();
  const put = (bytes: Uint8Array, label: string): number => {
    const k = bytes.join(); let at = stored.get(k);
    if (at === undefined) { at = alloc(bytes.length, 2, label); image.write(at, bytes); stored.set(k, at); }
    return at;
  };
  const banks = new Map<string, number>();
  const putPalettes = (pals: Uint8Array[], label: string): number[] => {
    const fresh = [...new Map(pals.map(p => [p.join(), p])).entries()].filter(([k]) => !banks.has(k));
    if (fresh.length) {
      const block = alloc(fresh.length * 64 + 64, 16, label, PALETTE_BASE), at = block + ((PALETTE_BASE - block) % 64 + 64) % 64;
      fresh.forEach(([k, p], i) => { image.write(at + 64 * i, p); banks.set(k, paletteBankFor(at + 64 * i)); });
    }
    return pals.map(p => banks.get(p.join())!);
  };
  try {
    for (const { slot, key, picture: p } of scenes) {
      const label = LABEL[key] + ' (slot ' + slot + ')', before = tiles.written.length, border = SCENE_SIZES[key].height === 224;
      let numbers: number[];
      try { numbers = p.tiles.map(px => tiles.place(px)); }
      catch (e) {
        if (!(e instanceof TileBudgetError)) throw e;
        rep.issues.push({ level: 'error', slot, code: 'scene-tiles', message: 'not enough free sprite tiles for the ' + label + ' (' + e.message + '); use fewer or simpler custom pictures, themes or objects' });
        return rep;
      }
      // palettes no tile uses are left out
      const used = [...new Set(p.tilePalette)].sort((a, b) => a - b);
      const columns = key === 'scene/reaction' ? REACTION_COLUMNS : p.columns;
      const map = put(encodeSceneMap(numbers, p.tilePalette.map(i => used.indexOf(i)), p.rows, border, columns), label);
      const bank = putPalettes(used.map(i => encodePalette(p.palettes[i]!)), 'colours of the ' + label);
      const lc = new CodeBuf(0); bank.forEach((b, i) => lc.w(SCENE_PALETTE_BASE + i, b)); lc.w(0xffff);
      const list = put(lc.bytes(), 'palette list of the ' + label);
      rep.pictures.push({ slot, key, map, list, columns, rows: p.rows + (border ? 2 : 0), firstRow: border ? 1 : 0,
        tiles: p.distinctTiles, newTiles: tiles.written.length - before, palettes: used.length });
    }
    const table = (key: SceneKey) => { const c = new CodeBuf(0); for (let s = 0; s < 4; s++) { const r = rep.pictures.find(x => x.slot === s && x.key === key); c.l(r?.list ?? 0).l(r?.map ?? 0); } return c.bytes(); };
    for (const r of rep.pictures) if (r.key === 'scene/intro') {
      // {cell map, centre of the zoom (x, y counting up), columns, x}
      const c = new CodeBuf(0); c.l(r.map).w(0xa0, 0xff80, SCENE_COLUMNS, 0);
      const rec = COURSE_INTRO_RECORDS + COURSE_INTRO_STRIDE * r.slot;
      image.w32(rec, r.list); image.w32(rec + 4, put(c.bytes(), 'course intro record')); image.w32(rec + 8, 0);
      image.w32(SCENERY_MAPS + 4 * r.slot, r.map); image.w32(SCENERY_PALETTES + 4 * r.slot, r.list);
      setSecondLayer(image, base, r.slot, 0, size => alloc(size, 2, 'best-score picture patch'));
    }
    if (rep.pictures.some(r => r.key === 'scene/clubhouse')) {
      const t = put(table('scene/clubhouse'), 'clubhouse picture table'), at = alloc(buildClubCode(0, 0).bytes.length, 2, 'clubhouse picture routines');
      const c = buildClubCode(at, t);
      image.write(at, c.bytes);
      for (const s of clubSiteBytes(c.hooks)) image.write(s.addr, s.bytes);
    }
    if (rep.pictures.some(r => r.key === 'scene/reaction')) {
      const t = put(table('scene/reaction'), 'reaction picture table'), now = image.slice(REACTION_SITE, 6).slice();
      const at = alloc(buildReactionCode(0, 0, now).length, 2, 'reaction picture routine');
      image.write(at, buildReactionCode(at, t, now));
      image.write(REACTION_SITE, reactionSiteBytes(at));
    }
  } catch (e) {
    if (!(e instanceof SpaceError)) throw e;
    rep.issues.push({ level: 'error', code: 'scene-space', message: e.message });
  }
  rep.tilesUsed = tiles.written.length - start; rep.tilesFree = tiles.remaining;
  return rep;
}
