/**
 * Per-course backdrop/palette bundles. The round screen blits a backdrop cell map and loads a
 * palette request list chosen by course index from the 4-entry table at 0x612B4
 * ({u32 cell map, u32 palette request list}). See docs/format/catalogue.md.
 */
import type { P1Image } from '../rom/p1';
import { readPaletteRequestList, type PaletteRequest } from '../gfx/palette';

export const BACKDROP_TABLE = 0x612b4;
/** Backdrop cell maps are 32 columns by 6 rows of {u16 tile, u16 attribute}. */
export const BACKDROP_COLUMNS = 32;
export const BACKDROP_ROWS = 6;

export interface ThemeInfo {
  course: number;
  backdropMap: number;
  paletteList: number;
  palettes: PaletteRequest[];
  /** Tree type the course's collision code expects (word table 0x5A194). */
  treeType: number;
}

export function readThemes(p1: P1Image): ThemeInfo[] {
  const out: ThemeInfo[] = [];
  for (let c = 0; c < 4; c++) {
    const backdropMap = p1.u32(BACKDROP_TABLE + c * 8);
    const paletteList = p1.u32(BACKDROP_TABLE + c * 8 + 4);
    out.push({ course: c, backdropMap, paletteList, palettes: readPaletteRequestList(p1, paletteList, 16), treeType: p1.u16(0x5a194 + 2 * c) });
  }
  return out;
}
