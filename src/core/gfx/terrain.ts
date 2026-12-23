import type { P1Image } from '../rom/p1';
import { createImage, blitIndexed, type RgbaImage } from './image';
import type { SpriteTiles } from './sprite-tile';
import type { HwPalettes } from './palette';

/**
 * Terrain map words -> hardware sprite tiles.
 *
 * A hole map is a grid of 16-bit words, one per 16x16 map cell, stored
 * column-major (cell (x, y) at index x * height + y). The course strip renderer
 * (0x598F8) turns each column into one hardware sprite column and each word into
 * one 16x16 tile via terrain_tile_convert (0x59972):
 *   id = word & 0x1FFF, sprite tile number = 0x5000 + id,
 *   attribute word (palette in the high byte, flips/auto-animation in the low byte):
 *     id <  0xD00: 0x1700 when (id & 0x1F9F) == 0x90, else word table 0x599D2[(id >> 7) & 0x1F]
 *     id <  0x1000: (byte table 0x58D18[id & 0xFF] + {0,2,4} for 0xD00/0xE00/0xF00) << 8
 *     id <  0x1280: word table 0x58E18[id & 0x1FF]
 *     otherwise 0x3A00
 * The game then scales these columns with the sprite shrink hardware to make the
 * perspective view; a top-down view is the same tiles drawn unscaled.
 */
export const TERRAIN_TILE_BASE = 0x5000;
const ATTR_TABLE_LOW = 0x599d2;   // 26 words (ids 0x000-0xCFF, by 128-id block)
const ATTR_BYTES_D00 = 0x58d18;   // 256 bytes (ids 0xD00-0xFFF)
const ATTR_WORDS_1000 = 0x58e18;  // 512 words (ids 0x1000-0x127F)

export interface TerrainSprite { id: number; tile: number; attr: number; palette: number; hflip: boolean; vflip: boolean; anim: 0 | 4 | 8 }

export function terrainAttr(p1: P1Image, word: number): number {
  const id = word & 0x1fff;
  if (id < 0xd00) {
    if ((id & 0x1f9f) === 0x90) return 0x1700;
    return p1.u16(ATTR_TABLE_LOW + ((id & 0xf80) >> 6));
  }
  if (id < 0x1000) {
    const add = id >= 0xf00 ? 4 : id >= 0xe00 ? 2 : 0;
    return ((p1.u8(ATTR_BYTES_D00 + (id & 0xff)) + add) & 0xff) << 8;
  }
  if (id < 0x1280) return p1.u16(ATTR_WORDS_1000 + (id & 0x1ff) * 2);
  return 0x3a00;
}

export function terrainSprite(p1: P1Image, word: number): TerrainSprite {
  const id = word & 0x1fff;
  const attr = terrainAttr(p1, word);
  const tile = (TERRAIN_TILE_BASE + id) | (((attr >> 4) & 0xf) << 16);
  const anim = attr & 8 ? 8 : attr & 4 ? 4 : 0;
  return { id, tile, attr, palette: attr >> 8, hflip: (attr & 1) !== 0, vflip: (attr & 2) !== 0, anim };
}

/** A decoded hole map (column-major). */
export interface TerrainMap { width: number; height: number; cells: Uint16Array }
export function cellAt(m: TerrainMap, x: number, y: number): number { return m.cells[x * m.height + y]!; }

/**
 * Render a top-down picture of a map: map x -> image x, map y -> image y,
 * 16 pixels per cell. `animFrame` picks the auto-animation phase.
 */
export function renderTerrain(p1: P1Image, map: TerrainMap, tiles: SpriteTiles, pals: HwPalettes, animFrame = 0): RgbaImage {
  const img = createImage(map.width * 16, map.height * 16, [0, 0, 0]);
  const cache = new Map<number, TerrainSprite>();
  for (let x = 0; x < map.width; x++) {
    for (let y = 0; y < map.height; y++) {
      const w = cellAt(map, x, y);
      let s = cache.get(w);
      if (!s) { s = terrainSprite(p1, w); cache.set(w, s); }
      let t = s.tile;
      if (s.anim === 8) t = (t & ~7) | (animFrame & 7);
      else if (s.anim === 4) t = (t & ~3) | (animFrame & 3);
      if (t >= tiles.count) continue;
      blitIndexed(img, tiles.get(t), 16, pals.rgb(s.palette), x * 16, y * 16, { hflip: s.hflip, vflip: s.vflip, transparent0: false });
    }
  }
  return img;
}
