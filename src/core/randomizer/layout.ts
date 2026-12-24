/**
 * Hole archetypes. Each one is a strategic idea (cape, split fairway, island green, ...) turned into
 * a routing, hazards placed against the shot distances, and two ways to play it: a safe route and a
 * risky one that gains distance or a shot. Everything is written for a hole bending to the right in a
 * frame with the tee at (0, 0) and +y towards the green; the generator mirrors half of them.
 * Distances scale with the clubs, which are read from the user's ROM.
 */
import type { Rng } from './rng';
import { type Pt, type Disc, dist, lerp, ahead, curve, offset, nearest } from './geometry';

export type Difficulty = 'easy' | 'medium' | 'hard';
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard'];

/** Shot reach in cells: every golfer can make `first`/`next`, only the longest hitter `firstMax`/`nextMax`. */
export interface Reach { first: number; next: number; firstMax: number; nextMax: number }

export interface Lane { pts: Pt[]; half: number; /** fairway starts this far along the lane (rough before it) */ from?: number }
export interface Water {
  /** lake: laid first, fairways and rough are kept dry; cross: cuts through everything; pond: small, ringed by rough */
  kind: 'lake' | 'cross' | 'pond';
  discs: Disc[];
}
export interface Layout {
  id: ArchetypeId;
  lanes: Lane[];
  green: Pt;
  water: Water[];
  bunkers: Pt[];
  /** strategic tree clumps: they get heavy rough under them */
  woods: Disc[];
  /** trees that must stand exactly here (if the ground allows) */
  trees: Pt[];
  safe: Pt[];
  risky: Pt[];
  /** bunker directions around the green in degrees from the approach line (0 = short, 180 = long) */
  guards: number[];
  /** lateral water may be added on this side (1 = right) */
  freeSide?: 1 | -1;
  strategy: string;
}

export interface Ctx { r: Rng; k: Reach; d: 0 | 1 | 2 }

export const ARCHETYPES = {
  'carry-3': { par: 3, name: 'Water carry' },
  'island-3': { par: 3, name: 'Island green' },
  'bunkers-3': { par: 3, name: 'Bunker ring' },
  'ravine-3': { par: 3, name: 'Creek and chute' },
  'gauntlet-4': { par: 4, name: 'Centre bunkers' },
  'dogleg-4': { par: 4, name: 'Wooded dogleg' },
  'cape-4': { par: 4, name: 'Cape' },
  'burn-4': { par: 4, name: 'Creek before the green' },
  'split-4': { par: 4, name: 'Split fairway' },
  'drivable-4': { par: 4, name: 'Short par 4' },
  'zigzag-5': { par: 5, name: 'Double dogleg' },
  'horseshoe-5': { par: 5, name: 'Round the lake' },
  'creeks-5': { par: 5, name: 'Two creeks' },
  'split-5': { par: 5, name: 'Two roads' },
} as const;
export type ArchetypeId = keyof typeof ARCHETYPES;

const chain = (c: readonly Pt[], r: (i: number) => number, every = 3): Disc[] => c.filter((_, i) => i % every === 0).map((p, i) => ({ ...p, r: r(i) }));

/** A creek across the whole hole at distance y, sloping and meandering. */
function creek(x: Ctx, at: Pt, half: number, tilt = x.r.range(-0.18, 0.18)): Water {
  const w = x.r.range(1, 2.5), ph = x.r.range(0, 60);
  const pts: Pt[] = [];
  for (let u = -60; u <= 60; u += 12) pts.push({ x: at.x + u, y: at.y + u * tilt + (Math.abs(u) < 10 ? 0 : (((u + ph) / 12) & 1 ? w : -w)) });
  return { kind: 'cross', discs: chain(curve(pts), () => half, 1) };
}
/** Fairway half width by difficulty. */
const wide = (x: Ctx): number => [6, 5.2, 4.5][x.d]! + x.r.range(-0.3, 0.4);
const guardSet = (x: Ctx, sets: number[][]): number[] => x.r.shuffle(x.r.pick(sets)).slice(0, [1, 2, 4][x.d]);
/** Farthest point of the curve still within reach of the tee. */
function reachOn(c: readonly Pt[], from: Pt, reach: number): Pt { let b = c[0]!; for (const p of c) if (dist(from, p) <= reach) b = p; return { ...b }; }

