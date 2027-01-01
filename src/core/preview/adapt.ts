/**
 * Adapters from the editor model (src/core/model, row-major terrain) to the preview and
 * physics inputs (column-major, as in src/core/course).
 */
import type { P1Image } from '../rom/p1';
import type { Hole as ModelHole } from '../model/course';
import type { Hole as CoreHole } from '../course/types';
import { isRaised, RAISED_FLAG } from '../course/height';
import { readHillRing, withHillRings } from '../course/hills';
import { rowToColumnMajor, parseGameObjectAssetId, COURSE_KEYS } from '../bridge/hole-bridge';
import { collisionFor } from '../catalogue/objects';
import { HoleWorld, type Obstacle } from '../physics/world';
import type { ViewHole } from './view';
import { modelHoleToCore } from '../bridge/hole-bridge';
import { romSurfaceFn } from '../scene3d/grid';
import { resolveTerrainPlaceholders } from '../customassets/terrain';

/**
 * Plain fill word per surface code (the catalogue's "game:terrain/fill/<surface>" brushes, read
 * from the ROM by src/core/catalogue pickFillBrushes; these are the ids it picks). Custom texture
 * cells (placeholder words, bit 15) are shown and played as the fill of their surface.
 */
export const SURFACE_FILL_WORDS: Readonly<Record<number, number>> = {
  0: 0x010, 1: 0x110, 2: 0xb00, 3: 0x500, 4: 0x010, 5: 0x390, 6: 0x090, 7: 0x190, 8: 0xc80, 0xb: 0xb9f,
};
export type FillWord = (surface: number) => number | undefined;
export const defaultFillWord: FillWord = s => SURFACE_FILL_WORDS[s];

/**
 * Row-major terrain with every custom-texture placeholder replaced by a real word: toWord when it
 * gives one (e.g. the planned id of an export plan), else the plain fill of the placeholder's
 * surface. The input is returned unchanged when it has no placeholders.
 */
export function resolvedTerrain(h: Pick<ModelHole, 'terrain' | 'extra'>, fill: FillWord = defaultFillWord,
  toWord?: (ref: string | undefined, variant: number, surface: number) => number | undefined): Uint16Array {
  return resolveTerrainPlaceholders(h.terrain, h.extra, (ref, v, surface) => toWord?.(ref, v, surface) ?? fill(surface) ?? defaultFillWord(surface) ?? SURFACE_FILL_WORDS[0]);
}

/** Behaviour of a custom (user/pack) object: game type it borrows, decoration = no collision. */
export type CustomObjectBehaviour = (assetId: string) => { gameType: number; decoration: boolean } | undefined;
/** Flag bit the custom-object hook treats as "no collision" (src/core/customassets NOHIT_FLAG). */
const NOHIT = 0x80;
const CUSTOM_ASSET = /^(user|pack):/;

export interface PlayHole {
  view: ViewHole;
  par: number;
  tee: { x: number; y: number };
  pins: { x: number; y: number }[];
  mounds: { x: number; y: number }[];
  theme: number;
  /** hole number 1..18 when known */
  number?: number;
  /**
   * The hole as the game stores it (outline, crossings, stamps, pins), when it could be built:
   * the faithful game view needs it. For edited holes the 3D lists are regenerated from the
   * terrain exactly as an export would do.
   */
  core?: CoreHole;
}

/** Course index of a theme asset id ("game:theme/usa" -> 0); 0 when unknown. */
export function themeIndex(theme: string | undefined): number {
  const m = /^game:theme\/([a-z]+)$/.exec(theme ?? '');
  const i = m ? (COURSE_KEYS as readonly string[]).indexOf(m[1]!) : -1;
  return i < 0 ? 0 : i;
}

/**
 * Core (ROM-format) copy of an editor hole for the game-view preview, built by the export
 * bridge with 3D-list regeneration. Custom (user/pack) objects are left out, since the game
 * code only knows its own object types. Returns undefined when the hole cannot be exported yet.
 */
