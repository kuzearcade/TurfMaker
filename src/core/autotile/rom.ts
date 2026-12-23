/** Builds the auto-tiling data from the user's ROM (in memory only). */
import type { P1Image } from '../rom/p1';
import { surfaceAt, terrainSprite, terrainPalettes, SpriteTiles, type HwPalettes } from '../gfx';
import { readAllCourses } from '../course';
import { columnMajorGrid } from './grid';
import { TileSet, ID_MASK, type WordInfo, type TrainingMap } from './tileset';
import { slopeByte } from './slope';

export function romWordInfo(p1: P1Image, tiles: SpriteTiles, pals: HwPalettes): WordInfo {
  return {
    surface: (w, x, y) => surfaceAt(p1, w, x, y),
    pixels: (w) => {
      const s = terrainSprite(p1, w);
      let t = s.tile;
      if (s.anim === 8) t &= ~7; else if (s.anim === 4) t &= ~3;
      const out = new Uint8Array(768);
      if (t >= tiles.count) return out;
      const px = tiles.get(t), pal = pals.rgb(s.palette);
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        const sx = s.hflip ? 15 - x : x, sy = s.vflip ? 15 - y : y;
        const c = pal[px[sy * 16 + sx]!]!;
        const o = (y * 16 + x) * 3; out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2];
      }
      return out;
    },
    slopes: (w) => [slopeByte(p1, w, 0), slopeByte(p1, w, 1), slopeByte(p1, w, 2), slopeByte(p1, w, 3)],
  };
}

/** The 72 original maps as training data. */
export function originalMaps(p1: P1Image): TrainingMap[] {
  const out: TrainingMap[] = [];
  for (const c of readAllCourses(p1)) for (const h of c.holes) out.push({ course: c.course, grid: columnMajorGrid(h.width, h.height, h.map) });
  return out;
}

export interface RomTileSet { tileset: TileSet; info: WordInfo }

/** Build descriptors for every id used by the original courses and learn their statistics. */
export function buildRomTileSet(p1: P1Image, c1: Uint8Array, c2: Uint8Array): RomTileSet {
  const info = romWordInfo(p1, new SpriteTiles(c1, c2), terrainPalettes(p1));
  const maps = originalMaps(p1);
  const used = new Set<number>();
  for (const m of maps) for (let x = 0; x < m.grid.width; x++) for (let y = 0; y < m.grid.height; y++) used.add(m.grid.get(x, y) & ID_MASK);
  const tileset = new TileSet([...used].sort((a, b) => a - b), info);
  tileset.learn(maps);
  return { tileset, info };
}
