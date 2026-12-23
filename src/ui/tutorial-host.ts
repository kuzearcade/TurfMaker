/**
 * Runs the "build your first hole" tutorial inside the editor: opens a dedicated
 * "Tutorial course" tab, wires the step engine to store changes, implements the steps'
 * "Do it for me" actions through undoable store commands, and offers the tutorial on first run.
 */
import { h } from './dom';
import type { Store, OpenCourse } from './store';
import type { Ports, Issue, CatalogueItem } from './ports';
import { HolePatch, TerrainBatch } from './commands';
import { emptyCourse, type Course, type Hole, type HoleObject } from '../core/model/course';
import { deleteProject } from './persist';
import { TutorialEngine } from './tutorial';
import { mountTutorialOverlay, type OverlayHandle } from './tutorial-overlay';
import { tutorialSteps, type TutorialCtx } from './tutorial-steps';

export const TUTORIAL_COURSE_NAME = 'Tutorial course';
export const OFFER_KEY = 'ntm.tutorial.offer';
const TREE_TYPES = [0xa, 5, 4, 0xc];

export interface TutorialEditorApi {
  store: Store;
  ports: Ports;
  hasRom: boolean;
  view: { zoomBy(f: number): void; fit(): void };
  setPlaytest(on: boolean): void;
  isPlaytesting(): boolean;
  save(): Promise<void>;
  /** resize the current hole (keeps the top-left corner) */
  resize(w: number, h: number): void;
  /** built-in + port checks for a course */
  validate(c: Course): Issue[];
  openExport(): void;
  openEmulator(): void;
  dialog(title: string, body: HTMLElement[], buttons: [string, () => boolean | void, string?][]): HTMLDialogElement;
}

export interface TutorialHost {
  start(): void;
  running(): boolean;
  /** the map was zoomed or panned */
  viewChanged(): void;
  playtestChanged(on: boolean): void;
  /** first-run offer banner, or null when it should not be shown */
  offerBanner(): HTMLElement | null;
  engine(): TutorialEngine<TutorialCtx> | undefined;
}

/** First-run offer state: 'never' (don't show again), 'done' (started once), or null. */
export function offerState(): string | null { try { return localStorage.getItem(OFFER_KEY); } catch { return null; } }
function setOfferState(v: 'never' | 'done'): void { try { localStorage.setItem(OFFER_KEY, v); } catch { /* private mode */ } }

/** A new course for the tutorial: hole 1 is blank ground, the others use the starter layout. */
export function tutorialCourse(store: Store): Course {
  const c = emptyCourse();
  c.meta.name = TUTORIAL_COURSE_NAME; c.meta.shortName = 'TUTORIAL'; c.meta.label = 'TUTORIAL';
  c.meta.description = 'Made with the editor tutorial.';
  c.holes = c.holes.map((x, i) => { const f = store.freshHole(x.number, x.width, x.height); return i === 0 || !store.starter ? f : store.starter(f); });
  return c;
}

