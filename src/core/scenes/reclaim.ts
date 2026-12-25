/**
 * Sprite tiles and map space of original pictures that an export no longer shows (docs/format/artwork.md).
 *
 * The sky bands, the course intro pictures and the reaction backdrops are cell maps. A picture is freed only when
 * no slot can show it any more and every pointer to it in the program ROM is one of the table entries listed here.
 * A freed picture's tile joins the pool only when nothing else uses it: no frame of the frame bank, no picture that
 * stays, no other word of the region that holds all cell maps (scorecards, title, how-to-play ... all lie there, so
 * the staff roll and the attract mode are covered too), and not the hole-map range.
 */
import type { P1Image } from '../rom/p1';
import { BACKDROP_TABLE } from '../catalogue/themes';
import { exclusiveTiles, longRefs, TERRAIN_TILE_RANGE, type TileRefIndex } from '../identity/tiles';
import { COURSE_INTRO_RECORDS, COURSE_INTRO_STRIDE, SCENERY_MAPS } from '../identity/tables';
import { PICTURE_SITE, originalSecondLayers } from '../patches/australia-picture';
import { LAWN_RECORD } from '../themes-custom/ground-house';

/** Every cell map of the game lies in here (the whole region counts as "in use" except the freed maps). */
export const CELL_MAP_REGION = { start: 0x239298, end: 0x24f884 } as const;
/** Ranking screen: band cell map per slot. Reaction screen: cell map per slot. */
export const CLUB_MAPS = 0x78b60, REACTION_MAPS = 0x7ba8a;
export const BAND_CELLS = 32 * 6, INTRO_CELLS = 20 * 16, REACTION_CELLS = 32 * 16;

/** Which original pictures the exported game can still show, by the course they belong to. */
export interface PictureUse {
  bands: ReadonlySet<number>;
  intros: ReadonlySet<number>;
  reactions: ReadonlySet<number>;
  /** the lawn strip of the ranking screen */
  lawn: boolean;
}

export interface OriginalMap { kind: 'band' | 'intro' | 'reaction'; course: number; addr: number; cells: number }

/** The cell maps of the original pictures (a course's intro can have two layers). */
export function originalMaps(p1: P1Image): OriginalMap[] {
  const out: OriginalMap[] = [];
  const add = (m: OriginalMap) => { if (m.addr && !out.some(o => o.addr === m.addr && o.course === m.course && o.kind === m.kind)) out.push(m); };
  const second = originalSecondLayers(p1);
  for (let course = 0; course < 4; course++) {
    add({ kind: 'band', course, addr: p1.u32(BACKDROP_TABLE + 8 * course), cells: BAND_CELLS });
    add({ kind: 'band', course, addr: p1.u32(CLUB_MAPS + 4 * course), cells: BAND_CELLS });
    const rec = COURSE_INTRO_RECORDS + COURSE_INTRO_STRIDE * course;
    for (const at of [p1.u32(rec + 4), p1.u32(rec + 8)]) if (at) add({ kind: 'intro', course, addr: p1.u32(at), cells: INTRO_CELLS });
    add({ kind: 'intro', course, addr: p1.u32(SCENERY_MAPS + 4 * course), cells: INTRO_CELLS });
    add({ kind: 'intro', course, addr: second[course]!, cells: INTRO_CELLS });
    add({ kind: 'reaction', course, addr: p1.u32(REACTION_MAPS + 4 * course), cells: REACTION_CELLS });
  }
  return out;
}

/** Program ROM addresses that may hold a pointer to one of these maps. */
function knownPointers(p1: P1Image): Set<number> {
  const out = new Set<number>([PICTURE_SITE + 20]);
  for (let c = 0; c < 4; c++) {
    for (const a of [BACKDROP_TABLE + 8 * c, CLUB_MAPS + 4 * c, SCENERY_MAPS + 4 * c, REACTION_MAPS + 4 * c]) out.add(a);
    const rec = COURSE_INTRO_RECORDS + COURSE_INTRO_STRIDE * c;
    for (const at of [p1.u32(rec + 4), p1.u32(rec + 8)]) if (at) out.add(at);
  }
  return out;
}

export const cellTile = (p1: P1Image, addr: number): number => p1.u16(addr) | (((p1.u16(addr + 2) >> 4) & 0xf) << 16);

export interface Reclaimed {
  tiles: number[];
  /** maps nothing points at any more (program ROM ranges that may be reused) */
  maps: OriginalMap[];
}

export function reclaimPictures(base: P1Image, idx: TileRefIndex, use: PictureUse): Reclaimed {
  const all = originalMaps(base).filter(m => m.addr >= CELL_MAP_REGION.start && m.addr + 4 * m.cells <= CELL_MAP_REGION.end && !(m.addr & 1));
  const used = (m: OriginalMap) => (m.kind === 'band' ? use.bands : m.kind === 'intro' ? use.intros : use.reactions).has(m.course);
  const pointers = knownPointers(base), refs = longRefs(base, all.map(m => m.addr));
  // a map shared by several courses stays while any of them shows it
  const kept = new Set(all.filter(m => used(m) || refs.get(m.addr)!.some(r => !pointers.has(r))).map(m => m.addr));
  const free = all.filter((m, i) => !kept.has(m.addr) && all.findIndex(o => o.addr === m.addr) === i
    && !all.some(o => kept.has(o.addr) && o.addr < m.addr + 4 * m.cells && m.addr < o.addr + 4 * o.cells));
  const tiles = new Set<number>(), inFree = new Set<number>();
  for (const m of free) for (let i = 0; i < m.cells; i++) { inFree.add(m.addr + 4 * i); inFree.add(m.addr + 4 * i + 2); tiles.add(cellTile(base, m.addr + 4 * i)); }
  if (!use.lawn) {
    const frame = base.u32(LAWN_RECORD);
    if (idx.byAddr.has(frame)) for (const t of exclusiveTiles(base, idx, [{ frame, ptrAddr: [LAWN_RECORD] }]).tiles) tiles.add(t);
  }
  if (!tiles.size) return { tiles: [], maps: [] };
  const lawn = use.lawn ? undefined : base.u32(LAWN_RECORD);
  const elsewhere = new Set<number>();
  for (let a = CELL_MAP_REGION.start; a < CELL_MAP_REGION.end; a += 2) if (!inFree.has(a)) { elsewhere.add(base.u16(a)); elsewhere.add(cellTile(base, a)); }
  const mine = [...tiles].filter(t => t > 0 && !elsewhere.has(t) && !(t >= TERRAIN_TILE_RANGE.start && t < TERRAIN_TILE_RANGE.end)
    && ![...(idx.users.get(t) ?? [])].some(f => f !== lawn));
  return { tiles: mine.sort((a, b) => a - b), maps: free };
}
