/** Hole randomizer with a synthetic terrain set: made-up club distances, one word per drawn cell pattern. */
import { generateHole, reachFrom, checkRoutes, seedText, ARCHETYPES, DIFFICULTIES, archetypesFor, RandomizerError, type RandomizerEnv, type RandomHole, type ArchetypeId } from '../src/core/randomizer';
import { Rng } from '../src/core/randomizer/rng';
import { validateHole, LIMITS } from '../src/core/course/limits';
import { modelHoleToCore } from '../src/core/bridge/hole-bridge';
import type { Hole } from '../src/core/model/course';

const CLUBS = [[260, 235, 210, 180, 150, 120, 90, 60], [275, 245, 215, 185, 150, 120, 90, 60]]; // invented

/** Stands in for the auto-tiler: every distinct 8x8 pattern of surface codes becomes its own word. */
function fakeEnv(extra: Partial<RandomizerEnv> = {}): RandomizerEnv {
  const words = new Map<string, number>(), cells: Uint8Array[] = [];
  const word = (c: Uint8Array): number => { const k = c.join(); let w = words.get(k); if (w === undefined) { w = cells.length + 1; words.set(k, w); cells.push(c); } return w; };
  return {
    clubs: CLUBS, outWord: word(new Uint8Array(64).fill(5)),
    surface: (w, x, y) => (w ? cells[w - 1]![(y >> 1) * 8 + (x >> 1)]! : 5),
    painter: { layout: (hole, surface, _slope, write) => {
      const W = hole.width * 8;
      for (let y = 2; y < hole.height - 2; y++) for (let x = 2; x < hole.width - 2; x++) {
        const c = new Uint8Array(64);
        for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) c[v * 8 + u] = surface[(y * 8 + v) * W + x * 8 + u]!;
        write(y * hole.width + x, word(c));
      }
      return [];
    } },
    tree: c => ({ asset: 'game:test/obj/' + c, type: [0xa, 5, 5, 4][c]!, flags: 2 }),
    ...extra,
  };
}
const at = (env: RandomizerEnv, h: Hole, x: number, y: number) => env.surface(h.terrain[(y >> 4) * h.width + (x >> 4)]!, x & 15, y & 15);
const plain = (r: RandomHole) => JSON.stringify({ ...r, hole: { ...r.hole, terrain: Array.from(r.hole.terrain) } });
const legs = (q: { x: number; y: number }[]) => q.slice(1).map((p, i) => Math.hypot(p.x - q[i]!.x, p.y - q[i]!.y) / 4);

function checkHole(env: RandomizerEnv, r: RandomHole, label: string): void {
  const h = r.hole, W = h.width * 16, H = h.height * 16;
  expect(validateHole(modelHoleToCore(h)).filter(i => i.level === 'error'), label).toEqual([]);
  expect(h.width * h.height, label).toBeLessThanOrEqual(LIMITS.maxCellsProven);
  expect(h.objects.length + h.mounds.length, label).toBeLessThanOrEqual(LIMITS.maxObjects);
  expect(h.mounds.length, label).toBeLessThanOrEqual(LIMITS.maxMounds);
  // tee and pins on valid ground, inside the border
  for (const p of [h.tee, ...h.pins]) expect(p.x >= 32 && p.y >= 32 && p.x < W - 32 && p.y < H - 32, label).toBe(true);
  expect([0, 1], label).toContain(at(env, h, h.tee.x, h.tee.y));
  expect(new Set(h.pins.map(p => p.x + ',' + p.y)).size, label).toBe(8);
  for (const p of h.pins) expect(at(env, h, p.x, p.y), label).toBe(3);
  // both routes: from the tee to the green, landing on short grass, every shot within the clubs
  const longest = Math.min(...CLUBS.map(c => c[0]!)), second = Math.min(...CLUBS.map(c => c[1]!));
  for (const route of [r.safe, r.risky]) {
    expect(route[0], label).toEqual(h.tee);
    for (const p of route.slice(1)) expect([0, 1, 3], label).toContain(at(env, h, p.x, p.y));
    expect(at(env, h, route[route.length - 1]!.x, route[route.length - 1]!.y), label).toBe(3);
  }
  legs(r.safe).forEach((d, i) => expect(d, label).toBeLessThanOrEqual((i ? second : longest) + 1));
  legs(r.risky).forEach((d, i) => expect(d, label).toBeLessThanOrEqual((i ? 245 : 275) + 1));
  expect(r.safe.length - 1, label).toBeLessThanOrEqual(h.par - 1);
  // trees in the order the game needs, none on the green, a bunker, water or a fairway
  const trees = h.objects.filter(o => [4, 5, 0xa].includes(o.type!));
  trees.forEach((t, i) => { if (i) expect(t.y, label).toBeGreaterThanOrEqual(trees[i - 1]!.y); expect([1, 2, 5], label).toContain(at(env, h, t.x, t.y)); });
  // the outer two cells stay void
  for (let x = 0; x < h.width; x++) for (const y of [0, 1, h.height - 2, h.height - 1]) expect(h.terrain[y * h.width + x]).toBe(0);
}

