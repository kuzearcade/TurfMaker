/** .ntmassets.xml reader/writer (asset packs). Deterministic output. */
import { XMLParser } from 'fast-xml-parser';
import { ASSET_FORMAT_VERSION, type AssetPack, type UserAsset, type AssetBehaviour, type AssetKind } from '../model/asset';
import { esc } from './course-xml';
import { isPatchId } from '../music/voices';
import type { PartSetting } from '../music/arrange';
import { MAX_MIDI_BYTES } from '../music/midi';

export const ASSETS_NS = 'https://turfmaker.invalid/ns/assets/1';
export const MAX_ASSET_XML_BYTES = 32 * 1024 * 1024;
const a = (k: string, v: string | number) => ' ' + k + '="' + esc(String(v)) + '"';

export function assetToXml(x: UserAsset, indent = ''): string {
  const L: string[] = [];
  const b = x.behaviour;
  L.push(indent + '<asset' + a('id', x.id) + a('name', x.name) + a('author', x.author) + a('licence', x.licence)
    + (x.source ? a('source', x.source) : '') + a('kind', x.kind) + a('dither', x.dither) + (x.transparent ? a('transparent', x.transparent) : '') + '>');
  L.push(indent + '  <behaviour' + a('kind', b.kind)
    + ('gameType' in b ? a('gameType', b.gameType) : '') + ('surface' in b ? a('surface', b.surface) : '')
    + (b.kind === 'theme' ? a('base', b.base) + (b.music !== undefined ? a('music', b.music) : '') + (b.palettes !== undefined ? a('palettes', b.palettes) : '') + (b.ground !== undefined ? a('ground', b.ground) : '') : '')
    + (b.kind === 'music' ? (b.loop === false ? a('loop', 'no') : '') + (b.tempo !== undefined ? a('tempo', b.tempo) : '') : '') + '/>');
  if (b.kind === 'music') {
    for (const p of b.parts ?? []) L.push(indent + '  <part' + a('index', p.part) + (p.patch ? a('instrument', p.patch) : '') + (p.volume !== undefined ? a('volume', p.volume) : '') + (p.octave ? a('octave', p.octave) : '') + '/>');
    L.push(indent + '  <midi>' + (x.midi ?? '') + '</midi>');
  }
  L.push(indent + '  <anchor' + a('x', x.anchor.x) + a('y', x.anchor.y) + '/>');
  if (x.collision) L.push(indent + '  <collision' + a('x', x.collision.x) + a('y', x.collision.y) + a('w', x.collision.w) + a('h', x.collision.h) + '/>');
  for (const f of x.frames) L.push(indent + '  <frame' + a('duration', f.durationFrames) + '>' + f.png + '</frame>');
  if (x.pieces) for (const k of Object.keys(x.pieces).sort()) L.push(indent + '  <piece' + a('name', k) + a('frame', x.pieces[k]!) + '/>');
  L.push(indent + '</asset>');
  return L.join('\n');
}

export function packToXml(p: AssetPack): string {
  const L = ['<?xml version="1.0" encoding="UTF-8"?>',
    '<assetPack' + a('xmlns', ASSETS_NS) + a('formatVersion', ASSET_FORMAT_VERSION) + a('id', p.id) + a('name', p.name)
    + a('version', p.version) + a('author', p.author) + a('licence', p.licence) + '>',
    '  <description>' + esc(p.description) + '</description>'];
  for (const x of p.assets) L.push(assetToXml(x, '  '));
  L.push('</assetPack>');
  return L.join('\n') + '\n';
}

export class AssetXmlError extends Error {}
type Node = Record<string, unknown>;
const arr = (v: unknown): Node[] => (v === undefined || v === '' ? [] : Array.isArray(v) ? v as Node[] : [v as Node]);
const text = (v: unknown): string => (v === undefined ? '' : typeof v === 'object' ? String((v as Node)['#text'] ?? '') : String(v));
function str(n: Node, k: string, def?: string): string {
  const v = n['@_' + k];
  if (v === undefined) { if (def !== undefined) return def; throw new AssetXmlError('missing attribute ' + k); }
  return String(v);
}
function num(n: Node, k: string, def?: number): number {
  const raw = n['@_' + k];
  if (raw === undefined) { if (def !== undefined) return def; throw new AssetXmlError('missing attribute ' + k); }
  const v = Number(raw);
  if (!Number.isInteger(v) || Math.abs(v) > 1_000_000) throw new AssetXmlError('bad number ' + k);
  return v;
}
const KINDS: AssetKind[] = ['object', 'terrain', 'backdrop', 'artwork', 'emblem', 'music'];

