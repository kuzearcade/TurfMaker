/**
 * .ntmcourse.xml reader/writer. The file holds no game data: terrain words are
 * plain numbers, assets are references. Writer output is deterministic so
 * save -> load -> save is byte-identical.
 */
import { XMLParser } from 'fast-xml-parser';
import {
  COURSE_FORMAT_VERSION, type Course, type Hole, type HoleObject, type Point, type EmbeddedAsset, type CourseIndex, type CourseThemes,
} from '../model/course';
import { encodeTerrain, decodeTerrain } from './terrain-text';

export const COURSE_NS = 'https://turfmaker.invalid/ns/course/1';
export const MAX_COURSE_XML_BYTES = 16 * 1024 * 1024;
const MAX_DIM = 4096;

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    // strip characters XML 1.0 cannot carry
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}
const a = (k: string, v: string | number | boolean) => ' ' + k + '="' + esc(String(v)) + '"';
const pt = (tag: string, p: Point) => '<' + tag + a('x', p.x) + a('y', p.y) + '/>';

export function courseToXml(c: Course): string { return XML_HEAD + courseElement(c); }
export const XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';

/** Assets written once for several courses (course sets): id + hash -> the asset's XML. */
export type SharedAssets = ReadonlyMap<string, string>;
export const sharedKey = (e: { id: string; sha256: string }): string => e.id + '\n' + e.sha256;

/** The <course> element without the XML declaration. Embedded assets found in 'shared' are written as references to it. */
export function courseElement(c: Course, shared?: SharedAssets): string {
  const L: string[] = [];
  L.push('<course' + a('xmlns', COURSE_NS) + a('formatVersion', COURSE_FORMAT_VERSION) + '>');
  const m = c.meta;
  L.push('  <meta' + a('name', m.name) + a('shortName', m.shortName) + a('label', m.label) + a('author', m.author)
    + a('licence', m.licence) + a('created', m.created) + a('modified', m.modified) + a('editorVersion', m.editorVersion)
    + (m.preferredSlot !== undefined ? a('preferredSlot', m.preferredSlot) : '')
    + (m.strokeTitle !== undefined ? a('strokeTitle', m.strokeTitle) : '') + (m.matchTitle !== undefined ? a('matchTitle', m.matchTitle) : '') + '>');
  L.push('    <description>' + esc(m.description) + '</description>');
  L.push('  </meta>');
  L.push('  <artwork' + a('featuredHole', c.artwork.featuredHole) + a('cameraAngle', c.artwork.cameraAngle)
    + (c.artwork.dither !== undefined ? a('dither', c.artwork.dither) : '') + '>');
  for (const k of Object.keys(c.artwork.overrides).sort()) L.push('    <override' + a('picture', k) + a('asset', c.artwork.overrides[k]!) + '/>');
  L.push('  </artwork>');
  const t = c.themes;
  if (t && (t.music !== undefined || t.song !== undefined || t.voice !== undefined || t.clubhouse !== undefined || t.scorecard !== undefined)) {
    L.push('  <themes' + (t.music !== undefined ? a('music', typeof t.music === 'number' ? COURSE_IDS[t.music] : t.music) : '') + (t.song !== undefined ? a('song', t.song) : '')
      + (t.voice !== undefined ? a('voice', COURSE_IDS[t.voice]) : '') + (t.clubhouse !== undefined ? a('clubhouse', COURSE_IDS[t.clubhouse]) : '')
      + (t.scorecard !== undefined ? a('scorecard', t.scorecard === 'slot' ? 'slot' : COURSE_IDS[t.scorecard]) : '') + '/>');
  }
  L.push('  <holes>');
  for (const h of c.holes) {
    L.push('    <hole' + a('number', h.number) + a('name', h.name) + a('par', h.par) + a('width', h.width)
      + a('height', h.height) + a('theme', h.theme) + a('wind', h.wind.enabled)
      + (h.music !== undefined ? a('music', COURSE_IDS[h.music]) : '') + (h.song !== undefined ? a('song', h.song) : '') + (h.yardage !== undefined ? a('yardage', h.yardage) : '') + '>');
    L.push('      <notes>' + esc(h.notes) + '</notes>');
    L.push('      ' + pt('tee', h.tee));
    L.push('      <pins>' + h.pins.map(p => pt('pin', p)).join('') + '</pins>');
    L.push('      <mounds>' + h.mounds.map(p => pt('mound', p)).join('') + '</mounds>');
    L.push('      <objects>');
    for (const o of h.objects) L.push('        <object' + a('asset', o.asset) + (o.type !== undefined ? a('type', o.type) : '')
      + a('flags', o.flags) + a('x', o.x) + a('y', o.y) + '/>');
    L.push('      </objects>');
    L.push('      <terrain' + a('encoding', 'rle-hex') + '>' + encodeTerrain(h.terrain) + '</terrain>');
    if (h.extra) for (const k of Object.keys(h.extra).sort()) L.push('      <extra' + a('key', k) + a('value', h.extra[k]!) + '/>');
    L.push('    </hole>');
  }
  L.push('  </holes>');
  L.push('  <assets>');
  for (const id of Object.keys(c.assetHashes).sort()) L.push('    <ref' + a('id', id) + a('sha256', c.assetHashes[id]!) + '/>');
  for (const e of c.embeddedAssets) L.push('    <embedded' + a('id', e.id) + a('sha256', e.sha256) + (shared?.has(sharedKey(e)) ? a('shared', true) + '/>' : '>' + esc(e.xml) + '</embedded>'));
  L.push('  </assets>');
  L.push('</course>');
  return L.join('\n') + '\n';
}

