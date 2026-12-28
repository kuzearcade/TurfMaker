/** "Randomize hole": builds the generator's inputs from the user's ROM and shows the dialog. */
import { h, replace, announce } from './dom';
import type { Store } from './store';
import type { Ports } from './ports';
import { ReplaceHole } from './commands';
import { validateCourse, type ObjectCounter } from './validate';
import { estimateYardage } from './units';
import { emptyCourse, type Hole } from '../core/model/course';
import type { P1Image } from '../core/rom/p1';
import { shownAt } from '../core/course/height';
import type { SurfacePainter } from '../core/autotile';
import { ShotTables, PUTTER_SLOT } from '../core/physics';
import { romSurfaceFn } from '../core/scene3d';
import { courseTreeType, objectTypeInfo } from '../core/catalogue';
import { COURSE_KEYS } from '../core/bridge/hole-bridge';
import { themeCourse } from '../core/pipeline';
import { generateHole, seedText, DIFFICULTIES, ARCHETYPES, type Difficulty, type RandomHole, type RandomizerEnv, type RandomizerOptions } from '../core/randomizer';

const PREVIEW_W = 300, PREVIEW_H = 460;

/** The errors the Checks panel would show for this hole. */
export function holeErrors(hole: Hole, ports: Pick<Ports, 'validator' | 'catalogue'>, objectCount?: ObjectCounter): string[] {
  const c = emptyCourse(); c.holes[0] = hole;
  return validateCourse(c, ports.validator, ports.catalogue.eraseWord, objectCount ? { objectCount } : {})
    .filter(i => i.hole === 1 && i.severity === 'error').map(i => i.message);
}

/** Club distances, surfaces and trees come from the loaded ROM; nothing is stored in the editor. */
export function randomizerEnv(p1: P1Image, painter: Pick<SurfacePainter, 'layout'>, ports: Pick<Ports, 'validator' | 'catalogue'>, objectCount?: ObjectCounter): RandomizerEnv {
  const shots = new ShotTables(p1);
  return {
    clubs: [0, 1, 2, 3, 4, 5].map(g => shots.bag(g).filter(b => b.slot < PUTTER_SLOT).map(b => b.yards)),
    outWord: ports.catalogue.eraseWord,
    surface: romSurfaceFn(p1),
    painter,
    tree: c => { const type = courseTreeType(p1, c); return { asset: 'game:' + COURSE_KEYS[c]! + '/obj/' + type.toString(16), type, flags: objectTypeInfo(type).defaultFlags }; },
    check: hole => holeErrors(hole, ports, objectCount),
  };
}

export interface RandomizerDialogDeps {
  store: Store;
  ports: Ports;
  p1: P1Image;
  objectCount?: ObjectCounter;
  dialog: (title: string, body: HTMLElement[], buttons: [string, () => boolean | void, string?][]) => HTMLDialogElement;
  field: (label: string, input: HTMLElement, hint?: HTMLElement | string) => HTMLElement;
  /** called after the hole was replaced */
  done: () => void;
}

const newSeed = (): string => seedText(Math.floor(Math.random() * 0x100000000));

