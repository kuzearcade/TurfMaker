/**
 * Hole randomizer: seed and options in, a complete playable hole out (docs/format/randomizer.md).
 * No DOM and no game values: club distances, terrain words and the auto-tiler come in through
 * RandomizerEnv and are read from the user's ROM at runtime.
 */
import { emptyHole, type Hole, type HoleObject } from '../model/course';
import type { SurfacePainter } from '../autotile';
import type { SurfaceFn } from '../scene3d/grid';
import { LIMITS, checkDensity } from '../course/limits';
import { shownAt, standsAt } from '../course/height';
import { modelHoleToCore, COURSE_KEYS } from '../bridge/hole-bridge';
import { Rng } from './rng';
import { dist, type Pt } from './geometry';
import { ARCHETYPES, archetypesFor, makeLayout, mirror, DIFFICULTIES, type ArchetypeId, type Difficulty, type Layout, type Reach } from './layout';
import { rasterise, checkPlan, LayoutError, FAIRWAY, ROUGH, HEAVY, GREEN, OUT, type Plan } from './raster';

export interface RandomizerEnv {
  /** yards of every club except the putter, one list per golfer */
  clubs: readonly (readonly number[])[];
  /** terrain word used under the auto-tiler's output (plain out of bounds) */
  outWord: number;
  /** surface code of a terrain word at a pixel of its cell */
  surface: SurfaceFn;
  painter: Pick<SurfacePainter, 'layout'>;
  /** the tree of a course (0 USA, 1 Germany, 2 Japan, 3 Australia) */
  tree: (course: number) => { asset: string; type: number; flags: number };
  /** the editor's own checks: messages of the errors found in a finished hole */
  check?: (hole: Hole) => string[];
}

export interface RandomizerOptions {
  seed: string;
  par?: 3 | 4 | 5;
  difficulty?: Difficulty;
  /** scenery (edge style and trees) by course number; left out = chosen from the seed */
  course?: 0 | 1 | 2 | 3;
  /** theme reference to put on the hole; left out = the scenery course's own theme */
  theme?: string;
  number?: number;
  /** force one archetype (tests) */
  archetype?: ArchetypeId;
  maxAttempts?: number;
}

export interface RandomHole {
  hole: Hole;
  archetype: ArchetypeId;
  strategy: string;
  /** shot targets from the tee to the green, map units */
  safe: Pt[];
  risky: Pt[];
  attempts: number;
  /** why earlier attempts were thrown away */
  rejected: string[];
}

export class RandomizerError extends Error {}

const YARDS_PER_CELL = LIMITS.unitsPerCell / LIMITS.unitsPerYard;
/** cart path: match the drawn line first, looks second (the default weights drop some diagonal pieces) */
const PATH_WEIGHTS = { prior: 1, colourSeam: 3, adjacency: 2 };
const TREE_MARGIN = 19;    // trees in view; the game stops above 20
const RECORD_MARGIN = 3;   // stamps the export may split differently from the plan

export function reachFrom(clubs: readonly (readonly number[])[]): Reach {
  const bags = clubs.map(b => b.filter(y => y > 0).slice().sort((x, y) => y - x)).filter(b => b.length > 1);
  if (!bags.length) throw new RandomizerError('no club distances');
  const c = (f: (v: number[]) => number, i: number) => f(bags.map(b => b[i]!)) / YARDS_PER_CELL;
  // everybody can play the safe route; the bold one is for the longer-hitting half
  const min = (v: number[]) => Math.min(...v), long = (v: number[]) => v.slice().sort((x, y) => y - x)[Math.floor((v.length - 1) / 2)]!;
  return { first: c(min, 0), next: c(min, 1), firstMax: c(long, 0), nextMax: c(long, 1) };
}

/** Are both routes possible with the clubs, within par, and is the risky one worth it? */
export function checkRoutes(l: Pick<Layout, 'safe' | 'risky'>, k: Reach, par: number): string[] {
  const out: string[] = [];
  const legs = (q: Pt[]) => q.slice(1).map((p, i) => dist(q[i]!, p));
  const s = legs(l.safe), r = legs(l.risky);
  s.forEach((d, i) => { if (d > (i ? k.next : k.first) + 0.01) out.push('safe shot ' + (i + 1) + ' is too long'); });
  r.forEach((d, i) => { if (d > (i ? k.nextMax : k.firstMax) + 0.01) out.push('risky shot ' + (i + 1) + ' is too long'); });
  if (s.length > par - 1) out.push('the safe route needs more than par');
  if (r.length > Math.max(1, par - 2)) out.push('the risky route is too slow');
  if (r.length >= s.length && r[r.length - 1]! > s[s.length - 1]! - 3) out.push('the risky route gains nothing');
  return out;
}

