/**
 * Converters between the editor model (src/core/model/course.ts: terrain ROW-major, objects as asset
 * references, tee/pins/mounds as separate fields) and the ROM hole format (src/core/course: terrain
 * COLUMN-major, raw object records, cup grid and markers).
 *
 * The conversion is lossless for original holes: original -> model -> core -> bytes is byte-identical.
 * Fields the editor does not edit yet (hole flags, cup grid, markers) travel in hole.extra under
 * "game.*" keys, so they also survive a save to .ntmcourse.xml.
 */
import type { Hole as CoreHole, HoleObject as CoreObject } from '../course/types';
import type { Hole as ModelHole, HoleObject as ModelObject, Point } from '../model/course';
import { OBJECT_TYPE, normalizeObjectOrder } from '../course/limits';
import { withRaisedFlags } from '../course/height';
import { withHillRings, type HillRing } from '../course/hills';
import { withGreenRoom } from '../course/green-room';
import { isCustomTerrainWord, decodeCustomTerrainWord, holeTextureRefs } from '../customassets/terrain';
import { generateScene3d, scene3dSignature, type SurfaceFn } from '../scene3d';

/** hole.extra key holding the fingerprint of the terrain + 3D stamp objects at import time (see scene3d). */
export const SCENE3D_SIG_KEY = 'game.scene3d';

export const COURSE_KEYS = ['usa', 'germany', 'japan', 'australia'] as const;
export type CourseKey = typeof COURSE_KEYS[number];

/** Default flags for records the bridge has to create (values seen in the originals). */
const NEW_TEE_FLAGS = 0x01;
const NEW_MOUND_FLAGS = 0x06;

export class BridgeError extends Error {
  constructor(readonly problems: string[]) { super(problems.join('; ')); }
}

/** Catalogue id for a raw game object type taken from a given course. */
export function gameObjectAssetId(course: number, type: number): string {
  return 'game:' + COURSE_KEYS[course] + '/obj/' + type.toString(16);
}

/** Raw game object type from a catalogue id ("game:<course>/obj/<hex type>"), or undefined. */
export function parseGameObjectAssetId(id: string): { course: number; type: number } | undefined {
  const m = /^game:([a-z]+)\/obj\/([0-9a-f]{1,2})$/.exec(id);
  if (!m) return undefined;
  const course = (COURSE_KEYS as readonly string[]).indexOf(m[1]!);
  if (course < 0) return undefined;
  return { course, type: parseInt(m[2]!, 16) };
}

export function columnToRowMajor(map: Uint16Array, width: number, height: number): Uint16Array {
  const out = new Uint16Array(width * height);
  for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) out[y * width + x] = map[x * height + y]!;
  return out;
}

export function rowToColumnMajor(terrain: Uint16Array, width: number, height: number): Uint16Array {
  const out = new Uint16Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[x * height + y] = terrain[y * width + x]!;
  return out;
}

const encCup = (h: CoreHole) => h.cupGrid.map(c => c.x + ',' + c.y + ',' + (c.flag ? 1 : 0)).join(';');
const encMarkers = (h: CoreHole) => h.markers.map(m => m.a + ',' + m.b).join(';');

function decList(s: string | undefined, n: number, what: string, problems: string[]): number[][] {
  if (!s) return [];
  const out: number[][] = [];
  for (const item of s.split(';')) {
    const parts = item.split(',').map(Number);
    if (parts.length !== n || parts.some(v => !Number.isInteger(v) || v < 0 || v > 0xffff)) { problems.push('bad ' + what + ' entry "' + item.slice(0, 30) + '"'); continue; }
    out.push(parts);
  }
  return out;
}

/** ROM hole -> editor hole. sourceCourse (0..3) names the course the hole and its objects came from. */
export function originalHoleToModel(core: CoreHole, holeNumber: number, sourceCourse: number): ModelHole {
  const objects: ModelObject[] = core.objects.map(o => ({ asset: gameObjectAssetId(sourceCourse, o.type), type: o.type, flags: o.flags, x: o.x, y: o.y }));
  const tee = core.objects.find(o => o.type === OBJECT_TYPE.TEE);
  const terrain = columnToRowMajor(core.map, core.width, core.height);
  return {
    number: holeNumber,
    name: 'Hole ' + holeNumber,
    notes: '',
    par: core.par,
    width: core.width,
    height: core.height,
    theme: 'game:theme/' + COURSE_KEYS[sourceCourse],
    terrain,
    objects,
    tee: tee ? { x: tee.x, y: tee.y } : { x: 0, y: 0 },
    pins: core.pins.map(p => ({ x: p.x, y: p.y })),
    mounds: core.objects.filter(o => o.type === OBJECT_TYPE.MOUND).map(o => ({ x: o.x, y: o.y })),
    wind: { enabled: true },
    extra: {
      'game.flags': String(core.flags),
      'game.cupGrid': encCup(core),
      'game.markers': encMarkers(core),
      'game.source': COURSE_KEYS[sourceCourse]!,
      [SCENE3D_SIG_KEY]: scene3dSignature(terrain, core.width, core.height, core.objects),
    },
  };
}

