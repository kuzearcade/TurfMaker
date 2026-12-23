/**
 * .ntmtheme.xml: one custom theme on its own, for sharing (the theme manager's Import / Export).
 *
 *   <?xml version="1.0" encoding="UTF-8"?>
 *   <ntmTheme xmlns="https://turfmaker.invalid/ns/theme/1" formatVersion="1">
 *     <asset id=".." name=".." kind="backdrop" ...><behaviour kind="theme" base="2" .../> <frame>PNG</frame></asset>
 *   </ntmTheme>
 *
 * The <asset> element is the asset-pack schema (src/core/xml/asset-xml.ts), so themes also travel in
 * .ntmassets.xml packs and embedded in course files. Readers accept all three. Only the user's own
 * picture is stored; no game data.
 */
import type { UserAsset } from '../model/asset';
import { assetToXml, assetFromXml, packFromXml, AssetXmlError } from '../xml/asset-xml';
import { isThemeAsset } from './model';

export const THEME_NS = 'https://turfmaker.invalid/ns/theme/1';
export const THEME_FORMAT_VERSION = 1;
export const MAX_THEME_XML_BYTES = 16 * 1024 * 1024;

export function themeToXml(a: UserAsset): string {
  if (!isThemeAsset(a)) throw new AssetXmlError('not a custom theme');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<ntmTheme xmlns="' + THEME_NS + '" formatVersion="' + THEME_FORMAT_VERSION + '">\n'
    + assetToXml(a, '  ') + '\n</ntmTheme>\n';
}

/** Read the themes in an .ntmtheme.xml, an .ntmassets.xml pack or a bare <asset> element. */
export function themesFromXml(xml: string): UserAsset[] {
  if (xml.length > MAX_THEME_XML_BYTES) throw new AssetXmlError('file too large');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new AssetXmlError('DOCTYPE/ENTITY declarations are not allowed');
  let list: UserAsset[];
  const body = xml.replace(/^\s*<\?xml[^>]*\?>\s*/, '');
  if (/^<ntmTheme[\s>]/.test(body)) {
    const ns = /xmlns="([^"]*)"/.exec(body.slice(0, body.indexOf('>') + 1))?.[1];
    if (ns !== undefined && ns !== THEME_NS) throw new AssetXmlError('unknown namespace');
    const ver = Number(/formatVersion="(\d+)"/.exec(body.slice(0, body.indexOf('>') + 1))?.[1] ?? '1');
    if (ver > THEME_FORMAT_VERSION) throw new AssetXmlError('made by a newer editor (theme format ' + ver + ')');
    const start = body.indexOf('<asset'), end = body.lastIndexOf('</asset>');
    if (start < 0 || end < 0) throw new AssetXmlError('the theme file holds no <asset>');
    list = [assetFromXml(body.slice(start, end + '</asset>'.length))];
  } else if (/^<assetPack[\s>]/.test(body)) list = packFromXml(xml).assets;
  else if (/^<asset[\s>]/.test(body)) list = [assetFromXml(body)];
  else throw new AssetXmlError('not a theme file (expected <ntmTheme>, <assetPack> or <asset>)');
  const themes = list.filter(isThemeAsset);
  if (!themes.length) throw new AssetXmlError('the file holds no custom theme');
  return themes;
}