const NAMES: Record<ArchetypeId, string[]> = {
  'carry-3': ['The Carry', 'Leap of Faith', 'Shoreline'], 'island-3': ['Castaway', 'The Island', 'Lonely Green'], 'bunkers-3': ['Sand Castle', 'The Keyhole', 'Ring of Sand'], 'ravine-3': ['The Chute', 'Over the Brook', 'Narrow Gate'],
  'gauntlet-4': ['The Gauntlet', 'Middle Ground', 'Minefield'], 'dogleg-4': ['The Elbow', 'Round the Woods', 'Crooked Mile'], 'cape-4': ['The Cape', 'Bite the Lake', 'Long Shore'], 'burn-4': ['Last Creek', 'Wet Feet', 'The Moat'],
  'split-4': ['Two Minds', 'The Fork', 'Parting Ways'], 'drivable-4': ['Temptation', 'Go For It', 'Short and Sweet'], 'zigzag-5': ['The Snake', 'Switchback', 'Side to Side'], 'horseshoe-5': ['The Horseshoe', 'Around the Bay', 'Eagle Bay'],
  'creeks-5': ['Stepping Stones', 'Double Crossing', 'High Water'], 'split-5': ['High Road, Low Road', 'The Divide', 'Crossroads'],
};

export function generateHole(env: RandomizerEnv, o: RandomizerOptions): RandomHole {
  const reach = reachFrom(env.clubs), d = DIFFICULTIES.indexOf(o.difficulty ?? 'medium') as 0 | 1 | 2;
  const course = o.course ?? new Rng('scenery|' + o.seed.trim().toUpperCase()).pick([0, 1, 2, 3] as const);
  if (d < 0) throw new RandomizerError('unknown difficulty');
  // the par is decided once, so retries do not favour the pars that are easy to build
  const base = [o.seed.trim().toUpperCase(), o.par ?? 'any', d, course].join('|');
  const first = new Rng(base);
  const par = o.archetype ? ARCHETYPES[o.archetype].par : o.par ?? first.pick([3, 3, 4, 4, 4, 4, 4, 5, 5] as const);
  const kind = o.archetype ?? first.pick(archetypesFor(par));
  const rejected: string[] = [];
  const max = o.maxAttempts ?? 60;
  for (let n = 0; n < max; n++) {
    const r = new Rng(base + '|' + n);
    // stay with the chosen idea for a while, then let another one have a go
    const id = o.archetype ?? (n < 20 ? kind : r.pick(archetypesFor(par)));
    try {
      let l = makeLayout(id, { r, k: reach, d });
      if (r.chance(0.5)) l = mirror(l);
      const bad = checkRoutes(l, reach, par);
      if (bad.length) throw new LayoutError(bad.join(', '));
      const plan = rasterise(l, r, { difficulty: d, course, maxCells: LIMITS.maxCellsProven, maxWidth: LIMITS.observedWidth[1], records: LIMITS.maxObjects - 4 - 2 - RECORD_MARGIN });
      const ground = checkPlan(plan, d);
      if (ground.length) throw new LayoutError(ground.join(', '));
      const hole = build(env, plan, r, { ...o, course }, par, id);
      const errors = [...checkFinished(env, hole, plan), ...(env.check?.(hole) ?? [])];
      if (errors.length) throw new LayoutError(errors.join(', '));
      const u = (q: Pt[]) => q.map(units);
      return { hole, archetype: id, strategy: l.strategy, safe: u(plan.layout.safe), risky: u(plan.layout.risky), attempts: n + 1, rejected };
    } catch (e) {
      if (!(e instanceof LayoutError)) throw e;
      rejected.push(id + ': ' + e.message);
    }
  }
  throw new RandomizerError('No playable hole found for this seed; try another one.');
}

const units = (p: Pt): Pt => ({ x: Math.round(p.x * LIMITS.unitsPerCell), y: Math.round(p.y * LIMITS.unitsPerCell) });