export class CourseXmlError extends Error {}

/** Course ids used in theme attributes (index = course number). */
export const COURSE_IDS = ['usa', 'germany', 'japan', 'australia'] as const;
function courseIdx(s: string, what: string): CourseIndex {
  const i = (COURSE_IDS as readonly string[]).indexOf(s);
  if (i < 0) throw new CourseXmlError('unknown course "' + s.slice(0, 20) + '" in ' + what);
  return i as CourseIndex;
}

export type Node = Record<string, unknown>;
export const arr = (v: unknown): Node[] => (v === undefined || v === '' ? [] : Array.isArray(v) ? v as Node[] : [v as Node]);
export function str(n: Node, k: string, def?: string): string {
  const v = n['@_' + k];
  if (v === undefined) { if (def !== undefined) return def; throw new CourseXmlError('missing attribute ' + k); }
  return String(v);
}
export function num(n: Node, k: string, def?: number, min = -2147483648, max = 2147483647): number {
  const raw = n['@_' + k];
  if (raw === undefined) { if (def !== undefined) return def; throw new CourseXmlError('missing attribute ' + k); }
  const v = Number(raw);
  if (!Number.isFinite(v) || !Number.isInteger(v) || v < min || v > max) throw new CourseXmlError('bad number ' + k + '=' + String(raw).slice(0, 20));
  return v;
}
export const text = (v: unknown): string => (v === undefined ? '' : typeof v === 'object' ? String((v as Node)['#text'] ?? '') : String(v));
const point = (n: Node): Point => ({ x: num(n, 'x'), y: num(n, 'y') });

/** Read a file into plain nodes (size cap, no DOCTYPE/ENTITY). */
export function parseXmlDoc(xml: string, maxBytes: number): Node {
  if (xml.length > maxBytes) throw new CourseXmlError('file too large');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new CourseXmlError('DOCTYPE/ENTITY declarations are not allowed');
  const parser = new XMLParser({
    ignoreAttributes: false, attributeNamePrefix: '@_', parseAttributeValue: false, parseTagValue: false,
    trimValues: false, processEntities: true, htmlEntities: false, allowBooleanAttributes: false,
  });
  try { return parser.parse(xml, true) as Node; } catch (e) { throw new CourseXmlError('not well-formed XML: ' + (e as Error).message); }
}

/** Parse and validate. Throws CourseXmlError with a readable message. */
export function courseFromXml(xml: string): Course {
  return courseFromNode(parseXmlDoc(xml, MAX_COURSE_XML_BYTES)['course'] as Node | undefined);
}

function songRef(s: string): string {
  if (!/^(user|pack):[A-Za-z0-9._/-]{1,140}$/.test(s)) throw new CourseXmlError('bad song reference');
  return s;
}

