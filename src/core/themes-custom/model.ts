/**
 * Custom round themes (docs/format/custom-themes.md). A theme is a user asset of kind 'backdrop'
 * with behaviour { kind: 'theme', base, music?, palettes? } and one frame: the 512x96 panorama
 * drawn as the sky / horizon band of the round screen. Everything the panorama does not cover
 * (golfer scene, shot-result backdrop, horizon raster behaviour, default music) comes from the base
 * course. No game data: the panorama is the user's own picture.
 */
import type { UserAsset } from '../model/asset';
import type { GroundKind } from './ground';

/** The band is 32 columns x 6 rows of 16x16 tiles: 512 x 96 pixels, one full turn of the view. */
export const BAND_COLUMNS = 32;
export const BAND_ROWS = 6;
export const BAND_WIDTH = BAND_COLUMNS * 16;
export const BAND_HEIGHT = BAND_ROWS * 16;
export const BAND_TILES = BAND_COLUMNS * BAND_ROWS;
/** Hardware palette slots the band uses (the game loads them from the theme's palette list). */
export const BAND_PALETTE_SLOTS = [0x28, 0x29, 0x2a, 0x2b] as const;
export const MAX_THEME_PALETTES = 4;
/** Custom themes one export can hold (table values 4..4+n-1). */
export const MAX_CUSTOM_THEMES = 16;

export const COURSE_NAMES = ['USA', 'Germany', 'Japan', 'Australia'] as const;
const COURSE_KEYS = ['usa', 'germany', 'japan', 'australia'] as const;

export type ThemeBehaviour = { kind: 'theme'; base: number; music?: number; palettes?: number; ground?: GroundKind };

export function isThemeAsset(a: UserAsset | undefined): a is UserAsset & { behaviour: ThemeBehaviour } {
  return !!a && a.kind === 'backdrop' && a.behaviour.kind === 'theme';
}

export function themeBehaviour(a: UserAsset): ThemeBehaviour {
  if (!isThemeAsset(a)) throw new Error('asset ' + a.id + ' is not a custom theme');
  return a.behaviour;
}

export const isGameThemeRef = (ref: string): boolean => /^game:theme\/[a-z]+$/.test(ref);
export const isCustomThemeRef = (ref: string): boolean => ref.startsWith('user:') || ref.startsWith('pack:');

/** 'game:theme/japan' -> 2; undefined for anything else. */
export function gameThemeCourse(ref: string): number | undefined {
  const m = /^game:theme\/([a-z]+)$/.exec(ref);
  const i = m ? (COURSE_KEYS as readonly string[]).indexOf(m[1]!) : -1;
  return i >= 0 ? i : undefined;
}
export const gameThemeRef = (course: number): string => 'game:theme/' + COURSE_KEYS[course & 3];

/** Ground colour of a hole theme ref; undefined for the game's themes and themes that keep the grass. */
export function themeGround(ref: string | null | undefined, assets: ReadonlyMap<string, UserAsset> | ((ref: string) => UserAsset | undefined)): GroundKind | undefined {
  if (!ref || !isCustomThemeRef(ref)) return undefined;
  const a = typeof assets === 'function' ? assets(ref) : assets.get(ref);
  return isThemeAsset(a) ? a.behaviour.ground : undefined;
}

export interface ResolvedTheme {
  /** course whose scenery code, raster behaviour and default music the hole uses */
  base: number;
  /** music course for the hole when the course asks to follow the scenery */
  music: number;
  /** custom panorama ref (user:/pack:) when the hole shows a custom band */
  custom?: string;
}

/**
 * What a hole's theme ref means. Game themes give their course; custom refs give the asset's base
 * (and its ref); unknown or missing custom themes fall back to 'fallback' (the export reports them).
 */
export function resolveThemeRef(ref: string, assets: ReadonlyMap<string, UserAsset> | ((ref: string) => UserAsset | undefined) | undefined, fallback: number): ResolvedTheme {
  const g = gameThemeCourse(ref);
  if (g !== undefined) return { base: g, music: g };
  if (isCustomThemeRef(ref)) {
    const a = typeof assets === 'function' ? assets(ref) : assets?.get(ref);
    if (isThemeAsset(a)) {
      const b = a.behaviour;
      const base = b.base >= 0 && b.base <= 3 ? b.base : fallback;
      return { base, music: b.music !== undefined && b.music >= 0 && b.music <= 3 ? b.music : base, custom: ref };
    }
  }
  return { base: fallback, music: fallback };
}

/** A new theme asset (settings only; the caller supplies the panorama PNG). */
export function newThemeAsset(o: { id: string; name: string; png: string; base: number; music?: number; palettes?: number; ground?: GroundKind; author?: string; licence?: string; dither?: UserAsset['dither'] }): UserAsset {
  const behaviour: ThemeBehaviour = { kind: 'theme', base: o.base };
  if (o.music !== undefined) behaviour.music = o.music;
  if (o.palettes !== undefined) behaviour.palettes = o.palettes;
  if (o.ground !== undefined) behaviour.ground = o.ground;
  return {
    id: o.id, name: o.name, author: o.author ?? '', licence: o.licence ?? 'CC-BY-4.0', kind: 'backdrop', behaviour,
    anchor: { x: 0, y: 0 }, dither: o.dither ?? 'ordered', frames: [{ png: o.png, durationFrames: 1 }],
  };
}