function build(env: RandomizerEnv, p: Plan, r: Rng, o: RandomizerOptions & { course: number }, par: number, id: ArchetypeId): Hole {
  const hole = emptyHole(o.number ?? 1, p.width, p.height);
  hole.par = par;
  hole.name = r.pick(NAMES[id]);
  hole.notes = p.layout.strategy + ' (Randomizer: seed ' + o.seed.trim().toUpperCase() + ', ' + ARCHETYPES[id].name.toLowerCase() + ', ' + (o.difficulty ?? 'medium') + ')';
  hole.theme = o.theme ?? 'game:theme/' + COURSE_KEYS[o.course]!;
  for (let y = 2; y < p.height - 2; y++) for (let x = 2; x < p.width - 2; x++) hole.terrain[y * p.width + x] = env.outWord;
  env.painter.layout(hole, p.surface, p.slope, (k, w) => { hole.terrain[k] = w; }, { style: o.course, redo: { cells: p.path, opts: { style: 0, weights: PATH_WEIGHTS } } });
  const green = units(p.layout.green);
  // a raised green or a raised landing area now and then (dry holes only: water must stay level)
  const wet = p.layout.water.length > 0;
  if (!wet && r.chance(0.35)) hole.mounds.push(r.chance(0.6) ? green : units(p.layout.safe[1]!));
  // stored so that the game shows them where the plan has them, also on raised ground
  const stand = (q: Pt): Pt => standsAt(hole.mounds, units(q));
  hole.tee = stand(p.tee);
  hole.pins = p.pins.map(stand);
  const tree = env.tree(o.course);
  let trees = p.trees.map(stand);
  const objects = (): HoleObject[] => [
    { asset: 'game:usa/obj/3', type: 3, flags: 0, x: green.x, y: green.y },
    { asset: 'game:usa/obj/7', type: 7, flags: 1, x: hole.tee.x, y: hole.tee.y },
    { asset: 'game:usa/obj/0', type: 0, flags: 4, x: green.x, y: green.y },
    ...trees.slice().sort((a, b) => a.y - b.y || a.x - b.x).map(t => ({ asset: tree.asset, type: tree.type, flags: tree.flags, x: t.x, y: t.y })),
  ];
  // thin out crowded views (the strategic trees come first in the list, so the fillers go first)
  for (;;) {
    hole.objects = objects();
    const core = modelHoleToCore(hole), rep = checkDensity(core);
    const crowd = rep.overlay.count > TREE_MARGIN ? rep.overlay.records : rep.teeView.count > 13 ? rep.teeView.records : undefined;
    if (!crowd) break;
    const keys = new Set(crowd.map(i => core.objects[i]!.x + ',' + core.objects[i]!.y));
    let drop = -1;
    trees.forEach((t, i) => { if (keys.has(t.x + ',' + t.y)) drop = i; });
    if (drop < 0) break;
    trees = trees.filter((_, i) => i !== drop);
  }
  return hole;
}

/** Re-check the ground as the game will read it, after the auto-tiler has picked its pieces. */
function checkFinished(env: RandomizerEnv, hole: Hole, p: Plan): string[] {
  const out: string[] = [];
  const at = (stands: Pt): number => {
    const q = shownAt(hole.mounds, stands);
    const x = Math.floor(q.x / 16), y = Math.floor(q.y / 16);
    return x < 0 || y < 0 || x >= hole.width || y >= hole.height ? OUT : env.surface(hole.terrain[y * hole.width + x]!, Math.floor(q.x) & 15, Math.floor(q.y) & 15);
  };
  const around = (q: Pt, r: number, ok: (c: number) => boolean): boolean => ok(at(q)) && [0, 1, 2, 3].every(i => ok(at({ x: q.x + [r, -r, 0, 0][i]!, y: q.y + [0, 0, r, -r][i]! })));
  const dry = (c: number) => c === FAIRWAY || c === ROUGH || c === HEAVY || c === GREEN;
  if (!around(hole.tee, 16, dry)) out.push('the tee is on bad ground');
  if (!hole.pins.every(q => around(q, 8, c => c === GREEN))) out.push('a pin is off the green');
  for (const q of [...p.layout.safe, ...p.layout.risky]) if (!around(units(q), 16, dry)) { out.push('a landing area is on bad ground'); break; }
  return out;
}