export function courseFromNode(root: Node | undefined, shared?: SharedAssets): Course {
  if (!root || typeof root !== 'object') throw new CourseXmlError('root element must be <course>');
  if (str(root, 'xmlns', COURSE_NS) !== COURSE_NS) throw new CourseXmlError('unknown namespace');
  const ver = num(root, 'formatVersion', undefined, 1, 1000);
  if (ver > COURSE_FORMAT_VERSION) throw new CourseXmlError('made by a newer editor (format ' + ver + ')');
  const mn = arr(root['meta'])[0]; if (!mn) throw new CourseXmlError('missing <meta>');
  const slot = mn['@_preferredSlot'] === undefined ? undefined : num(mn, 'preferredSlot', undefined, 0, 3) as 0 | 1 | 2 | 3;
  const an = arr(root['artwork'])[0] ?? {};
  const overrides: Record<string, string> = {};
  for (const o of arr(an['override'])) overrides[str(o, 'picture')] = str(o, 'asset');
  const holes: Hole[] = [];
  for (const hn of arr(arr(root['holes'])[0]?.['hole'])) {
    const width = num(hn, 'width', undefined, 1, MAX_DIM), height = num(hn, 'height', undefined, 1, MAX_DIM);
    const tn = arr(hn['terrain'])[0];
    const objects: HoleObject[] = arr(arr(hn['objects'])[0]?.['object']).map(o => {
      const obj: HoleObject = { asset: str(o, 'asset'), flags: num(o, 'flags', 0, 0, 0xffff), x: num(o, 'x'), y: num(o, 'y') };
      if (o['@_type'] !== undefined) obj.type = num(o, 'type', undefined, 0, 255);
      return obj;
    });
    const extraNodes = arr(hn['extra']);
    const h: Hole = {
      number: num(hn, 'number', undefined, 1, 18), name: str(hn, 'name', ''), notes: text(hn['notes']),
      par: num(hn, 'par', undefined, 1, 9), width, height, theme: str(hn, 'theme', 'game:theme/usa'),
      terrain: decodeTerrain(text(tn), width * height), objects,
      tee: point(arr(hn['tee'])[0] ?? {}),
      pins: arr(arr(hn['pins'])[0]?.['pin']).map(point),
      mounds: arr(arr(hn['mounds'])[0]?.['mound']).map(point),
      wind: { enabled: str(hn, 'wind', 'true') === 'true' },
    };
    if (hn['@_music'] !== undefined) h.music = courseIdx(str(hn, 'music'), 'hole music');
    if (hn['@_song'] !== undefined) h.song = songRef(str(hn, 'song'));
    if (hn['@_yardage'] !== undefined) h.yardage = num(hn, 'yardage', undefined, 1, 999);
    if (extraNodes.length) { h.extra = {}; for (const e of extraNodes) h.extra[str(e, 'key')] = str(e, 'value'); }
    holes.push(h);
  }
  if (holes.length !== 18) throw new CourseXmlError('a course needs 18 holes, found ' + holes.length);
  holes.forEach((h, i) => { if (h.number !== i + 1) throw new CourseXmlError('holes must be numbered 1..18 in order'); });
  let themes: CourseThemes | undefined;
  const tn2 = arr(root['themes'])[0];
  if (tn2) {
    themes = {};
    const mu = tn2['@_music'];
    if (mu !== undefined) themes.music = mu === 'holes' || mu === 'custom' ? mu : courseIdx(String(mu), 'music');
    if (tn2['@_song'] !== undefined) themes.song = songRef(str(tn2, 'song'));
    for (const k of ['voice', 'clubhouse'] as const) if (tn2['@_' + k] !== undefined) themes[k] = courseIdx(str(tn2, k), k);
    if (tn2['@_scorecard'] !== undefined) themes.scorecard = tn2['@_scorecard'] === 'slot' ? 'slot' : courseIdx(str(tn2, 'scorecard'), 'scorecard');
  }
  const assets = arr(root['assets'])[0] ?? {};
  const assetHashes: Record<string, string> = {};
  for (const r of arr(assets['ref'])) assetHashes[str(r, 'id')] = checkHash(str(r, 'sha256'));
  const embeddedAssets: EmbeddedAsset[] = arr(assets['embedded']).map(e => {
    const r = { id: str(e, 'id'), sha256: checkHash(str(e, 'sha256')) };
    if (str(e, 'shared', 'false') !== 'true') return { ...r, xml: text(e) };
    const xml = shared?.get(sharedKey(r));
    if (xml === undefined) throw new CourseXmlError('the shared asset "' + r.id.slice(0, 60) + '" is not in this file');
    return { ...r, xml };
  });
  return {
    formatVersion: COURSE_FORMAT_VERSION,
    meta: { name: str(mn, 'name'), shortName: str(mn, 'shortName'), label: str(mn, 'label'), author: str(mn, 'author', ''),
      description: text(mn['description']), licence: str(mn, 'licence', ''), created: str(mn, 'created', ''),
      modified: str(mn, 'modified', ''), editorVersion: str(mn, 'editorVersion', ''), ...(slot !== undefined ? { preferredSlot: slot } : {}),
      ...(mn['@_strokeTitle'] !== undefined ? { strokeTitle: str(mn, 'strokeTitle') } : {}), ...(mn['@_matchTitle'] !== undefined ? { matchTitle: str(mn, 'matchTitle') } : {}) },
    artwork: { featuredHole: num(an, 'featuredHole', 1, 1, 18), cameraAngle: num(an, 'cameraAngle', 0, -8, 15), overrides, ...dither(an) },
    ...(themes ? { themes } : {}),
    holes, embeddedAssets, assetHashes,
  };
}
function dither(an: Node): { dither?: 'ordered' | 'none' } {
  const d = an['@_dither'];
  if (d === undefined) return {};
  if (d !== 'ordered' && d !== 'none') throw new CourseXmlError('bad dither');
  return { dither: d };
}
export function checkHash(h: string): string {
  if (!/^[0-9a-f]{64}$/.test(h)) throw new CourseXmlError('bad sha256');
  return h;
}
