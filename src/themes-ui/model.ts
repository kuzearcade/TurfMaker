/**
 * Theme manager logic without DOM (unit-tested): the list of themes the editor offers (the four
 * game themes plus custom themes from the library and enabled packs), settings-only duplicates,
 * draft validation and file names.
 */
import type { UserAsset } from '../core/model/asset';
import type { AssetLibrary } from '../core/library';
import { slugId } from '../core/library';
import { GROUND_NAMES, type GroundKind } from '../core/themes-custom/ground';
import { isThemeAsset, COURSE_NAMES, gameThemeCourse, newThemeAsset, MAX_THEME_PALETTES, type ThemeBehaviour } from '../core/themes-custom/model';

export interface ThemeEntry {
  /** hole theme ref: game:theme/<course>, user:<id> or pack:<pack>/<id> */
  ref: string;
  name: string;
  source: 'game' | 'custom' | 'pack';
  /** base course (game themes: themselves) */
  base: number;
  music?: number;
  packName?: string;
  /** custom / pack themes only */
  asset?: UserAsset;
  /** from a pack that ships with the editor (Third Party Content) */
  thirdParty?: boolean;
  /** library id of a custom theme */
  id?: string;
}

export interface GameThemeInfo { ref: string; name: string }

/** Game themes first (USA, Germany, Japan, Australia), then custom themes by name, then pack themes. */
export function listThemes(lib: AssetLibrary | undefined, game: GameThemeInfo[]): ThemeEntry[] {
  const out: ThemeEntry[] = [];
  for (const g of game) {
    const c = gameThemeCourse(g.ref);
    if (c !== undefined) out.push({ ref: g.ref, name: g.name, source: 'game', base: c });
  }
  out.sort((a, b) => a.base - b.base);
  if (lib) for (const r of lib.enabledAssets()) {
    if (!isThemeAsset(r.asset)) continue;
    const b = r.asset.behaviour;
    out.push({ ref: r.ref, name: r.asset.name || r.asset.id, source: r.source, base: b.base, ...(b.music !== undefined ? { music: b.music } : {}),
      ...(r.packName ? { packName: r.packName } : {}), ...(r.bundled ? { thirdParty: true } : {}), asset: r.asset, ...(r.source === 'custom' ? { id: r.ref.slice(5) } : {}) });
  }
  return out;
}

export interface ThemeDraft {
  name: string;
  author: string;
  licence: string;
  base: number;
  /** undefined = the base course's music */
  music?: number;
  palettes: number;
  /** undefined = the game's own grass */
  ground?: GroundKind;
  dither: UserAsset['dither'];
}

/** Settings of an existing theme for "Duplicate": never the picture of a game theme (no game pixels leave the ROM). */
export function duplicateDraft(e: ThemeEntry): ThemeDraft {
  const b: Partial<ThemeBehaviour> = e.asset && isThemeAsset(e.asset) ? e.asset.behaviour : {};
  return {
    name: 'Copy of ' + e.name, author: e.asset?.author ?? '', licence: e.asset?.licence ?? 'CC-BY-4.0',
    base: e.base, ...(e.music !== undefined ? { music: e.music } : {}),
    palettes: b.palettes ?? MAX_THEME_PALETTES, ...(b.ground ? { ground: b.ground } : {}), dither: e.asset?.dither ?? 'ordered',
  };
}

export function defaultDraft(base = 0): ThemeDraft {
  return { name: 'My theme', author: '', licence: 'CC-BY-4.0', base, palettes: MAX_THEME_PALETTES, dither: 'ordered' };
}

export function validateDraft(d: ThemeDraft, hasPicture: boolean): string[] {
  const e: string[] = [];
  if (!d.name.trim()) e.push('Give the theme a name.');
  if (d.name.length > 60) e.push('The name is longer than 60 characters.');
  if (!(d.base >= 0 && d.base <= 3)) e.push('Choose a base course.');
  if (d.music !== undefined && !(d.music >= 0 && d.music <= 3)) e.push('Choose the music.');
  if (!(d.palettes >= 1 && d.palettes <= MAX_THEME_PALETTES)) e.push('Use 1 to 4 palettes.');
  if (!hasPicture) e.push('Load a picture for the sky and horizon (or start from a sample).');
  return e;
}

/** Theme asset from a draft and its 512x96 panorama (PNG base64). Keeps the id when editing. */
export function draftToAsset(d: ThemeDraft, png: string, id: string): UserAsset {
  return newThemeAsset({ id, name: d.name.trim(), png, base: d.base, ...(d.music !== undefined ? { music: d.music } : {}), palettes: d.palettes, ...(d.ground ? { ground: d.ground } : {}),
    author: d.author, licence: d.licence, dither: d.dither });
}

export function themeDescription(e: ThemeEntry): string {
  if (e.source === 'game') return COURSE_NAMES[e.base] + ' course scenery (from your ROM)';
  return 'Own sky and horizon on ' + COURSE_NAMES[e.base] + ' scenery' + (e.music !== undefined && e.music !== e.base ? ', ' + COURSE_NAMES[e.music] + ' music' : '')
    + (e.asset && isThemeAsset(e.asset) && e.asset.behaviour.ground ? ', ' + GROUND_NAMES[e.asset.behaviour.ground].toLowerCase() + ' ground' : '')
    + (e.source === 'pack' ? ' · pack ' + (e.packName ?? '') : '')
    + (e.thirdParty && e.asset ? ' · by ' + e.asset.author + ' (' + e.asset.licence + ')' : '');
}

export function themeFileName(name: string): string {
  return (slugId(name) || 'theme') + '.ntmtheme.xml';
}
