/**
 * Editor state: open courses (tabs), each with its own undo/redo history, plus the
 * current hole, tool, brush and view options. No DOM access, so it is unit-testable.
 */
import { type Course, type Hole, emptyCourse, emptyHole } from '../core/model/course';
import type { Change, Command } from './commands';
import type { CatalogueItem } from './ports';

export type ToolId = 'paint' | 'rect' | 'fill' | 'eraser' | 'eyedropper' | 'select' | 'object' | 'ruler' | 'pan' | 'slope';
export type PaletteFilter = 'all' | 'usa' | 'germany' | 'japan' | 'australia' | 'custom' | 'packs';

export type Selection =
  | { kind: 'object'; index: number }
  | { kind: 'pin'; index: number }
  | { kind: 'mound'; index: number }
  | { kind: 'tee' }
  | { kind: 'region'; x0: number; y0: number; x1: number; y1: number } // cells, end exclusive
  | null;

export interface Clipboard {
  w: number; h: number; cells: Uint16Array;
  objects: { asset: string; type?: number; flags: number; dx: number; dy: number }[];
}

export interface OpenCourse {
  id: string;
  course: Course;
  undo: Command[];
  redo: Command[];
  /** changed since last file save/open */
  dirty: boolean;
  /** changed since last autosave */
  unsynced: boolean;
  fileName?: string;
  /** made by newCourse(), not opened from a file or the autosave */
  blank?: boolean;
  /** opened as part of a course set: courses with the same id belong together (the export offers them all) */
  set?: { id: string; name: string; slot: number };
  lastEditAt: number;
}

export type StoreEvent =
  | Change
  | { kind: 'tabs' } | { kind: 'activeHole' } | { kind: 'tool' } | { kind: 'selection' }
  | { kind: 'view' } | { kind: 'history' };

export const MAX_UNDO = 500;
const MERGE_WINDOW_MS = 1500;

let idCounter = 0;
export function newId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && 'randomUUID' in c) return c.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + (idCounter++).toString(36);
}

export class Store {
  courses: OpenCourse[] = [];
  active = -1;
  holeIndex = 0;
  tool: ToolId = 'paint';
  brush: CatalogueItem | null = null;
  objectBrush: CatalogueItem | null = null;
  brushSize = 1;
  /** paint surface brushes through auto-tiling (when available) */
  autotile = true;
  /** auto-tiling style: prefer one course's words (0-3) or mix all */
  paintStyle: number | 'mix' = 'mix';
  /** green slope brush: direction 0-15 (16 steps = 360 degrees), strength 0-3 */
  slopeDir = 0;
  slopeStrength = 1;
  filter: PaletteFilter = 'all';
  selection: Selection = null;
  grid = true;
  clipboard: Clipboard | null = null;
  private listeners = new Set<(e: StoreEvent) => void>();
  now: () => number = () => Date.now();

