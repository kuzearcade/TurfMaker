import { TutorialEngine, type TutorialStep } from '../src/ui/tutorial';
import { tutorialSteps, repairHole, placedObjects, LAYOUT, type TutorialCtx } from '../src/ui/tutorial-steps';
import { tutorialCourse, TUTORIAL_COURSE_NAME } from '../src/ui/tutorial-host';
import { Store } from '../src/ui/store';
import { HolePatch, ReplaceHole, TerrainBatch } from '../src/ui/commands';
import { validateCourse } from '../src/ui/validate';
import type { Hole } from '../src/core/model/course';

/** manual timers so auto-advance is deterministic */
function timers() {
  const q: { fn: () => void; at: number; id: number }[] = []; let now = 0; let id = 0;
  return {
    set: (fn: () => void, ms: number) => { q.push({ fn, at: now + ms, id: ++id }); return id; },
    clear: (t: unknown) => { const i = q.findIndex(x => x.id === t); if (i >= 0) q.splice(i, 1); },
    run: (ms: number) => { now += ms; for (const x of q.filter(x => x.at <= now)) { q.splice(q.indexOf(x), 1); x.fn(); } },
    pending: () => q.length,
  };
}

interface Toy { a: number; b: number; did: string[] }
function toySteps(): TutorialStep<Toy>[] {
  return [
    { id: 'intro', title: 'Intro', body: ['hello'] },
    { id: 'a', title: 'Set a', body: ['a to 1'], tasks: [{ label: 'a is 1', done: c => c.a === 1 }], doIt: c => { c.a = 1; c.did.push('a'); } },
    { id: 'b', title: 'Set b', body: c => ['b is ' + c.b], tasks: [{ label: 'b is 2', done: c => c.b === 2 }], autoAdvance: false, doIt: c => { c.b = 2; } },
    { id: 'end', title: 'End', body: ['bye'] },
  ];
}
function toy(opts: { delay?: number } = {}) {
  const t = timers(); const ctx: Toy = { a: 0, b: 0, did: [] };
  const log: string[] = []; let changes = 0;
  const e = new TutorialEngine(toySteps(), ctx, { change: () => { changes++; }, announce: m => log.push(m), end: how => log.push('end:' + how) },
    { advanceDelay: opts.delay ?? 500, setTimer: t.set, clearTimer: t.clear });
  return { e, ctx, t, log, changes: () => changes };
}

