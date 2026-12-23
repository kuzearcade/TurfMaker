/**
 * Undoable edits on a Course (command pattern). Commands mutate the course in place and
 * describe what changed so views can refresh only what they need.
 */
import type { Course, CourseMeta, Hole, ArtworkSettings, CourseThemes, EmbeddedAsset } from '../core/model/course';
import { isManagedObject, syncManagedRecords } from './objects';

export type Change =
  | { kind: 'terrain'; hole: number; x0: number; y0: number; x1: number; y1: number }
  | { kind: 'hole'; hole: number }       // any hole field (objects, pins, par, size...)
  | { kind: 'meta' }
  | { kind: 'all' };

export interface Command {
  readonly label: string;
  apply(c: Course): Change;
  revert(c: Course): Change;
  /** try to absorb the next command (same kind, same target); return true if merged */
  merge?(next: Command): boolean;
}

function clone<T>(v: T): T { return structuredClone(v); }

/** Terrain cells changed: parallel arrays of cell index, old value, new value. */
export class TerrainCommand implements Command {
  /** extra: hole.extra before / after when the gesture also changed it (custom texture slots) */
  constructor(readonly label: string, readonly hole: number, readonly idx: Int32Array, readonly before: Uint16Array, readonly after: Uint16Array,
    readonly extra?: { before: Record<string, string> | undefined; after: Record<string, string> | undefined }) {}
  private run(c: Course, vals: Uint16Array, extra?: Record<string, string>): Change {
    const h = c.holes[this.hole]!;
    if (this.extra) { if (extra) h.extra = { ...extra }; else delete h.extra; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < this.idx.length; i++) {
      const k = this.idx[i]!;
      h.terrain[k] = vals[i]!;
      const x = k % h.width, y = (k - x) / h.width;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (!this.idx.length) return { kind: 'hole', hole: this.hole };
    return { kind: 'terrain', hole: this.hole, x0, y0, x1: x1 + 1, y1: y1 + 1 };
  }
  apply(c: Course): Change { return this.run(c, this.after, this.extra?.after); }
  revert(c: Course): Change { return this.run(c, this.before, this.extra?.before); }
}

const sameExtra = (a: Record<string, string> | undefined, b: Record<string, string> | undefined): boolean => {
  const ka = Object.keys(a ?? {}), kb = Object.keys(b ?? {});
  return ka.length === kb.length && ka.every(k => a![k] === b?.[k]);
};

/** Collects terrain writes during one gesture (brush stroke, fill) into one command. */
export class TerrainBatch {
  private before = new Map<number, number>();
  private after = new Map<number, number>();
  /** hole.extra when the gesture started: texture slots added during it are undone with it */
  private extraBefore: Record<string, string> | undefined;
  constructor(readonly hole: number, private h: Hole) { this.extraBefore = h.extra ? { ...h.extra } : undefined; }
  /** write immediately and remember the original value; returns true if the cell changed */
  set(k: number, v: number): boolean {
    const cur = this.h.terrain[k];
    if (cur === undefined || cur === v) return false;
    if (!this.before.has(k)) this.before.set(k, cur);
    this.after.set(k, v);
    this.h.terrain[k] = v;
    return true;
  }
  get size(): number { return this.after.size; }
  /** build the (already applied) command; null if nothing changed overall */
  finish(label: string): TerrainCommand | null {
    const keys: number[] = [];
    for (const [k, v] of this.after) if (this.before.get(k) !== v) keys.push(k);
    const extraAfter = this.h.extra ? { ...this.h.extra } : undefined;
    const extraChanged = !sameExtra(this.extraBefore, extraAfter);
    if (!keys.length) {
      // nothing painted: drop a texture slot the gesture reserved
      if (extraChanged) { if (this.extraBefore) this.h.extra = { ...this.extraBefore }; else delete this.h.extra; }
      return null;
    }
    keys.sort((a, b) => a - b);
    return new TerrainCommand(label, this.hole, Int32Array.from(keys), Uint16Array.from(keys, k => this.before.get(k)!), Uint16Array.from(keys, k => this.after.get(k)!),
      extraChanged ? { before: this.extraBefore, after: extraAfter } : undefined);
  }
}

type HoleFields = Partial<Omit<Hole, 'number'>>;

/** Replace some fields of a hole (deep-cloned snapshots). Mergeable by key for typing. */
export class HolePatch implements Command {
  private before: HoleFields;
  constructor(readonly label: string, readonly hole: number, c: Course, private after: HoleFields, private mergeKey?: string) {
    const h = c.holes[hole]!;
    // keep the raw tee/mound records in step with the managed fields (see objects.ts)
    if ((after.tee || after.mounds) && !after.objects && h.objects.some(isManagedObject)) {
      after = { ...after, objects: syncManagedRecords(h.objects, after.tee, after.mounds) };
    }
    const b: Record<string, unknown> = {};
    for (const k of Object.keys(after)) b[k] = clone((h as unknown as Record<string, unknown>)[k]);
    this.before = b as HoleFields;
    this.after = clone(after);
  }
  private set(c: Course, f: HoleFields): Change {
    Object.assign(c.holes[this.hole]!, clone(f));
    return { kind: 'hole', hole: this.hole };
  }
  apply(c: Course): Change { return this.set(c, this.after); }
  revert(c: Course): Change { return this.set(c, this.before); }
  merge(next: Command): boolean {
    if (!(next instanceof HolePatch) || !this.mergeKey || next.mergeKey !== this.mergeKey || next.hole !== this.hole) return false;
    Object.assign(this.after, next.after);
    return true;
  }
}

/** meta/artwork: partial merge; themes/embeddedAssets: whole value replaced when the key is present */
type MetaFields = { meta?: Partial<CourseMeta>; artwork?: Partial<ArtworkSettings>; themes?: CourseThemes | undefined; embeddedAssets?: EmbeddedAsset[] };

export class MetaPatch implements Command {
  private before: MetaFields;
  constructor(readonly label: string, c: Course, private after: MetaFields, private mergeKey?: string) {
    this.before = {};
    if (after.meta) { const b: Record<string, unknown> = {}; for (const k of Object.keys(after.meta)) b[k] = clone((c.meta as unknown as Record<string, unknown>)[k]); this.before.meta = b as Partial<CourseMeta>; }
    if (after.artwork) { const b: Record<string, unknown> = {}; for (const k of Object.keys(after.artwork)) b[k] = clone((c.artwork as unknown as Record<string, unknown>)[k]); this.before.artwork = b as Partial<ArtworkSettings>; }
    if ('themes' in after) this.before.themes = clone(c.themes);
    if ('embeddedAssets' in after) this.before.embeddedAssets = clone(c.embeddedAssets);
    this.after = clone(after);
  }
  private set(c: Course, f: MetaFields): Change {
    if (f.meta) { Object.assign(c.meta, clone(f.meta)); for (const [k, v] of Object.entries(f.meta)) if (v === undefined) delete (c.meta as unknown as Record<string, unknown>)[k]; }
    if (f.artwork) Object.assign(c.artwork, clone(f.artwork));
    if ('themes' in f) { if (f.themes) c.themes = clone(f.themes); else delete c.themes; }
    if ('embeddedAssets' in f) c.embeddedAssets = clone(f.embeddedAssets ?? []);
    return { kind: 'meta' };
  }
  apply(c: Course): Change { return this.set(c, this.after); }
  revert(c: Course): Change { return this.set(c, this.before); }
  merge(next: Command): boolean {
    if (!(next instanceof MetaPatch) || !this.mergeKey || next.mergeKey !== this.mergeKey) return false;
    if (next.after.meta) this.after.meta = { ...this.after.meta, ...next.after.meta };
    if (next.after.artwork) this.after.artwork = { ...this.after.artwork, ...next.after.artwork };
    if ('themes' in next.after) this.after.themes = next.after.themes;
    if ('embeddedAssets' in next.after) this.after.embeddedAssets = next.after.embeddedAssets;
    return true;
  }
}

/** Several commands as one undo step. */
export class CompositeCommand implements Command {
  constructor(readonly label: string, private parts: Command[]) {}
  apply(c: Course): Change { let ch: Change = { kind: 'all' }; for (const p of this.parts) ch = p.apply(c); return this.parts.length === 1 ? ch : { kind: 'all' }; }
  revert(c: Course): Change { let ch: Change = { kind: 'all' }; for (let i = this.parts.length - 1; i >= 0; i--) ch = this.parts[i]!.revert(c); return this.parts.length === 1 ? ch : { kind: 'all' }; }
}

/** Replace a whole hole (import original hole, resize, new template). */
export class ReplaceHole implements Command {
  private before: Hole;
  private after: Hole;
  constructor(readonly label: string, readonly hole: number, c: Course, next: Hole) {
    this.before = clone(c.holes[hole]!);
    this.after = clone({ ...next, number: hole + 1 });
  }
  apply(c: Course): Change { c.holes[this.hole] = clone(this.after); return { kind: 'hole', hole: this.hole }; }
  revert(c: Course): Change { c.holes[this.hole] = clone(this.before); return { kind: 'hole', hole: this.hole }; }
}