type Maker = (x: Ctx) => Omit<Layout, 'id'>;
const T: Pt = { x: 0, y: 0 };

const makers: Record<ArchetypeId, Maker> = {
  'carry-3': x => {
    const { r, k, d } = x, L = k.first * r.range([0.5, 0.58, 0.68][d]!, [0.62, 0.74, 0.86][d]!);
    const green = { x: r.range(2, 7), y: L }, bail = { x: green.x - r.range(12, 14), y: L - r.range(5, 9) };
    const lake: Disc[] = []; for (let y = 9; y < L + 4; y += 3) lake.push({ x: green.x * (y / L) + r.range(5, 7) + (y > L - 9 ? 9 : 0), y, r: r.range(7, 9) });
    return { lanes: [{ pts: [bail, lerp(bail, green, 0.55), green], half: 4 }], green, water: [{ kind: 'lake', discs: lake }], bunkers: [], woods: [{ x: bail.x - 8, y: bail.y + 4, r: 4 }], trees: [],
      safe: [T, bail, green], risky: [T, green], guards: guardSet(x, [[-150, 140, 180], [-120, 175, 130]]),
      strategy: 'The direct line carries the water all the way; the fairway short and wide of the green is the bail-out.' };
  },
  'island-3': x => {
    const { r, k, d } = x, L = k.first * r.range([0.45, 0.5, 0.56][d]!, [0.54, 0.62, 0.72][d]!);
    const green = { x: r.range(-3, 3), y: L }, layup = { x: green.x - r.range(14, 16), y: L - r.range(10, 14) };
    const lake: Disc[] = [{ ...green, r: 17 }, { x: green.x + 6, y: L - 14, r: 11 }, { x: green.x - 5, y: L - 16, r: 10 }, { x: layup.x + 5, y: layup.y - 2, r: 9 }];
    return { lanes: [{ pts: [ahead(layup, 180, 4), layup, ahead(layup, 20, 3)], half: 4.2 }], green, water: [{ kind: 'lake', discs: lake }], bunkers: [], woods: [], trees: [ahead(layup, -80, 8), ahead(layup, -50, 9)],
      safe: [T, layup, green], risky: [T, green], guards: d === 0 ? [] : [r.pick([180, 150, -150])],
      strategy: 'All or nothing at the island green, or play to the mainland fairway and pitch over.' };
  },
  'bunkers-3': x => {
    const { r, k, d } = x, L = k.first * r.range([0.46, 0.55, 0.66][d]!, [0.62, 0.78, 0.92][d]!);
    const green = { x: r.range(-9, 9), y: L }, open = r.range(-14, 14), apron = ahead(green, 180 + open, 12);
    return { lanes: [{ pts: [ahead(green, 180 + open, 17), apron, green], half: 4 }], green, water: [], bunkers: [], woods: [{ x: green.x + 14, y: L - 4, r: 4.5 }, { x: green.x - 14, y: L - 9, r: 4 }], trees: [],
      safe: [T, apron, green], risky: [T, green], guards: [open + 52, open - 52, 110, -115, 180].slice(0, 2 + d + (d ? 1 : 0)), freeSide: r.sign(),
      strategy: 'Sand on every side but the front: run it on through the narrow opening, or fly it at the pin.' };
  },
  'ravine-3': x => {
    const { r, k, d } = x, L = k.first * r.range([0.52, 0.6, 0.7][d]!, [0.66, 0.78, 0.9][d]!);
    const green = { x: r.range(-6, 6), y: L }, apron = ahead(green, r.pick([146, -146]), 12.5);
    return { lanes: [{ pts: [ahead(apron, 180, 1), apron, green], half: 4 }], green, water: [creek(x, { x: green.x / 2, y: L * r.range(0.4, 0.5) }, 3 + d * 0.5)], bunkers: [],
      woods: [{ x: -10, y: L * 0.2, r: 3.5 }, { x: 10, y: L * 0.22, r: 3.5 }, { x: green.x + 13, y: L + 3, r: 4 }, { x: green.x - 13, y: L + 2, r: 4 }], trees: [],
      safe: [T, apron, green], risky: [T, green], guards: guardSet(x, [[25, -120, 180, 100], [-30, 120, 170, -95]]),
      strategy: 'Out of a chute of trees and over the creek; the apron beside the green leaves a simple chip.' };
  },
  'gauntlet-4': x => {
    const { r, k, d } = x, a = r.range(-7, 7), L = k.first * r.range(1.44, 1.6), half = wide(x) + 1.6;
    const mid = ahead(T, a, k.first * 0.9), green = ahead(mid, a + r.range(-16, 16), L - k.first * 0.9);
    const side = r.sign(), n = 1 + d;
    const bunkers = [mid, ahead(mid, a + side * 118, 5.6), ahead(mid, a - side * 62, 5.6)].slice(0, n);
    const safe1 = ahead(T, a, k.first * 0.75), risky1 = ahead(T, a + side * 1.5, k.firstMax * 0.985);
    return { lanes: [{ pts: [T, safe1, mid, green], half, from: r.range(8, 20) }], green, water: [], bunkers, woods: [{ ...ahead(mid, a + 90 * side, half + 9), r: 4 }], trees: [],
      safe: [T, safe1, green], risky: [T, risky1, green], guards: guardSet(x, [[40, -45, 180, 110], [-35, 100, -170, 45]]), freeSide: side === 1 ? -1 : 1,
      strategy: 'Bunkers sit in the middle of the fairway at driving distance: lay up short of them or blast past for a wedge.' };
  },
  'dogleg-4': x => {
    const { r, k, d } = x, a = -r.range(4, 14), turn = r.range(34, 58), half = wide(x);
    const c = ahead(T, a, k.first * r.range(0.8, 0.86)), green = ahead(c, a + turn, k.first * r.range(0.62, [0.7, 0.76, 0.82][d]!));
    const lane = curve([T, lerp(T, c, 0.55), c, lerp(c, green, 0.5), green]);
    const inside = ahead(c, a + turn / 2 + 90, half + 6.5);
    const cut = reachOn(lane, T, k.firstMax * 0.985);
    return { lanes: [{ pts: [T, lerp(T, c, 0.55), c, lerp(c, green, 0.5), green], half, from: r.range(6, 18) }], green, water: [],
      bunkers: [ahead(c, a + turn / 2 - 90, half - 0.8), ...(d ? [ahead(cut, a + turn - 90, half - 0.5)] : [])],
      woods: [{ ...inside, r: 4.5 }, { ...ahead(inside, a + 180, 8), r: 3.5 }], trees: [],
      safe: [T, nearest(lane, c), green], risky: [T, cut, green], guards: guardSet(x, [[-40, 90, 175, 50], [45, -95, 180, -50]]), freeSide: -1,
      strategy: 'A long drive over the trees at the corner leaves a short iron; the wide side of the bend is safe but longer, and a bunker waits for drives that run through.' };
  },
  'cape-4': x => {
    const { r, k, d } = x, a = -r.range(8, 18), turn = r.range(38, 60), half = wide(x);
    const c = ahead(T, a, k.first * r.range(0.76, 0.82)), green = ahead(c, a + turn, k.first * r.range(0.64, 0.8));
    const pts = [T, lerp(T, c, 0.5), c, lerp(c, green, 0.5), green], lane = curve(pts);
    const lake = chain(offset(lane.slice(16), half + 8.5), () => r.range(7, 9), 5);
    const fill = ahead(lerp(T, green, 0.5), a + turn / 2 + 90, 4);
    const cut = reachOn(lane, T, k.firstMax * 0.98);
    return { lanes: [{ pts, half, from: r.range(4, 14) }], green, water: [{ kind: 'lake', discs: [...lake, { ...fill, r: 9 }, { ...ahead(fill, 90, 11), r: 14 }, { ...ahead(fill, 60, 24), r: 15 }, { ...ahead(fill, 110, 24), r: 15 }] }],
      bunkers: [ahead(c, a + turn / 2 - 90, half - 0.6), ...(d === 2 ? [ahead(lerp(c, green, 0.45), a + turn - 90, half - 0.6)] : [])], woods: [{ ...ahead(c, a + turn / 2 - 90, half + 10), r: 4 }], trees: [],
      safe: [T, nearest(lane, c), green], risky: [T, cut, green], guards: guardSet(x, [[-60, -120, 170], [-45, 180, -100]]),
      strategy: 'The fairway bends round the lake: bite off as much water as you dare from the tee.' };
  },
  'burn-4': x => {
    const { r, k, d } = x, a = r.range(-9, 9), bend = r.range(-24, 24), half = wide(x), L1 = k.first * r.range(0.8, 0.9);
    const c = ahead(T, a, L1), L2 = k.next * r.range([0.72, 0.8, 0.86][d]!, 0.95), green = ahead(c, a + bend, L2);
    const at = ahead(green, 180 + a + bend, r.range(12.5, 14)), long = ahead(c, a + bend, k.firstMax * 0.97 - L1);
    return { lanes: [{ pts: [T, lerp(T, c, 0.5), c, lerp(c, green, 0.5), green], half, from: r.range(5, 18) }], green, water: [creek(x, at, 3 + d * 0.4)],
      bunkers: [ahead(long, a + bend + 90, half - 0.4), ...(d ? [ahead(c, a - 90, half - 0.2)] : [])], woods: [{ ...ahead(c, a + bend / 2 + 90 * (bend < 0 ? -1 : 1), half + 7), r: 4 }], trees: [],
      safe: [T, nearest(curve([T, lerp(T, c, 0.5), c, lerp(c, green, 0.5), green]), ahead(T, a, L1 * 0.95)), ahead(at, 180 + a + bend, 8.5), green], risky: [T, long, green],
      guards: guardSet(x, [[180, 95, -95], [-150, 110, 175]]),
      strategy: 'A creek crosses just short of the green: carry it with the second shot, or lay up and pitch over.' };
  },
  'split-4': x => {
    const { r, k, d } = x, L = k.first * r.range(1.42, 1.56), green = { x: r.range(-9, -5), y: L }, join = k.first * 1.2;
    const wideLane = [T, { x: 5, y: k.first * 0.3 }, { x: 12.5, y: k.first * 0.62 }, { x: 11, y: k.first * 0.9 }, { x: 2, y: join }, green];
    const tight = [{ x: 0, y: k.first * 0.32 }, { x: -7.5, y: k.first * 0.62 }, { x: -9.5, y: k.first * 0.95 }, { x: -6, y: join }];
    const isle = { x: 1.6, y: k.first * 0.78 }, wet = r.chance(0.55);
    const discs = [-8, -4, 0, 4, 8].map(u => ({ x: isle.x + u * 0.05, y: isle.y + u, r: 4.6 - Math.abs(u) * 0.2 }));
    return { lanes: [{ pts: wideLane, half: 5.4 - d * 0.4, from: 8 }, { pts: tight, half: 4.1 - d * 0.3 }], green, water: wet ? [{ kind: 'pond', discs }] : [],
      bunkers: d ? [{ x: -13.5, y: k.first * 0.86 }] : [], woods: wet ? [] : discs.filter((_, i) => i % 2 === 0).map(q => ({ ...q, r: 4 })), trees: [],
      safe: [T, nearest(curve(wideLane), { x: 12, y: k.first * 0.74 }), green], risky: [T, nearest(curve(tight), { x: -9, y: k.firstMax * 0.95 }), green],
      guards: guardSet(x, [[-55, -100, 180], [-45, 175, -120]]),
      strategy: 'Two fairways: the wide one on the outside leaves a longer shot over the greenside sand, the narrow one gives the better line.' };
  },
  'drivable-4': x => {
    const { r, k, d } = x, L = k.firstMax * r.range(0.93, 0.985), green = { x: r.range(4, 8), y: L };
    const lay = { x: -9, y: k.first * r.range(0.62, 0.68) }, pts = [T, { x: -5, y: lay.y * 0.55 }, lay, { x: -5, y: lay.y + 14 }, green], wet = r.chance(0.5);
    const g = lerp(T, green, 0.74), front = ahead(green, 185, 15);
    return { lanes: [{ pts, half: wide(x), from: r.range(6, 14) }], green, water: wet ? [{ kind: 'lake', discs: [{ ...g, x: g.x + 3, r: 6 }, { x: g.x + 8, y: g.y - 6, r: 7 }, { x: g.x + 9, y: g.y + 4, r: 6 }] }] : [],
      bunkers: [...(wet ? [] : [front, { x: front.x + 6, y: front.y - 3 }, { x: front.x + 1, y: front.y - 8 }].slice(0, 1 + d)), { x: lay.x - 4.6, y: lay.y + 6 }], woods: [{ x: lay.x - 13, y: lay.y + 2, r: 4 }, { x: green.x + 13, y: L - 2, r: 3.5 }], trees: [],
      safe: [T, nearest(curve(pts), lay), green], risky: [T, green], guards: guardSet(x, [[60, 180, -130, 120], [45, 150, -170, 100]]),
      strategy: 'Short enough to drive, if you clear the ' + (wet ? 'water' : 'sand') + ' in front; a lay-up to the left leaves a wedge from a good angle.' };
  },
  'zigzag-5': x => {
    const { r, k, d } = x, a = -r.range(10, 20), half = wide(x);
    const c1 = ahead(T, a, k.first * r.range(0.82, 0.88)), a2 = r.range(18, 32), c2 = ahead(c1, a2, k.next * r.range(0.84, 0.94)), a3 = -r.range(10, 34), green = ahead(c2, a3, k.next * r.range(0.62, [0.7, 0.78, 0.85][d]!));
    const pts = [T, lerp(T, c1, 0.5), c1, lerp(c1, c2, 0.5), c2, lerp(c2, green, 0.5), green], lane = curve(pts);
    const cut = reachOn(lane, T, k.firstMax * 0.98), second = reachOn(lane, cut, k.nextMax * 0.95);
    return { lanes: [{ pts, half, from: r.range(5, 18) }], green, water: [], bunkers: [ahead(c1, -90 + (a + a2) / 2, half - 0.6), ahead(c2, 90 + (a2 + a3) / 2, half - 0.6), ...(d ? [ahead(second, a3 + 90, half)] : [])],
      woods: [{ ...ahead(c1, (a + a2) / 2 + 90, half + 6.5), r: 4.5 }, { ...ahead(c2, (a2 + a3) / 2 - 90, half + 6.5), r: 4.5 }], trees: [],
      safe: [T, nearest(lane, c1), nearest(lane, c2), green], risky: [T, cut, second, green], guards: guardSet(x, [[45, -50, 180, 100], [-40, 110, 170, 60]]), freeSide: r.sign(),
      strategy: 'Two bends in opposite directions, each with trees inside and sand outside: every corner you cut shortens the next shot.' };
  },
  'horseshoe-5': x => {
    const { r, k, d } = x, half = wide(x), a = -r.range(16, 24), c1 = ahead(T, a, k.first * r.range(0.88, 0.94));
    const a2 = r.range(12, 20), a3 = r.range(48, 60), s2 = k.first * 0.66, s3 = k.first * r.range(0.4, 0.46);
    const fit = Math.min(1, k.nextMax * 0.96 / dist(c1, ahead(ahead(c1, a2, s2), a3, s3))); // the bold second must reach
    const c2 = ahead(c1, a2, s2 * fit), green = ahead(c2, a3, s3 * fit);
    const pts = [T, lerp(T, c1, 0.5), c1, lerp(c1, c2, 0.5), c2, lerp(c2, green, 0.55), green], lane = curve(pts);
    const lake = chain(offset(lane.slice(24, -8), half + 8.5), () => r.range(7, 8.5), 5);
    const heart = lerp(lerp(T, green, 0.62), c1, 0.12);
    return { lanes: [{ pts, half, from: r.range(5, 14) }], green, water: [{ kind: 'lake', discs: [...lake, { ...heart, r: 12 }, { ...ahead(heart, 60, 7), r: 12 }, { ...ahead(heart, 130, 8), r: 12 }] }],
      bunkers: [ahead(c1, (a + a2) / 2 - 90, half - 0.6), ...(d ? [ahead(c2, (a2 + a3) / 2 - 90, half - 0.6)] : [])], woods: [{ ...ahead(c2, a2 - 60, half + 8), r: 4 }], trees: [],
      safe: [T, nearest(lane, c1), nearest(lane, c2), green], risky: [T, nearest(lane, c1), green], guards: guardSet(x, [[-70, -130, 180], [-55, 175, -110]]),
      strategy: 'The hole wraps round a lake. Three easy shots follow the shore; a long second straight across the water sets up an eagle putt.' };
  },
  'creeks-5': x => {
    const { r, k, d } = x, half = wide(x), a = r.range(-12, 12), b = -a * r.range(0.6, 1.4) + r.range(-6, 6);
    const c1 = ahead(T, a, k.first * r.range(0.82, 0.88)), c2 = ahead(c1, b, k.next * r.range(0.86, 0.94)), green = ahead(c2, b * 0.3, k.next * r.range(0.6, 0.76));
    const pts = [T, lerp(T, c1, 0.5), c1, lerp(c1, c2, 0.5), c2, lerp(c2, green, 0.5), green], lane = curve(pts);
    const long = reachOn(lane, T, k.firstMax * 0.98), first = lerp(c1, c2, 0.55), near = ahead(green, 180 + b * 0.3, 13.5), two = d > 0;
    const second = two ? ahead(near, 180 + b * 0.3, 8) : reachOn(lane, long, k.nextMax * 0.95);
    return { lanes: [{ pts, half, from: r.range(5, 18) }], green, water: [creek(x, first, 3 + d * 0.4), ...(two ? [creek(x, near, 2.8)] : [])],
      bunkers: [ahead(c2, b + 90, half - 0.5), ahead(c1, a - 90, half - 0.5)], woods: [{ ...ahead(c1, a + 90, half + 7), r: 4 }, { ...ahead(c2, b - 90, half + 8), r: 4 }], trees: [],
      safe: [T, nearest(lane, c1), nearest(lane, c2), green], risky: [T, long, second, green], guards: guardSet(x, [[170, 95, -100], [-160, 120, -90]]),
      strategy: (two ? 'Creeks cut the hole twice' : 'A creek cuts the hole in two') + ': position off the tee decides whether you can clear the water and set up a short third.' };
  },
  'split-5': x => {
    const { r, k, d } = x, half = wide(x), c = { x: r.range(-3, 3), y: k.first * 0.84 }, m = c.y + k.next * 0.8, green = { x: c.x - r.range(5, 9), y: m + k.next * r.range(0.62, 0.74) };
    const main = [T, lerp(T, c, 0.5), c, { x: c.x + 9, y: c.y + k.next * 0.42 }, { x: c.x + 13, y: m - 3 }, { x: c.x + 7, y: m + 14 }, green];
    const tight = [c, { x: c.x - 8, y: c.y + k.next * 0.42 }, { x: c.x - 9.5, y: m }, { x: c.x - 7, y: m + 14 }, green];
    const isle = { x: c.x + 2, y: c.y + k.next * 0.68 }, wet = r.chance(0.6), discs = [-9, -4.5, 0, 4.5, 9].map(u => ({ x: isle.x, y: isle.y + u, r: 5 - Math.abs(u) * 0.2 }));
    return { lanes: [{ pts: main, half, from: r.range(5, 16) }, { pts: tight, half: 4.1 - d * 0.3 }], green, water: wet ? [{ kind: 'pond', discs }] : [],
      bunkers: [ahead(c, 90, half - 0.5), ...(d ? [{ x: c.x - 13.4, y: m - 4 }] : [])], woods: wet ? [] : discs.filter((_, i) => i % 2 === 0).map(q => ({ ...q, r: 4.2 })), trees: [],
      safe: [T, nearest(curve(main), c), nearest(curve(main), { x: c.x + 13, y: m - 3 }), green], risky: [T, reachOn(curve([T, c, ...tight.slice(1)]), T, k.firstMax * 0.98), nearest(curve(tight), { x: c.x - 9, y: m + 8 }), green],
      guards: guardSet(x, [[-60, 180, -110], [-45, -130, 170]]),
      strategy: 'The second shot chooses a road: the broad fairway swings wide, the narrow one runs straight at the green past the ' + (wet ? 'water' : 'trees') + '.' };
  },
};

export function makeLayout(id: ArchetypeId, x: Ctx): Layout { return { id, ...makers[id](x) }; }
export function archetypesFor(par: 3 | 4 | 5): ArchetypeId[] { return (Object.keys(ARCHETYPES) as ArchetypeId[]).filter(k => ARCHETYPES[k].par === par); }

const mx = <Q extends Pt>(p: Q): Q => ({ ...p, x: -p.x });
export function mirror(l: Layout): Layout {
  return { ...l, lanes: l.lanes.map(a => ({ ...a, pts: a.pts.map(mx) })), green: mx(l.green), water: l.water.map(w => ({ ...w, discs: w.discs.map(mx) })), bunkers: l.bunkers.map(mx),
    woods: l.woods.map(mx), trees: l.trees.map(mx), safe: l.safe.map(mx), risky: l.risky.map(mx), guards: l.guards.map(g => -g),
    ...(l.freeSide ? { freeSide: l.freeSide === 1 ? -1 as const : 1 as const } : {}),
    strategy: l.strategy.replace('to the left', 'to the right') };
}