describe('TutorialEngine', () => {
  it('starts at the first step and announces it', () => {
    const { e, log } = toy();
    expect(e.status).toBe('idle');
    e.start();
    expect(e.running).toBe(true);
    expect(e.index).toBe(0);
    expect(log[0]).toBe('Step 1 of 4: Intro');
    expect(e.canNext()).toBe(true); // no tasks
  });

  it('blocks Next until the tasks are done; Skip always moves on', () => {
    const { e } = toy();
    e.start(); e.next();
    expect(e.step.id).toBe('a');
    expect(e.canNext()).toBe(false);
    e.skip();
    expect(e.step.id).toBe('b');
    expect(e.skipped.has('a')).toBe(true);
    e.back(); e.back();
    expect(e.index).toBe(0);
    e.back();
    expect(e.index).toBe(0);
  });

  it('advances on its own after the user finishes a task', () => {
    const { e, ctx, t, log } = toy();
    e.start(1);
    e.notify();
    expect(t.pending()).toBe(0);
    ctx.a = 1; e.notify();
    expect(e.advancing).toBe(true);
    expect(e.completed.has('a')).toBe(true);
    expect(log.some(m => m.startsWith('Well done'))).toBe(true);
    e.notify(); // no second timer
    expect(t.pending()).toBe(1);
    t.run(499); expect(e.step.id).toBe('a');
    t.run(1); expect(e.step.id).toBe('b');
  });

  it('does not auto-advance a step whose tasks were already done when shown', () => {
    const { e, ctx, t } = toy();
    ctx.a = 1;
    e.start(1); e.notify();
    expect(t.pending()).toBe(0);
    expect(e.canNext()).toBe(true);
    // undone then redone by the user: advances
    ctx.a = 0; e.notify(); ctx.a = 1; e.notify();
    expect(t.pending()).toBe(1);
  });

  it('autoAdvance false only enables Next', () => {
    const { e, ctx, t, log } = toy();
    e.start(2);
    ctx.b = 2; e.notify();
    expect(t.pending()).toBe(0);
    expect(e.canNext()).toBe(true);
    expect(log.at(-1)).toMatch(/Press Next/);
  });

  it('"Do it for me" runs the action and advances', async () => {
    const { e, ctx, t } = toy();
    e.start(1);
    await e.doIt();
    expect(ctx.did).toEqual(['a']);
    expect(e.advancing).toBe(true);
    t.run(500);
    expect(e.step.id).toBe('b');
  });

  it('leaving a step cancels its pending advance', () => {
    const { e, ctx, t } = toy();
    e.start(1); ctx.a = 1; e.notify();
    e.back();
    expect(t.pending()).toBe(0);
    expect(e.index).toBe(0);
  });

  it('finishes after the last step and reports exit', () => {
    const a = toy();
    a.e.start(3); a.e.next();
    expect(a.e.status).toBe('finished');
    expect(a.log.at(-1)).toBe('end:finished');
    const b = toy();
    b.e.start(1); b.e.exit();
    expect(b.e.status).toBe('exited');
    expect(b.log.at(-1)).toBe('end:exited');
    b.e.next(); expect(b.e.index).toBe(1); // ignored once ended
  });

  it('evaluates function bodies and survives throwing tasks', () => {
    const t = timers();
    const steps: TutorialStep<Toy>[] = [{ id: 'x', title: 'X', body: c => ['b=' + c.b], tasks: [{ label: 'boom', done: () => { throw new Error('x'); } }] }];
    const e = new TutorialEngine(steps, { a: 0, b: 7, did: [] }, {}, { setTimer: t.set, clearTimer: t.clear });
    e.start();
    expect(e.body()).toEqual(['b=7']);
    expect(e.taskStates()).toEqual([{ label: 'boom', done: false }]);
    expect(() => new TutorialEngine([], {} as Toy)).toThrow();
  });
});

// ---------------------------------------------------------------- content, against a simulated editor
const WORD = (s: number) => 100 + s; // simulated terrain word of a surface
function simEditor() {
  const s = new Store();
  s.blankWord = WORD(5); // out of bounds
  const tut = s.open(tutorialCourse(s));
  let views = 0, played = false, saved = false;
  const hole = () => tut.course.holes[0]!;
  const write = (label: string, cells: [number, number][], surface: number) => {
    const h = hole(); const b = new TerrainBatch(0, h);
    for (const [x, y] of cells) if (x >= 0 && y >= 0 && x < h.width && y < h.height) b.set(y * h.width + x, WORD(surface));
    const cmd = b.finish(label); if (cmd) s.pushApplied(cmd, cmd.apply(s.course!));
  };
  const ctx: TutorialCtx = {
    hole,
    surfaceCount: n => { let k = 0; for (const v of hole().terrain) if (v === WORD(n)) k++; return k; },
    history: () => tut.undo.map(c => c.label),
    viewMoves: () => views,
    hasAutotile: () => false,
    canPlaytest: () => true,
    playtested: () => played,
    saved: () => saved && !tut.dirty,
    issues: () => validateCourse({ ...tut.course, holes: [hole()] }, undefined, WORD(5)).filter(i => i.hole === 1),
    hasRom: () => true,
    paintCells: (cells, n, label) => write(label, cells, n),
    paintDab: (cx, cy, r, n, label) => { const cells: [number, number][] = []; for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) cells.push([x, y]); write(label, cells, n); },
    slope: () => {},
    resize: (w, hh) => { const h = hole(); const next: Hole = structuredClone(h); next.width = w; next.height = hh; next.terrain = new Uint16Array(w * hh).fill(WORD(5));
      for (let y = 0; y < Math.min(hh, h.height); y++) for (let x = 0; x < Math.min(w, h.width); x++) next.terrain[y * w + x] = h.terrain[y * h.width + x]!;
      s.exec(new ReplaceHole('Resize hole', 0, s.course!, next)); },
    setTee: p => s.exec(new HolePatch('Place tee', 0, s.course!, { tee: p })),
    setPins: pins => s.exec(new HolePatch('Place pins', 0, s.course!, { pins })),
    addObjects: objs => s.exec(new HolePatch('Place trees', 0, s.course!, { objects: [...hole().objects, ...objs] })),
    treeObject: p => ({ asset: 'game:usa/obj/a', type: 0xa, flags: 0, x: p.x, y: p.y }),
    patchHole: (f, label) => s.exec(new HolePatch(label, 0, s.course!, f)),
    zoomDemo: () => { views++; },
    fit: () => {},
    setPlaytest: on => { if (on) played = true; },
    save: () => { saved = true; s.markSaved('tutorial.ntmcourse.xml'); },
    openExport: () => {},
    openEmulator: () => {},
  };
  return { s, tut, ctx, hole };
}

