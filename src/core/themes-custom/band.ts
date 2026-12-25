/**
 * Panorama -> hardware band: 192 tiles (16x16, colour indices 1..15), each drawn with one of up
 * to four 16-colour palettes (slots 0x28-0x2B). The fitting is the general tile picture quantiser
 * (../customassets/tile-picture.ts), starting from horizontal groups (sky rows, scenery rows ...).
 */
import type { RgbaImage } from '../gfx/image';
import type { P1Image } from '../rom/p1';
import type { DitherMode } from '../customassets/quantize';
import { prepareTilePicture, renderTilePicture, type PreparedPicture } from '../customassets/tile-picture';
import { BAND_WIDTH, BAND_HEIGHT, MAX_THEME_PALETTES } from './model';

/** Tiles in the game's map order: index = column * 6 + row. */
export type PreparedBand = PreparedPicture;

/** Fit palettes and quantise a 512x96 band. */
export function prepareBand(band: RgbaImage, o: { palettes?: number; dither?: DitherMode; iterations?: number } = {}): PreparedBand {
  if (band.width !== BAND_WIDTH || band.height !== BAND_HEIGHT) throw new Error('the band must be ' + BAND_WIDTH + 'x' + BAND_HEIGHT + ' pixels (got ' + band.width + 'x' + band.height + ')');
  const palettes = Math.max(1, Math.min(MAX_THEME_PALETTES, Math.floor(o.palettes ?? MAX_THEME_PALETTES)));
  return prepareTilePicture(band, { ...o, palettes, start: 'rows' });
}

/** Draw a prepared band (colours as the hardware shows them when a program ROM is given). */
export function renderBand(b: PreparedBand, p1?: P1Image): RgbaImage { return renderTilePicture(b, p1); }