export function createTutorialHost(api: TutorialEditorApi): TutorialHost {
  const { store, ports } = api;
  let tut: OpenCourse | undefined;
  let engine: TutorialEngine<TutorialCtx> | undefined;
  let overlay: OverlayHandle | undefined;
  let unsub: (() => void) | undefined;
  let banner: HTMLElement | null = null;
  let views = 0, played = false, version = 0;
  const counts = new Map<number, number>();
  let countsVersion = -1;

  const alive = () => !!tut && store.courses.includes(tut);
  const onTut = () => alive() && store.current === tut;
  const hole = (): Hole | undefined => (alive() ? tut!.course.holes[0] : undefined);
  /** make the tutorial course and hole 1 current (before any action) */
  function ensure(): boolean {
    if (!alive()) return false;
    const i = store.courses.indexOf(tut!);
    if (store.active !== i) store.activate(i);
    if (store.holeIndex !== 0) store.setHole(0);
    if (api.isPlaytesting()) api.setPlaytest(false);
    return true;
  }
  const painter = () => (store.autotile ? ports.surfacePainter?.get() : undefined);
  function surfaceBrush(s: number): CatalogueItem | undefined {
    const items = ports.catalogue.items().filter(i => i.group === 'terrain' && i.surface === s && i.terrainWord !== undefined);
    const solid = (i: CatalogueItem) => (i.family ?? 'Solid ground') === 'Solid ground';
    return items.find(i => solid(i) && i.source === 'shared') ?? items.find(solid) ?? items[0];
  }
  function commit(b: TerrainBatch, label: string): void {
    const c = store.course; const cmd = b.finish(label);
    if (c && cmd) store.pushApplied(cmd, cmd.apply(c));
  }
  function paint(label: string, surface: number, run: (hh: Hole, write: (k: number, v: number) => void) => boolean, cells: () => [number, number][]): void {
    if (!ensure()) return;
    const hh = hole()!; const b = new TerrainBatch(0, hh);
    const write = (k: number, v: number) => { b.set(k, v); };
    if (!run(hh, write)) {
      const w = surfaceBrush(surface)?.terrainWord; if (w === undefined) return;
      for (const [x, y] of cells()) if (x >= 0 && y >= 0 && x < hh.width && y < hh.height) write(y * hh.width + x, w);
    }
    commit(b, label);
  }

  const ctx: TutorialCtx = {
    hole,
    surfaceCount(s) {
      const hh = hole(); if (!hh) return 0;
      if (countsVersion !== version) { counts.clear(); countsVersion = version; }
      const hit = counts.get(s); if (hit !== undefined) return hit;
      const sp = ports.surfacePainter?.get();
      let n = 0;
      for (let y = 0; y < hh.height; y++) for (let x = 0; x < hh.width; x++) {
        const word = hh.terrain[y * hh.width + x]!;
        if (word === 0) continue; // the void ring around new holes is not ground
        let v: number | undefined;
        if (sp) { try { v = sp.surfaceAt(hh, x + 0.5, y + 0.5); } catch { v = undefined; } }
        if (v === undefined) v = ports.catalogue.brushForTerrain(word)?.surface;
        if (v === s) n++;
      }
      counts.set(s, n);
      return n;
    },
    history: () => (alive() ? tut!.undo.map(c => c.label) : []),
    viewMoves: () => views,
    hasAutotile: () => !!ports.surfacePainter?.get(),
    canPlaytest: () => api.hasRom,
    playtested: () => played,
    saved: () => alive() && !!tut!.fileName && !tut!.dirty,
    issues: () => {
      const hh = hole(); if (!hh) return [];
      return api.validate({ ...tut!.course, holes: [hh] }).filter(i => i.hole === 1);
    },
    hasRom: () => api.hasRom,
    paintCells: (cells, s, label) => paint(label, s, (hh, write) => { const sp = painter(); if (!sp) return false; sp.cells(hh, cells, s, write); return true; }, () => cells),
    paintDab: (cx, cy, r, s, label) => paint(label, s, (hh, write) => { const sp = painter(); if (!sp) return false; sp.dab(hh, cx + 0.5, cy + 0.5, r, s, write); return true; }, () => {
      const out: [number, number][] = [];
      for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) out.push([x, y]);
      return out;
    }),
    slope: (cx, cy, r, dir, strength) => {
      const sp = ports.surfacePainter?.get(); if (!sp || !ensure()) return;
      const hh = hole()!; const b = new TerrainBatch(0, hh);
      sp.slope(hh, cx + 0.5, cy + 0.5, r, dir, strength, (k, v) => { b.set(k, v); });
      commit(b, 'Green slope');
    },
    resize: (w, hh) => { if (ensure()) api.resize(w, hh); },
    setTee: p => { if (ensure()) store.exec(new HolePatch('Place tee', 0, store.course!, { tee: { x: Math.round(p.x), y: Math.round(p.y) } })); },
    setPins: pins => { if (ensure()) store.exec(new HolePatch('Place pins', 0, store.course!, { pins: pins.slice(0, 8).map(p => ({ x: Math.round(p.x), y: Math.round(p.y) })) })); },
    addObjects: objs => { if (ensure()) store.exec(new HolePatch('Place trees', 0, store.course!, { objects: [...hole()!.objects, ...objs] })); },
    treeObject: p => {
      const cur = store.objectBrush;
      const items = ports.catalogue.items().filter(i => i.group === 'object');
      const b = cur && cur.objectType !== undefined && TREE_TYPES.includes(cur.objectType) ? cur : items.find(i => i.objectType !== undefined && TREE_TYPES.includes(i.objectType)) ?? items[0];
      if (!b) return undefined;
      const o: HoleObject = { asset: b.id, flags: b.objectFlags ?? 0, x: Math.round(p.x), y: Math.round(p.y) };
      if (b.objectType !== undefined) o.type = b.objectType;
      return o;
    },
    patchHole: (fields, label) => { if (ensure()) store.exec(new HolePatch(label, 0, store.course!, fields)); },
    zoomDemo: () => { if (ensure()) api.view.zoomBy(1.4); },
    fit: () => { if (onTut()) api.view.fit(); },
    setPlaytest: on => { if (on ? ensure() : api.isPlaytesting()) api.setPlaytest(on); },
    save: async () => { if (ensure()) await api.save(); },
    openExport: () => { ensure(); api.openExport(); },
    openEmulator: () => { ensure(); api.openEmulator(); },
  };

  function teardown(): void {
    unsub?.(); unsub = undefined;
    overlay?.destroy(); overlay = undefined;
    document.body.classList.remove('tutorial-on');
  }

  function closeTutorialCourse(): void {
    const oc = tut; if (!oc) return;
    const i = store.courses.indexOf(oc);
    if (i >= 0) store.close(i);
    void deleteProject(oc.id).catch(() => undefined);
    if (!store.courses.length) store.newCourse();
    tut = undefined;
  }

  function askExit(finished: boolean): void {
    if (!alive()) { engine?.exit(); return; }
    const text = finished
      ? 'You built your first hole. Keep the Tutorial course open to carry on with it, or close it.'
      : 'Leave the tutorial? You can keep the Tutorial course open and carry on with it, or close it.';
    const buttons: [string, () => boolean | void, string?][] = [];
    if (!finished) buttons.push(['Continue the tutorial', () => { overlay?.focus(); }]);
    buttons.push(['Close the Tutorial course', () => { if (!finished) engine?.exit(); closeTutorialCourse(); }, 'danger']);
    buttons.push(['Keep it open', () => { if (!finished) engine?.exit(); }, 'primary']);
    const d = api.dialog(finished ? 'Tutorial complete' : 'Exit the tutorial', [h('p', {}, text)], buttons);
    d.classList.add('tut-exit');
  }

  function start(): void {
    if (engine?.running) { overlay?.focus(); return; }
    setOfferState('done');
    banner?.remove(); banner = null;
    if (api.isPlaytesting()) api.setPlaytest(false);
    // reuse an open Tutorial course tab only if it is still untouched
    if (!alive() || tut!.undo.length) { tut = store.open(tutorialCourse(store)); tut.unsynced = false; }
    ensure();
    views = 0; played = false; version++;
    engine = new TutorialEngine(tutorialSteps(), ctx, {
      change: () => overlay?.update(),
      announce: m => overlay?.announce(m),
      end: how => { teardown(); if (how === 'finished') askExit(true); },
    });
    overlay = mountTutorialOverlay(engine, {
      onExitRequest: () => askExit(false),
      notice: () => onTut() ? undefined : { text: 'The tutorial works on the Tutorial course tab.', action: { label: 'Go back to it', run: () => { ensure(); } } },
    });
    document.body.classList.add('tutorial-on');
    unsub = store.subscribe(e => {
      if (e.kind === 'terrain' || e.kind === 'hole' || e.kind === 'all' || e.kind === 'history' || e.kind === 'tabs') version++;
      if (e.kind === 'tabs' && !alive()) { engine?.exit(); return; }
      engine?.notify();
    });
    engine.start();
  }

  function offerBanner(): HTMLElement | null {
    if (offerState()) return null;
    const hide = () => { banner?.remove(); banner = null; };
    banner = h('div', { class: 'tut-offer', role: 'region', 'aria-label': 'Tutorial' },
      h('span', { class: 'tut-offer-text' }, 'New here? A short tutorial walks you through building your first hole.'),
      h('button', { type: 'button', class: 'small primary', onclick: () => start() }, 'Start tutorial'),
      h('button', { type: 'button', class: 'small', onclick: hide }, 'Not now'),
      h('button', { type: 'button', class: 'small link', onclick: () => { setOfferState('never'); hide(); } }, 'Don\'t show again'));
    return banner;
  }

  return {
    start,
    running: () => !!engine?.running,
    viewChanged: () => { if (engine?.running && onTut()) { views++; engine.notify(); } },
    playtestChanged: on => { if (engine?.running && on && onTut()) played = true; if (engine?.running) { version++; engine.notify(); } },
    offerBanner,
    engine: () => engine,
  };
}