/**
 * Editor hole -> ROM hole. Throws BridgeError listing every problem found.
 * Rules: tee and mounds in the model are authoritative for position. The first type-7 record takes model.tee
 * (one is inserted after the flag if missing); type-6 records take model.mounds in order (surplus records are
 * dropped, missing ones appended). The "on raised ground" flag bit of every record follows from the mounds
 * (src/core/course/height.ts), whatever the model says. A type-3 flag record is ensured at index 0. Pins are padded to 8 by
 * repeating the last one.
 */
export interface BridgeOptions {
  /**
   * Resolves a user/pack asset id ("user:..", "pack:..") to the game object type whose behaviour it borrows
   * and whether it is a decoration (no collision). Without it custom objects are refused.
   */
  customObject?: (assetId: string) => { gameType: number; decoration: boolean } | undefined;
  /**
   * Resolves a custom terrain texture cell (asset ref from hole.extra 'custom.terrain.<n>', tile variant)
   * to the real terrain id chosen for it (src/core/customassets/terrain.ts terrainResolver). Without it
   * holes with custom texture cells are refused.
   */
  customTerrain?: (assetRef: string, variant: number) => number | undefined;
  /**
   * 3D-view lists (fairway outline, water crossings, green/bunker/pond stamps; docs/format/scene3d.md).
   * Without this option the lists stored in hole.extra and the model's objects are used as they are.
   * With it, mode 'regenerate' always derives them from the terrain; 'keep' never does; 'auto' (default)
   * keeps them only for a hole whose terrain and stamp objects still match the fingerprint taken when it
   * was imported from the ROM (an untouched original), and regenerates them for everything else (edited
   * or new holes). Holes saved before fingerprints existed keep their lists when they have any.
   */
  scene3d?: { surface: SurfaceFn; mode?: 'auto' | 'regenerate' | 'keep' };
  /** Lay the original game's shaded ring around mounds that have none, so hills show from overhead (src/core/course/hills.ts). */
  hills?: { ring: HillRing; surface: SurfaceFn };
  /** Widen the map when the green is too close to its right edge for the putting view (src/core/course/green-room.ts). */
  greenRoom?: boolean;
}

/** Would modelHoleToCore regenerate this hole's 3D lists under the given mode? */
export function scene3dNeedsRegeneration(m: ModelHole, mode: 'auto' | 'regenerate' | 'keep' = 'auto'): boolean {
  if (mode !== 'auto') return mode === 'regenerate';
  const ex = m.extra ?? {};
  const sig = ex[SCENE3D_SIG_KEY];
  if (sig === undefined) return ex['game.cupGrid'] === undefined && ex['game.markers'] === undefined;
  const objs = m.objects.map(o => ({ type: o.type ?? parseGameObjectAssetId(o.asset)?.type ?? -1, x: o.x, y: o.y }));
  return scene3dSignature(m.terrain, m.width, m.height, objs) !== sig;
}

/** Record flag bit our obstacle hook reads as "no collision" (src/core/customassets/patches-objects.ts). */
export const CUSTOM_NOHIT_FLAG = 0x80;

function resolveCustomTerrain(m: ModelHole, opts: BridgeOptions, problems: string[], where: string): Uint16Array {
  let out: Uint16Array | undefined;
  let refs: Map<number, string> | undefined;
  const bad = new Set<string>();
  for (let i = 0; i < m.terrain.length; i++) {
    const w = m.terrain[i]!;
    if (!isCustomTerrainWord(w)) continue;
    out ??= m.terrain.slice();
    refs ??= holeTextureRefs(m.extra);
    const d = decodeCustomTerrainWord(w);
    const ref = refs.get(d.n);
    const id = ref !== undefined ? opts.customTerrain?.(ref, d.variant) : undefined;
    if (id === undefined) { bad.add(ref ?? 'slot ' + d.n); continue; }
    out[i] = id | d.gameFlags;
  }
  for (const b of bad) problems.push(where + 'custom terrain texture "' + b + '" cannot be exported (asset missing or not planned)');
  return out ?? m.terrain;
}