export function previewCoreHole(p1: P1Image, h: ModelHole, fill: FillWord = defaultFillWord): CoreHole | undefined {
  try {
    const plain: ModelHole = { ...h, terrain: resolvedTerrain(h, fill), objects: h.objects.filter(o => !CUSTOM_ASSET.test(o.asset)) };
    const surface = romSurfaceFn(p1);
    return modelHoleToCore(plain, { scene3d: { surface, mode: 'auto' }, hills: { ring: readHillRing(p1), surface } });
  } catch {
    return undefined;
  }
}

export interface PlayHoleOptions {
  /** plain fill word per surface for custom-texture cells (default SURFACE_FILL_WORDS) */
  fillWord?: FillWord;
  /** custom objects: the game type whose collision they use (decorations never collide) */
  customObject?: CustomObjectBehaviour;
}

export function playHoleFromModel(h: ModelHole, p1?: P1Image, opts: PlayHoleOptions = {}): PlayHole {
  const raised = (o: { x: number; y: number; flags: number }) => (isRaised(h.mounds, o.x, o.y) ? o.flags | RAISED_FLAG : o.flags & ~RAISED_FLAG);
  const objects = h.objects.map(o => {
    const c = CUSTOM_ASSET.test(o.asset) ? opts.customObject?.(o.asset) : undefined;
    if (c) return { type: c.gameType, x: o.x, y: o.y, flags: (raised(o) & 0x7f) | (c.decoration ? NOHIT : 0) };
    return { type: o.type ?? parseGameObjectAssetId(o.asset)?.type ?? -1, x: o.x, y: o.y, flags: raised(o) };
  }).filter(o => o.type >= 0);
  const fill = opts.fillWord ?? defaultFillWord;
  let terrain = resolvedTerrain(h, fill);
  if (p1 && h.mounds.length) terrain = withHillRings(terrain, h.width, h.height, h.mounds, readHillRing(p1), romSurfaceFn(p1));
  return {
    view: { width: h.width, height: h.height, map: rowToColumnMajor(terrain, h.width, h.height), objects },
    par: h.par, tee: { ...h.tee }, pins: h.pins.map(p => ({ ...p })), mounds: h.mounds.map(p => ({ ...p })), theme: themeIndex(h.theme),
    number: h.number, core: p1 ? previewCoreHole(p1, h, fill) : undefined,
  };
}

/** Original hole (src/core/course). The tee is the type-7 object; mounds are type-6 objects. */
export function playHoleFromCore(h: CoreHole, course = 0): PlayHole {
  const tee = h.objects.find(o => o.type === 7) ?? { x: h.width * 8, y: h.height * 16 - 64 };
  return {
    view: { width: h.width, height: h.height, map: h.map, objects: h.objects.map(o => ({ type: o.type, x: o.x, y: o.y, flags: o.flags })) },
    par: h.par, tee: { x: tee.x, y: tee.y }, pins: h.pins.map(p => ({ ...p })),
    mounds: h.objects.filter(o => o.type === 6).map(o => ({ x: o.x, y: o.y })), theme: course, core: h,
  };
}

/** Physics world for a play hole (slotCourse picks the tree collision shape, as in the game). */
export function worldFor(p1: P1Image, h: PlayHole, pin: number, slotCourse = h.theme, band: { yLo: number; yHi: number } | null = null): HoleWorld {
  const obstacles: Obstacle[] = [];
  for (const o of h.view.objects) {
    if ((o.flags ?? 0) & 4) continue; // no actor spawned
    if ((o.flags ?? 0) & NOHIT) continue; // custom decoration: the export's obstacle hook skips it
    let bands: Obstacle['bands'] = [];
    try { bands = collisionFor(p1, o.type, slotCourse); } catch { bands = []; }
    if (bands.length) obstacles.push({ ...o, bands });
  }
  const p = h.pins[pin] ?? h.pins[0] ?? { x: h.view.width * 8, y: 64 };
  return new HoleWorld(p1, { map: h.view.map, width: h.view.width, height: h.view.height, mounds: h.mounds, band, pin: p, obstacles });
}