describe('hole randomizer', () => {
  it('gives the same hole for the same seed and settings, and another one otherwise', () => {
    const o = { seed: 'TURF42', difficulty: 'medium', course: 1 } as const;
    const a = plain(generateHole(fakeEnv(), o));
    expect(plain(generateHole(fakeEnv(), o))).toBe(a);
    expect(plain(generateHole(fakeEnv(), { ...o, seed: ' turf42 ' }))).toBe(a); // case and spaces do not matter
    expect(plain(generateHole(fakeEnv(), { ...o, seed: 'TURF43' }))).not.toBe(a);
    expect(plain(generateHole(fakeEnv(), { ...o, difficulty: 'hard' }))).not.toBe(a);
  });

  it('makes playable holes for many seeds, pars, difficulties and courses', () => {
    const seen = new Set<string>(), maps = new Set<string>();
    let n = 0;
    for (const par of [3, 4, 5] as const) for (const difficulty of DIFFICULTIES) for (let i = 0; i < 14; i++) {
      const env = fakeEnv(), course = (i % 4) as 0 | 1 | 2 | 3, seed = 'S' + i;
      const r = generateHole(env, { seed, par, difficulty, course });
      checkHole(env, r, [seed, par, difficulty, course, r.archetype].join(' '));
      expect(r.hole.par).toBe(par);
      expect(ARCHETYPES[r.archetype].par).toBe(par);
      expect(r.hole.theme).toBe('game:theme/' + ['usa', 'germany', 'japan', 'australia'][course]);
      seen.add(r.archetype); maps.add(Array.from(r.hole.terrain).join()); n++;
    }
    expect(maps.size).toBe(n);                                   // no two alike
    expect(seen.size).toBe(Object.keys(ARCHETYPES).length);      // every idea turns up
  });

  it('can build every archetype at every difficulty', () => {
    for (const id of Object.keys(ARCHETYPES) as ArchetypeId[]) for (const difficulty of DIFFICULTIES) {
      const env = fakeEnv(), r = generateHole(env, { seed: 'EACH', archetype: id, difficulty });
      expect(r.archetype).toBe(id);
      checkHole(env, r, id + ' ' + difficulty);
    }
  });

  it('retries when a check fails and gives up with a clear message', () => {
    let calls = 0;
    const r = generateHole(fakeEnv({ check: () => (++calls < 4 ? ['no'] : []) }), { seed: 'RETRY' });
    expect(calls).toBe(4);
    expect(r.attempts).toBeGreaterThanOrEqual(4);
    expect(r.rejected.length).toBe(r.attempts - 1);
    expect(() => generateHole(fakeEnv({ check: () => ['never'] }), { seed: 'RETRY', maxAttempts: 5 })).toThrow(RandomizerError);
  });

  it('keeps a given theme and hole number, and picks the scenery from the seed when none is given', () => {
    const h = generateHole(fakeEnv(), { seed: 'T', course: 2, theme: 'user:theme/dusk', number: 7 }).hole;
    expect(h.theme).toBe('user:theme/dusk'); expect(h.number).toBe(7);
    const themes = new Set(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'].map(seed => generateHole(fakeEnv(), { seed, par: 3 }).hole.theme));
    expect(themes.size).toBeGreaterThan(1);
  });

  it('works out the reach from the clubs and judges routes', () => {
    const k = reachFrom(CLUBS); // 4 yards per cell
    expect(k).toEqual({ first: 65, next: 58.75, firstMax: 68.75, nextMax: 61.25 });
    expect(() => reachFrom([])).toThrow(RandomizerError);
    const p = (...y: number[]) => y.map(v => ({ x: 0, y: v }));
    expect(checkRoutes({ safe: p(0, 50, 90), risky: p(0, 66, 90) }, k, 4)).toEqual([]);
    expect(checkRoutes({ safe: p(0, 70, 90), risky: p(0, 66, 90) }, k, 4)).toContain('safe shot 1 is too long');
    expect(checkRoutes({ safe: p(0, 20, 40, 60, 90), risky: p(0, 66, 90) }, k, 4)).toContain('the safe route needs more than par');
    expect(checkRoutes({ safe: p(0, 50, 90), risky: p(0, 50, 90) }, k, 4)).toContain('the risky route gains nothing');
  });

  it('has an even random source and readable seeds', () => {
    const r = new Rng('x'); let sum = 0; for (let i = 0; i < 4000; i++) sum += r.next();
    expect(sum / 4000).toBeGreaterThan(0.47); expect(sum / 4000).toBeLessThan(0.53);
    expect(new Rng('S1').next()).not.toBe(new Rng('S2').next());
    expect(seedText(123456789)).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(archetypesFor(3).length + archetypesFor(4).length + archetypesFor(5).length).toBe(Object.keys(ARCHETYPES).length);
  });
});
