/**
 * Ground colours on the editor's own map (docs/format/custom-themes.md): the palettes the top-down
 * map art gets in the exported flight view, so the map, the minimap, the hole thumbnails and the
 * playtest map show what the game will show. Computed from the user's ROM, nothing is stored here.
 */
import type { P1Image } from '../rom/p1';
import { rgb5ToGameWord, terrainPalettes, type HwPalettes } from '../gfx/palette';
import { overheadGreens } from './ground-greens';
import { overheadGround, type GroundKind, type GroundSlot } from './ground';

/**
 * Recoloured slots of the overhead view, applied in order (a later source wins). Anything else the
 * export recolours in the flight view belongs in this list too.
 */
export const MAP_GROUND_SOURCES: ((p1: P1Image, kind: GroundKind) => GroundSlot[])[] = [overheadGround, overheadGreens];

/** Overhead palettes with a ground applied; undefined kind = the game's own colours. */
export function groundMapPalettes(p1: P1Image, kind: GroundKind | undefined): HwPalettes {
  const pals = terrainPalettes(p1);
  if (kind) for (const source of MAP_GROUND_SOURCES) for (const { slot, palette } of source(p1, kind)) {
    palette.slice(0, 16).forEach((c, k) => { pals.words[slot * 16 + k] = rgb5ToGameWord(p1, c); });
  }
  return pals;
}
