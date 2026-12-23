/**
 * The object count a hole will have in the ROM: the editor's objects plus the records the export adds
 * (flag and tee when missing, mound positions) and, when the bridge regenerates the 3D-view lists
 * (edited or new holes, see scene3dNeedsRegeneration), the green / bunker / pond stamp records made from
 * the painted terrain in place of the hole's own stamp records. The game has room for 45 records.
 *
 * Imported directly (not re-exported by ./index) because it builds on the bridge, which imports scene3d.
 */
import type { Hole as ModelHole } from '../model/course';
import { OBJECT_TYPE } from '../course/limits';
import { rowToColumnMajor, parseGameObjectAssetId, scene3dNeedsRegeneration } from '../bridge/hole-bridge';
import { generateScene3d, SCENE3D_TYPES, OBJ_GREEN, OBJ_BUNKER, OBJ_POND } from './generate';
import { scene3dSignature } from './signature';
import type { SurfaceFn } from './grid';

export interface ObjectCountPrediction {
  /** records the exported hole will have */
  count: number;
  /** records from the editor's own objects (after flag/tee/mounds) that stay */
  kept: number;
  /** 3D-view stamp records in the exported hole (generated or kept) */
  stamps: number;
  /** stamp records the editor's object list holds (replaced when regenerated) */
  ownStamps: number;
  /** the 3D lists are regenerated from the terrain */
  regenerated: boolean;
  byType: { green: number; bunker: number; pond: number };
}

const cache = new Map<string, { stamps: number; byType: ObjectCountPrediction['byType'] }>();

/** Predict the final object record count of a hole (see the module comment). */
export function predictObjectCount(m: ModelHole, surface: SurfaceFn, mode: 'auto' | 'regenerate' | 'keep' = 'auto'): ObjectCountPrediction {
  const types = m.objects.map(o => o.type ?? parseGameObjectAssetId(o.asset)?.type);
  let base = 0;
  for (const t of types) if (t !== OBJECT_TYPE.MOUND) base++;
  // custom objects never count as stamps (they export with their behaviour's game type)
  const ownStamps = m.objects.filter((o, i) => !/^(user|pack):/.test(o.asset) && types[i] !== undefined && SCENE3D_TYPES.has(types[i]!)).length;
  if (!types.includes(OBJECT_TYPE.FLAG)) base++;
  if (!types.includes(OBJECT_TYPE.TEE)) base++;
  base += m.mounds.length;
  const regenerated = scene3dNeedsRegeneration(m, mode);
  const own = { green: 0, bunker: 0, pond: 0 };
  m.objects.forEach((o, i) => { if (/^(user|pack):/.test(o.asset)) return; const t = types[i]; if (t === OBJ_GREEN) own.green++; else if (t === OBJ_BUNKER) own.bunker++; else if (t === OBJ_POND) own.pond++; });
  if (!regenerated) return { count: base, kept: base - ownStamps, stamps: ownStamps, ownStamps, regenerated, byType: own };
  const stampObjs = m.objects.filter((o, i) => !/^(user|pack):/.test(o.asset) && types[i] !== undefined && SCENE3D_TYPES.has(types[i]!)).map(o => ({ type: types[m.objects.indexOf(o)]!, x: o.x, y: o.y }));
  const key = scene3dSignature(m.terrain, m.width, m.height, stampObjs);
  let g = cache.get(key);
  if (!g) {
    const objects = stampObjs.map(o => ({ type: o.type, flags: 0, x: o.x & 0xffff, y: o.y & 0xffff }));
    const tee = { type: OBJECT_TYPE.TEE, flags: 0, x: m.tee.x & 0xffff, y: m.tee.y & 0xffff };
    const r = generateScene3d({ width: m.width, height: m.height, map: rowToColumnMajor(m.terrain, m.width, m.height), objects: [tee, ...objects] }, surface);
    const st = r.objects.filter(o => SCENE3D_TYPES.has(o.type));
    g = { stamps: st.length, byType: { green: st.filter(o => o.type === OBJ_GREEN).length, bunker: st.filter(o => o.type === OBJ_BUNKER).length, pond: st.filter(o => o.type === OBJ_POND).length } };
    if (cache.size > 512) cache.clear();
    cache.set(key, g);
  }
  const kept = base - ownStamps;
  return { count: kept + g.stamps, kept, stamps: g.stamps, ownStamps, regenerated, byType: g.byType };
}