  subscribe(fn: (e: StoreEvent) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(e: StoreEvent): void { for (const fn of this.listeners) fn(e); }

  get current(): OpenCourse | undefined { return this.courses[this.active]; }
  get course(): Course | undefined { return this.current?.course; }

  open(course: Course, fileName?: string, id = newId()): OpenCourse {
    const oc: OpenCourse = { id, course, undo: [], redo: [], dirty: false, unsynced: true, lastEditAt: this.now() };
    if (fileName) oc.fileName = fileName;
    this.courses.push(oc);
    this.active = this.courses.length - 1;
    this.holeIndex = 0;
    this.selection = null;
    this.emit({ kind: 'tabs' });
    this.emit({ kind: 'all' });
    return oc;
  }

  /** Terrain word for untouched ground in new/cleared holes (set from the catalogue's eraser word). */
  blankWord = 0;

  /** A fresh hole: blank ground inside, the game's void ring (word 0) on the outer 2 cells. */
  freshHole(n: number, width?: number, height?: number): Hole {
    const h = emptyHole(n, width, height);
    if (this.blankWord) {
      for (let y = 0; y < h.height; y++) for (let x = 0; x < h.width; x++) {
        const edge = x < 2 || y < 2 || x >= h.width - 2 || y >= h.height - 2;
        h.terrain[y * h.width + x] = edge ? 0 : this.blankWord;
      }
    }
    return h;
  }

  /** Set by the editor: page coordinates of a cell centre (end-to-end tests). */
  cellToClient?: (cx: number, cy: number) => { x: number; y: number };
  /** Set by the editor: whether auto-tiling is loaded. */
  autotileReady = false;

  /** Starter layout for new courses (set by the editor from the catalogue); undefined = blank holes. */
  starter?: (h: Hole) => Hole;

  newCourse(): OpenCourse {
    const c = emptyCourse();
    c.holes = c.holes.map(h => { const f = this.freshHole(h.number, h.width, h.height); return this.starter ? this.starter(f) : f; });
    const oc = this.open(c);
    oc.unsynced = false; // nothing worth autosaving until the first edit
    oc.blank = true;
    this.emit({ kind: 'history' }); // redraws the tab, now that it is known to be blank
    return oc;
  }

  close(i: number): void {
    if (i < 0 || i >= this.courses.length) return;
    this.courses.splice(i, 1);
    if (this.active >= this.courses.length) this.active = this.courses.length - 1;
    this.selection = null;
    this.emit({ kind: 'tabs' });
    this.emit({ kind: 'all' });
  }

  activate(i: number): void {
    if (i === this.active || i < 0 || i >= this.courses.length) return;
    this.active = i; this.holeIndex = 0; this.selection = null;
    this.emit({ kind: 'tabs' }); this.emit({ kind: 'all' });
  }

  setHole(i: number): void {
    const n = this.course?.holes.length ?? 18;
    const v = Math.max(0, Math.min(n - 1, i));
    if (v === this.holeIndex) return;
    this.holeIndex = v; this.selection = null;
    this.emit({ kind: 'activeHole' });
  }

  setTool(t: ToolId): void { if (t !== this.tool) { this.tool = t; this.emit({ kind: 'tool' }); } }
  setSelection(s: Selection): void { this.selection = s; this.emit({ kind: 'selection' }); }

  private touched(oc: OpenCourse): void {
    oc.dirty = true; oc.unsynced = true; oc.lastEditAt = this.now();
    oc.course.meta.modified = new Date(this.now()).toISOString();
  }

  /** Apply and record a command on the active course. */
  exec(cmd: Command): void {
    const oc = this.current; if (!oc) return;
    const change = cmd.apply(oc.course);
    this.record(oc, cmd);
    this.emit(change);
  }

  /** Record a command whose effect is already applied (e.g. a live brush stroke). */
  pushApplied(cmd: Command, change?: Change): void {
    const oc = this.current; if (!oc) return;
    this.record(oc, cmd);
    if (change) this.emit(change);
  }

  private record(oc: OpenCourse, cmd: Command): void {
    const last = oc.undo[oc.undo.length - 1];
    const recent = this.now() - oc.lastEditAt < MERGE_WINDOW_MS;
    if (!(last && recent && oc.redo.length === 0 && last.merge?.(cmd))) {
      oc.undo.push(cmd);
      if (oc.undo.length > MAX_UNDO) oc.undo.shift();
    }
    oc.redo = [];
    this.touched(oc);
    this.emit({ kind: 'history' });
  }

  canUndo(): boolean { return !!this.current?.undo.length; }
  canRedo(): boolean { return !!this.current?.redo.length; }

  undo(): string | undefined {
    const oc = this.current; const cmd = oc?.undo.pop(); if (!oc || !cmd) return undefined;
    const ch = cmd.revert(oc.course);
    oc.redo.push(cmd); this.touched(oc); oc.lastEditAt = 0; // never merge across undo
    this.emit(ch); this.emit({ kind: 'history' });
    return cmd.label;
  }

  redo(): string | undefined {
    const oc = this.current; const cmd = oc?.redo.pop(); if (!oc || !cmd) return undefined;
    const ch = cmd.apply(oc.course);
    oc.undo.push(cmd); this.touched(oc); oc.lastEditAt = 0;
    this.emit(ch); this.emit({ kind: 'history' });
    return cmd.label;
  }

  markSaved(fileName?: string, oc: OpenCourse | undefined = this.current): void {
    if (!oc) return;
    oc.dirty = false; if (fileName) oc.fileName = fileName;
    this.emit({ kind: 'tabs' });
  }

  anyDirty(): boolean { return this.courses.some(c => c.dirty); }
}
