/**
 * Scene pictures: full-screen pictures a course brings along (docs/format/artwork.md). They are stored like
 * every other replaced picture, as artwork assets under a picture key in course.artwork.overrides.
 */
import type { RgbaImage } from '../gfx/image';
import type { UserAsset } from '../model/asset';
import { decodePng, base64ToBytes } from '../artgen/png';
import { prepareTilePicture, type PreparedPicture } from '../customassets/tile-picture';
import type { DitherMode } from '../customassets/quantize';
import { framePicture } from '../identity/thumbnail';

export const SCENE_KEYS = ['scene/intro', 'scene/clubhouse', 'scene/reaction', 'scene/scorecard'] as const;
export type SceneKey = typeof SCENE_KEYS[number];
export const isSceneKey = (key: string): key is SceneKey => (SCENE_KEYS as readonly string[]).includes(key);

/** Picture sizes in pixels. The outer 8 columns on each side are outside the game's visible window. */
export const SCENE_SIZES: Readonly<Record<SceneKey, { width: number; height: number }>> = {
  'scene/intro': { width: 320, height: 224 },
  'scene/clubhouse': { width: 320, height: 112 },
  'scene/reaction': { width: 320, height: 224 },
  'scene/scorecard': { width: 320, height: 224 },
};
/**
 * Hardware palette slots of a scene picture. In the original game these three screens draw their own pictures
 * from some of these slots; nothing else on them uses any, and every later screen loads what it needs again.
 */
export const SCENE_PALETTE_BASE = 0x10;
export const MAX_SCENE_PALETTES = 16;

export type SlotScenes = Partial<Record<SceneKey, UserAsset>>;

/** A user picture at the scene's size: a picture of exactly that size as it is, others cropped to the middle. */
export function sceneImage(key: SceneKey, src: RgbaImage): RgbaImage {
  const { width, height } = SCENE_SIZES[key];
  return framePicture(src, width, height);
}

/** Tiles and palettes of a picture already at the scene's size. */
export function prepareScene(img: RgbaImage, dither: DitherMode = 'ordered', palettes = MAX_SCENE_PALETTES): PreparedPicture {
  return prepareTilePicture(img, { palettes: Math.max(1, Math.min(MAX_SCENE_PALETTES, palettes)), dither, refine: true });
}

const cache = new Map<string, PreparedPicture>();
const CACHE_SIZE = 24;

/** Decode, frame and quantise a scene asset. Remembered, because the export dialog plans again after every change. */
export function prepareSceneAsset(key: SceneKey, a: UserAsset, decode: (b64: string) => RgbaImage = b => decodePng(base64ToBytes(b))): PreparedPicture {
  const f = a.frames[0];
  if (!f) throw new Error('the picture is empty');
  const { width, height } = SCENE_SIZES[key], id = width + 'x' + height + ':' + a.dither + ':' + f.png;
  let p = cache.get(id);
  if (!p) p = prepareScene(sceneImage(key, decode(f.png)), a.dither);
  cache.delete(id); cache.set(id, p);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return p;
}