describe('tutorial content', () => {
  it('has the 15 steps in order, each action step with a "Do it for me"', () => {
    const steps = tutorialSteps();
    expect(steps.map(x => x.id)).toEqual(['welcome', 'navigate', 'size', 'background', 'fairway', 'green', 'hazards', 'tee', 'pins', 'trees', 'inspector', 'checks', 'playtest', 'save', 'next']);
    for (const st of steps) if (st.tasks?.length) expect(st.doIt, st.id).toBeTypeOf('function');
    expect(new Set(steps.map(x => x.id)).size).toBe(15);
  });

  it('the tutorial course starts with a blank hole 1', () => {
    const { tut, hole, ctx } = simEditor();
    expect(tut.course.meta.name).toBe(TUTORIAL_COURSE_NAME);
    expect(hole().pins).toEqual([]);
    expect(hole().tee).toEqual({ x: 0, y: 0 });
    expect(ctx.issues().map(i => i.message)).toEqual(expect.arrayContaining(['Place the tee.', 'Add at least one pin position.']));
  });

  it('"Do it for me" on every step builds a hole the Checks panel accepts, all undoable', async () => {
    const { s, ctx, hole, tut } = simEditor();
    const t = timers();
    const e = new TutorialEngine(tutorialSteps(), ctx, {}, { advanceDelay: 10, setTimer: t.set, clearTimer: t.clear });
    s.subscribe(() => e.notify());
    e.start();
    while (e.running) {
      const before = e.index;
      if (e.step.doIt && !e.stepDone()) { await e.doIt(); t.run(10); }
      if (e.running && e.index === before) e.next();
    }
    expect(e.status).toBe('finished');
    expect(e.skipped.size).toBe(0);
    const h = hole();
    expect(h.height).toBe(LAYOUT.height);
    expect(h.pins.length).toBeGreaterThanOrEqual(1);
    expect(placedObjects(h).length).toBeGreaterThanOrEqual(3);
    expect(h.name).toBe('My first hole');
    expect(ctx.issues()).toEqual([]);
    // everything went through the undo history
    while (s.canUndo()) s.undo();
    expect(tut.course.holes[0]!.height).toBe(LAYOUT.startHeight);
    expect(tut.course.holes[0]!.pins).toEqual([]);
  });

  it('auto-advances when the user does the step', () => {
    const { s, ctx } = simEditor();
    const t = timers();
    const e = new TutorialEngine(tutorialSteps(), ctx, {}, { advanceDelay: 10, setTimer: t.set, clearTimer: t.clear });
    s.subscribe(() => e.notify());
    e.start(e.steps.findIndex(x => x.id === 'tee'));
    s.exec(new HolePatch('Place tee', 0, s.course!, { tee: { x: 256, y: 1600 } }));
    t.run(10);
    expect(e.step.id).toBe('pins');
  });

  it('repairHole fixes missing tee and pins on unpainted ground', () => {
    const { ctx, hole } = simEditor();
    ctx.setPins([{ x: 168, y: 168 }]); // cell (10, 10): unpainted out-of-bounds ground
    expect(ctx.issues().some(i => /unpainted/.test(i.message))).toBe(true);
    repairHole(ctx);
    expect(hole().tee).not.toEqual({ x: 0, y: 0 });
    expect(ctx.issues()).toEqual([]);
  });
});