export function openRandomizer(d: RandomizerDialogDeps): void {
  const { store, ports } = d;
  const course = store.course, hi = store.holeIndex, painter = ports.surfacePainter?.get();
  if (!course || !painter) return;
  const old = course.holes[hi]!;
  const env = randomizerEnv(d.p1, painter, ports, d.objectCount);
  let result: RandomHole | undefined;
  let timer = 0;

  const option = (value: string, label: string, selected = false) => h('option', { value, selected }, label);
  const par = h('select', { onchange: () => make() }, option('', 'Any', true), option('3', '3'), option('4', '4'), option('5', '5')) as HTMLSelectElement;
  const difficulty = h('select', { onchange: () => make() }, DIFFICULTIES.map(x => option(x, x[0]!.toUpperCase() + x.slice(1), x === 'medium'))) as HTMLSelectElement;
  const scenery = h('select', { onchange: () => make() }, option('keep', "Keep this hole's theme", true), option('0', 'USA'), option('1', 'Germany'), option('2', 'Japan'), option('3', 'Australia'), option('any', 'Surprise me')) as HTMLSelectElement;
  const seed = h('input', { type: 'text', value: newSeed(), maxlength: '24', spellcheck: 'false', autocomplete: 'off', oninput: () => { result = undefined; use.disabled = true; clearTimeout(timer); timer = window.setTimeout(make, 400); } }) as HTMLInputElement;
  const reroll = h('button', { type: 'button', class: 'small', 'data-testid': 'reroll', onclick: () => { seed.value = newSeed(); make(); } }, '🎲 Reroll');
  const canvas = h('canvas', { width: String(PREVIEW_W), height: String(PREVIEW_H), class: 'rnd-map', role: 'img', 'aria-label': 'Preview of the new hole' }) as HTMLCanvasElement;
  const info = h('div', { class: 'rnd-info', role: 'status', 'data-testid': 'rnd-info' });

  const dlg = d.dialog('Randomize hole ' + (hi + 1), [
    h('p', { class: 'rnd-warn' }, '⚠ This replaces everything on hole ' + (hi + 1) + ': terrain, objects, tee, pins, par, name, notes and map size. One Undo (Ctrl+Z) brings the old hole back.'),
    h('div', { class: 'rnd-body' },
      h('div', {}, d.field('Par', par), d.field('Difficulty', difficulty), d.field('Scenery', scenery), d.field('Seed', seed, 'The same seed and settings always make the same hole.'), reroll, info),
      canvas),
  ], [['Cancel', () => {}], ['Replace hole ' + (hi + 1), () => {
    if (!result) return false;
    const { hole } = result;
    store.exec(new ReplaceHole('Randomize hole', hi, course, { ...hole, wind: { ...old.wind }, ...(old.music !== undefined ? { music: old.music } : {}), ...(old.song ? { song: old.song } : {}) }));
    d.done();
    announce('Hole ' + (hi + 1) + ' is now "' + hole.name + '", par ' + hole.par + '. Undo brings the old hole back.');
    return;
  }, 'primary']]);
  dlg.classList.add('rnd');
  const use = dlg.querySelector<HTMLButtonElement>('.dlg-buttons .primary')!;

  function options(): RandomizerOptions {
    const s = scenery.value;
    return {
      seed: seed.value.trim() || '0', number: hi + 1, difficulty: difficulty.value as Difficulty,
      ...(par.value ? { par: Number(par.value) as 3 | 4 | 5 } : {}),
      ...(s === 'keep' ? { course: (themeCourse(old.theme) ?? 0) as 0 | 1 | 2 | 3, theme: old.theme } : s === 'any' ? {} : { course: Number(s) as 0 | 1 | 2 | 3 }),
    };
  }
  function make(): void {
    clearTimeout(timer);
    result = undefined; use.disabled = true;
    replace(info, h('p', { class: 'muted small' }, 'Making a hole…'));
    timer = window.setTimeout(() => { // let the message paint first
      if (!dlg.isConnected) return;
      try {
        result = generateHole(env, options());
        const { hole } = result;
        use.disabled = false;
        replace(info, h('p', {}, h('strong', {}, hole.name), ' · par ' + hole.par + ' · ' + Math.round(estimateYardage(hole)) + ' y · ' + ARCHETYPES[result.archetype].name),
          h('p', { class: 'small' }, result.strategy),
          h('p', { class: 'muted small' }, 'White line: the safe route. Red line: the bold route.'));
        draw(result);
      } catch (e) {
        result = undefined; use.disabled = true;
        canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
        replace(info, h('p', { class: 'small' }, (e as Error).message));
      }
    }, 30);
  }
  function draw(r: RandomHole): void {
    const { hole } = r, cell = ports.terrain.cellSize;
    const full = h('canvas', { width: String(hole.width * cell), height: String(hole.height * cell) }) as HTMLCanvasElement;
    const fg = full.getContext('2d'), g = canvas.getContext('2d');
    if (!fg || !g) return;
    ports.terrain.drawCells(fg, hole, 0, 0, hole.width, hole.height, 0, 0);
    const u = cell / 16;
    for (const o of hole.objects) if (o.type !== 0 && o.type !== 3 && o.type !== 7) { const s = shownAt(hole.mounds, o); ports.objects.draw(fg, o, s.x * u, s.y * u, u, false); }
    const s = Math.min(canvas.width / full.width, canvas.height / full.height), ox = (canvas.width - full.width * s) / 2, oy = (canvas.height - full.height * s) / 2;
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(full, ox, oy, full.width * s, full.height * s);
    const at = (p: { x: number; y: number }): [number, number] => [ox + p.x * u * s, oy + p.y * u * s];
    for (const [route, colour] of [[r.safe, '#ffffff'], [r.risky, '#ff5040']] as const) {
      g.strokeStyle = g.fillStyle = colour; g.lineWidth = 1.5; g.setLineDash([2, 4]);
      g.beginPath(); route.forEach((p, i) => { const [x, y] = at(p); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke();
      g.setLineDash([]);
      for (const p of route.slice(1)) { const [x, y] = at(p); g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill(); }
    }
  }
  make();
}