export function modelHoleToCore(m: ModelHole, opts: BridgeOptions = {}): CoreHole {
  const problems: string[] = [];
  const where = 'hole ' + m.number + ': ';
  if (m.terrain.length !== m.width * m.height) problems.push(where + 'terrain size does not match width*height');
  const objs: CoreObject[] = [];
  for (const o of m.objects) {
    if (/^(user|pack):/.test(o.asset)) {
      const c = opts.customObject?.(o.asset);
      if (!c) { problems.push(where + 'custom object "' + o.asset + '" cannot be exported (asset missing or not an object)'); continue; }
      objs.push({ type: c.gameType, flags: ((o.flags & 0x7f) | (c.decoration ? CUSTOM_NOHIT_FLAG : 0)) & 0xff, x: o.x & 0xffff, y: o.y & 0xffff, custom: o.asset });
      continue;
    }
    let type = o.type;
    if (type === undefined) {
      const g = parseGameObjectAssetId(o.asset);
      if (g) type = g.type;
    }
    if (type === undefined) { problems.push(where + 'object "' + o.asset + '" has no game object type (custom assets are not exportable yet)'); continue; }
    objs.push({ type, flags: o.flags & 0xff, x: o.x & 0xffff, y: o.y & 0xffff });
  }
  if (objs[0]?.type !== OBJECT_TYPE.FLAG) {
    const fi = objs.findIndex(o => o.type === OBJECT_TYPE.FLAG);
    if (fi > 0) objs.unshift(objs.splice(fi, 1)[0]!);
    else objs.unshift({ type: OBJECT_TYPE.FLAG, flags: 0, x: 0, y: 0 });
  }
  const tee = objs.find(o => o.type === OBJECT_TYPE.TEE);
  if (tee) { tee.x = m.tee.x; tee.y = m.tee.y; }
  else objs.splice(1, 0, { type: OBJECT_TYPE.TEE, flags: NEW_TEE_FLAGS, x: m.tee.x, y: m.tee.y });
  // mounds
  let mi = 0;
  const withMounds: CoreObject[] = [];
  for (const o of objs) {
    if (o.type !== OBJECT_TYPE.MOUND) { withMounds.push(o); continue; }
    const p: Point | undefined = m.mounds[mi++];
    if (p) withMounds.push({ ...o, x: p.x, y: p.y });
  }
  for (; mi < m.mounds.length; mi++) withMounds.push({ type: OBJECT_TYPE.MOUND, flags: NEW_MOUND_FLAGS, x: m.mounds[mi]!.x, y: m.mounds[mi]!.y });
  // trees may be placed in any order in the editor; the game stops unless they are listed from top to bottom
  const ordered = normalizeObjectOrder(withMounds);

  if (m.pins.length === 0) problems.push(where + 'needs at least one pin position');
  if (m.pins.length > 8) problems.push(where + 'at most 8 pin positions');
  const pins = m.pins.slice(0, 8).map(p => ({ x: p.x, y: p.y }));
  while (pins.length && pins.length < 8) pins.push({ ...pins[pins.length - 1]! });

  const ex = m.extra ?? {};
  const flags = ex['game.flags'] !== undefined ? Number(ex['game.flags']) : 0;
  if (!Number.isInteger(flags) || flags < 0 || flags > 0xff) problems.push(where + 'bad game.flags');
  const cupGrid = decList(ex['game.cupGrid'], 3, 'cup-grid', problems).map(([x, y, f]) => ({ x: x!, y: y! & 0x7fff, flag: f === 1 }));
  const markers = decList(ex['game.markers'], 2, 'marker', problems).map(([a, b]) => ({ a: a!, b: b! }));
  const terrain = resolveCustomTerrain(m, opts, problems, where);
  if (problems.length) throw new BridgeError(problems);
  const core: CoreHole = {
    flags, par: m.par, width: m.width, height: m.height,
    map: rowToColumnMajor(terrain, m.width, m.height),
    objects: ordered, cupGrid, markers, pins,
  };
  if (opts.scene3d && scene3dNeedsRegeneration(m, opts.scene3d.mode)) {
    const g = generateScene3d(core, opts.scene3d.surface);
    core.cupGrid = g.cupGrid; core.markers = g.markers; core.objects = g.objects;
  }
  core.objects = withRaisedFlags(core.objects, core.pins);
  if (opts.hills) {
    const ringed = withHillRings(m.terrain, m.width, m.height, m.mounds, opts.hills.ring, opts.hills.surface);
    if (ringed !== m.terrain) core.map = rowToColumnMajor(resolveCustomTerrain({ ...m, terrain: ringed }, opts, problems, where), m.width, m.height);
  }
  return opts.greenRoom ? withGreenRoom(core) : core;
}