function parseAsset(n: Node): UserAsset {
  const kind = str(n, 'kind') as AssetKind;
  if (!KINDS.includes(kind)) throw new AssetXmlError('unknown asset kind ' + kind);
  const bn = arr(n['behaviour'])[0] ?? {};
  const bk = str(bn, 'kind');
  let behaviour: AssetBehaviour;
  if (bk === 'obstacle' || bk === 'decoration') behaviour = { kind: bk, gameType: num(bn, 'gameType') };
  else if (bk === 'surface') behaviour = { kind: 'surface', surface: num(bn, 'surface') };
  else if (bk === 'picture') behaviour = { kind: 'picture' };
  else if (bk === 'theme') {
    const base = num(bn, 'base');
    if (base < 0 || base > 3) throw new AssetXmlError('theme base must be a course 0-3');
    behaviour = { kind: 'theme', base };
    if (bn['@_music'] !== undefined) { const m = num(bn, 'music'); if (m < 0 || m > 3) throw new AssetXmlError('theme music must be a course 0-3'); behaviour.music = m; }
    if (bn['@_palettes'] !== undefined) { const p = num(bn, 'palettes'); if (p < 1 || p > 4) throw new AssetXmlError('theme palettes must be 1-4'); behaviour.palettes = p; }
    const ground = bn['@_ground']; if (ground === 'snow' || ground === 'desert' || ground === 'dry' || ground === 'moonlit') behaviour.ground = ground; // others: from a newer editor, shown as normal grass
  }
  else if (bk === 'music') {
    behaviour = { kind: 'music' };
    if (bn['@_loop'] === 'no') behaviour.loop = false;
    if (bn['@_tempo'] !== undefined) { const t = num(bn, 'tempo'); if (t < 25 || t > 400) throw new AssetXmlError('music tempo must be 25-400 percent'); behaviour.tempo = t; }
    const parts = arr(n['part']).map((p): PartSetting => {
      const patch = str(p, 'instrument', ''), volume = num(p, 'volume', 100), octave = num(p, 'octave', 0), part = num(p, 'index');
      if (part < 0 || volume < 0 || volume > 200 || octave < -4 || octave > 4) throw new AssetXmlError('bad music part');
      return { part, ...(patch === 'off' || isPatchId(patch) ? { patch } : {}), ...(volume !== 100 ? { volume } : {}), ...(octave ? { octave } : {}) }; // unknown instruments (newer editor): automatic
    });
    if (parts.length) behaviour.parts = parts;
  }
  else throw new AssetXmlError('unknown behaviour ' + bk);
  if ((kind === 'music') !== (bk === 'music')) throw new AssetXmlError('asset kind and behaviour do not match');
  const an = arr(n['anchor'])[0] ?? {};
  const cn = arr(n['collision'])[0];
  const frames = arr(n['frame']).map(f => {
    const png = text(f).trim();
    if (!/^[A-Za-z0-9+/=]+$/.test(png) || !png.startsWith('iVBORw0KGgo')) throw new AssetXmlError('frame is not base64 PNG');
    return { png, durationFrames: num(f, 'duration', 1) };
  });
  const midi = kind === 'music' ? text(arr(n['midi'])[0] ?? n['midi']).trim() : undefined;
  if (midi !== undefined && (!/^TVRoZ[A-Za-z0-9+/]+=*$/.test(midi) || midi.length > MAX_MIDI_BYTES * 4 / 3 + 4)) throw new AssetXmlError('music is not a base64 MIDI file, or too large');
  if (!frames.length && midi === undefined) throw new AssetXmlError('asset ' + str(n, 'id') + ' has no frames');
  const dither = str(n, 'dither', 'none') as UserAsset['dither'];
  if (!['none', 'ordered', 'floyd-steinberg'].includes(dither)) throw new AssetXmlError('bad dither');
  const out: UserAsset = {
    id: str(n, 'id'), name: str(n, 'name', ''), author: str(n, 'author', ''), licence: str(n, 'licence', ''), kind, behaviour,
    anchor: { x: num(an, 'x', 0), y: num(an, 'y', 0) }, dither, frames,
  };
  if (midi !== undefined) out.midi = midi;
  const src = n['@_source']; if (src !== undefined && /^https:\/\/[^\s"'<>]{1,300}$/.test(String(src))) out.source = String(src);
  const t = n['@_transparent']; if (t !== undefined) { if (!/^#[0-9a-fA-F]{6}$/.test(String(t))) throw new AssetXmlError('bad colour'); out.transparent = String(t); }
  if (cn) out.collision = { x: num(cn, 'x'), y: num(cn, 'y'), w: num(cn, 'w'), h: num(cn, 'h') };
  const pieces = arr(n['piece']);
  if (pieces.length) { out.pieces = {}; for (const p of pieces) out.pieces[str(p, 'name')] = num(p, 'frame'); }
  return out;
}

function parser() {
  return new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseAttributeValue: false, parseTagValue: false,
    trimValues: false, processEntities: true, htmlEntities: false });
}
function guard(xml: string) {
  if (xml.length > MAX_ASSET_XML_BYTES) throw new AssetXmlError('file too large');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new AssetXmlError('DOCTYPE/ENTITY declarations are not allowed');
}

export function packFromXml(xml: string): AssetPack {
  guard(xml);
  let doc: Node; try { doc = parser().parse(xml, true) as Node; } catch (e) { throw new AssetXmlError('not well-formed XML: ' + (e as Error).message); }
  const r = doc['assetPack'] as Node | undefined;
  if (!r) throw new AssetXmlError('root element must be <assetPack>');
  if (str(r, 'xmlns', ASSETS_NS) !== ASSETS_NS) throw new AssetXmlError('unknown namespace');
  const ver = num(r, 'formatVersion');
  if (ver > ASSET_FORMAT_VERSION) throw new AssetXmlError('made by a newer editor (format ' + ver + ')');
  const assets = arr(r['asset']).map(parseAsset);
  const ids = new Set<string>();
  for (const x of assets) { if (ids.has(x.id)) throw new AssetXmlError('duplicate asset id ' + x.id); ids.add(x.id); }
  return { formatVersion: ASSET_FORMAT_VERSION, id: str(r, 'id'), name: str(r, 'name', ''), version: str(r, 'version', '1'),
    author: str(r, 'author', ''), licence: str(r, 'licence', ''), description: text(r['description']), assets };
}

/** Parse a single <asset> element (as embedded in a course file). */
export function assetFromXml(xml: string): UserAsset {
  guard(xml);
  let doc: Node; try { doc = parser().parse(xml, true) as Node; } catch (e) { throw new AssetXmlError('not well-formed XML: ' + (e as Error).message); }
  const n = doc['asset'] as Node | undefined;
  if (!n) throw new AssetXmlError('expected <asset>');
  return parseAsset(n);
}
