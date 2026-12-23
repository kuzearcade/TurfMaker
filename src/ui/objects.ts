/**
 * Helpers for raw hole-object records. Flag (type 3), mound (type 6) and tee (type 7) records
 * are kept in hole.objects so exports stay faithful, but the editor manages them through
 * hole.tee / hole.pins / hole.mounds: they are not drawn, picked or moved as objects.
 */
import type { Hole, HoleObject, Point } from '../core/model/course';

export const MANAGED_OBJECT_TYPES: ReadonlySet<number> = new Set([3, 6, 7]);

/** Raw game object type of a record: explicit type, else parsed from "game:<course>/obj/<hex>". */
export function objectType(o: HoleObject): number | undefined {
  if (o.type !== undefined) return o.type;
  const m = /^game:[a-z]+\/obj\/([0-9a-f]+)$/i.exec(o.asset);
  return m ? parseInt(m[1]!, 16) : undefined;
}

export function isManagedObject(o: HoleObject): boolean {
  const t = objectType(o);
  return t !== undefined && MANAGED_OBJECT_TYPES.has(t);
}

/**
 * Copy of objects with the existing tee/mound records moved to the given positions
 * (the first type-7 record takes the tee; type-6 records take the mounds in order; surplus
 * type-6 records are dropped). Missing records are not added here: the export bridge inserts them.
 */
export function syncManagedRecords(objects: HoleObject[], tee: Point | undefined, mounds: Point[] | undefined): HoleObject[] {
  let teeDone = false, mi = 0;
  const out: HoleObject[] = [];
  for (const o of objects) {
    const t = objectType(o);
    if (t === 7 && tee && !teeDone) { out.push({ ...o, x: tee.x, y: tee.y }); teeDone = true; continue; }
    if (t === 6 && mounds) { const p = mounds[mi++]; if (p) out.push({ ...o, x: p.x, y: p.y }); continue; }
    out.push({ ...o });
  }
  return out;
}

export type HoleWithRecords = Pick<Hole, 'objects' | 'tee' | 'mounds'>;
