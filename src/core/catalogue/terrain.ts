/**
 * Terrain brush catalogue: sorts every terrain word into a brush family, works out which
 * surfaces it contains (from the game's own surface query) and which original courses use it.
 * All numbers come from the user's ROM at runtime.
 */
import type { P1Image } from '../rom/p1';
import { surfaceAt } from '../gfx/surface';

export const SURFACE = {
  FAIRWAY: 0, ROUGH: 1, HEAVY_ROUGH: 2, GREEN: 3, TEE: 4, OUT_OF_BOUNDS: 5,
  WATER_HAZARD: 6, WATER_OUT: 7, HARD: 8, BUNKER: 0xb,
} as const;

export const SURFACE_LABELS: Record<number, string> = {
  0: 'Fairway', 1: 'Rough', 2: 'Heavy rough', 3: 'Green', 4: 'Tee', 5: 'Out of bounds',
  6: 'Water hazard', 7: 'Water (out of play)', 8: 'Cart path / hard ground', 0xb: 'Bunker',
};
export const SURFACE_KEYS: Record<number, string> = {
  0: 'fairway', 1: 'rough', 2: 'heavy-rough', 3: 'green', 4: 'tee', 5: 'out-of-bounds',
  6: 'water-hazard', 7: 'water-out', 8: 'hard', 0xb: 'bunker',
};

export type TerrainFamily =
  | 'fill' | 'edge' | 'green-edge' | 'green' | 'heavy-rough-shape' | 'bunker-shape' | 'cart-path'
  | 'art' | 'bridge-rock' | 'water-feature' | 'sea-cliff';

export const FAMILY_LABELS: Record<TerrainFamily, string> = {
  'fill': 'Solid ground', 'edge': 'Edges and shapes', 'green-edge': 'Green edges', 'green': 'Green (slopes)',
  'heavy-rough-shape': 'Heavy rough shapes', 'bunker-shape': 'Bunker shapes', 'cart-path': 'Cart paths and sidewalks',
  'art': 'Free-form art', 'bridge-rock': 'Bridges, rocks and cliffs', 'water-feature': 'Water features and waterfalls',
  'sea-cliff': 'Sea cliffs and shore',
};

export interface TerrainWordInfo {
  word: number;
  family: TerrainFamily;
  /** surface -> number of the 256 sub-cell samples with that surface */
  surfaces: Map<number, number>;
  /** surface covering most of the cell */
  main: number;
  /** cells using this word in the original holes, per course (0..3) */
  usage: [number, number, number, number];
}

export function surfaceComposition(p1: P1Image, word: number): Map<number, number> {
  const m = new Map<number, number>();
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const s = surfaceAt(p1, word, x, y);
    m.set(s, (m.get(s) ?? 0) + 1);
  }
  return m;
}

export function familyOf(word: number, surfaces: Map<number, number>): TerrainFamily {
  const id = word & 0x1fff;
  if (id >= 0x1280) return 'sea-cliff';
  if (id >= 0x1080 && id < 0x1100) return 'water-feature';
  if (id >= 0x1000) return 'bridge-rock';
  if (id >= 0xd00) return 'art';
  if (id >= 0xc80) return 'cart-path';
  if (id >= 0xb80) return 'bunker-shape';
  if (id >= 0xb00) return surfaces.size === 1 ? 'fill' : 'heavy-rough-shape';
  if (id >= 0x500) return 'green';
  if (id >= 0x400) return 'green-edge';
  return surfaces.size === 1 ? 'fill' : 'edge';
}

function mainSurface(m: Map<number, number>): number {
  let best = -1, n = -1;
  for (const [s, c] of m) if (c > n) { best = s; n = c; }
  return best;
}

export function describeWord(p1: P1Image, word: number, usage: [number, number, number, number] = [0, 0, 0, 0]): TerrainWordInfo {
  const surfaces = surfaceComposition(p1, word);
  return { word, family: familyOf(word, surfaces), surfaces, main: mainSurface(surfaces), usage };
}

/** Count how often each word appears in the original holes (maps are any order; only counts matter). */
export function countWordUsage(courseMaps: Uint16Array[][]): Map<number, [number, number, number, number]> {
  const out = new Map<number, [number, number, number, number]>();
  courseMaps.forEach((maps, ci) => {
    for (const map of maps) for (let i = 0; i < map.length; i++) {
      const w = map[i]!;
      let u = out.get(w);
      if (!u) { u = [0, 0, 0, 0]; out.set(w, u); }
      u[ci]!++;
    }
  });
  return out;
}

export function totalUsage(u: readonly number[]): number { return u[0]! + u[1]! + u[2]! + u[3]!; }

/** Courses that use a word (indices 0..3), in order. */
export function usedByCourses(u: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < 4; i++) if (u[i]! > 0) out.push(i);
  return out;
}

export interface FillBrush { surface: number; word: number; usage: [number, number, number, number] }

/**
 * Pick one solid word per surface: the most used word whose whole cell is that surface
 * (bit 0x2000 variants are skipped so the plain word is preferred).
 */
export function pickFillBrushes(words: TerrainWordInfo[]): FillBrush[] {
  const best = new Map<number, TerrainWordInfo>();
  for (const w of words) {
    // word 0 is the void ring around every map (drawn as a placeholder, never shown by the game): not a brush
    if (w.word === 0 || w.surfaces.size !== 1 || (w.word & 0x2000)) continue;
    const s = w.main;
    const cur = best.get(s);
    if (!cur || totalUsage(w.usage) > totalUsage(cur.usage)) best.set(s, w);
  }
  return [...best.values()].sort((a, b) => a.main - b.main).map(w => ({ surface: w.main, word: w.word, usage: w.usage }));
}
