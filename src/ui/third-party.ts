/**
 * "Third Party Content" window: the CC0 skies, objects and ground textures that ship with the editor (packs/), each with
 * its author, licence and source link, plus our own hole templates (./hole-templates.ts).
 */
import { h, announce } from './dom';
import type { Store } from './store';
import type { Ports } from './ports';
import type { AssetLibrary, ResolvedAsset } from '../core/library';
import type { P1Image } from '../core/rom/p1';
import { estimateObjectBudget } from '../core/library/budget';
import { courseTreeType, objectTypeInfo } from '../core/catalogue';
import { COURSE_KEYS } from '../core/bridge/hole-bridge';
import { resolveThemeRef, isThemeAsset } from '../core/themes-custom/model';
import { GROUND_NAMES } from '../core/themes-custom/ground';
import { pngBase64ToRgba, rgbaToCanvas } from '../assets-ui/image-io';
import { CompositeCommand, HolePatch, ReplaceHole } from './commands';
import { musicCard, musicItems, stopMusic, type MusicDeps } from './music';
import { HOLE_TEMPLATES, applyTemplate, drawTemplate, type HoleTemplate } from './hole-templates';
import type { TemplateWords } from './template';

export const CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';

export interface ThirdPartyDeps {
  store: Store;
  ports: Ports;
  library?: AssetLibrary;
  p1?: P1Image;
  words?: TemplateWords;
  /** songs: leave out to hide the music section */
  music?: MusicDeps;
  dialog: (title: string, body: HTMLElement[], buttons: [string, () => boolean | void, string?][]) => HTMLDialogElement;
  /** an object was picked: show it in the palette */
  picked: () => void;
  /** the hole was replaced */
  replaced: () => void;
}

const link = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

/** "by X · CC0-1.0 · source" for one item. */
export function creditLine(a: { author: string; licence: string; source?: string }): HTMLElement {
  return h('div', { class: 'small muted' }, 'by ' + a.author + ' · ', a.licence === 'CC0-1.0' ? link(CC0_URL, 'CC0') : a.licence, a.source ? [' · ', link(a.source, 'source')] : null);
}

export function openThirdParty(d: ThirdPartyDeps): void {
  const { store, ports } = d;
  const c = store.course, hi = store.holeIndex;
  if (!c) return;
  const items = (d.library?.enabledAssets() ?? []).filter(r => r.bundled);
  const skies = items.filter(r => isThemeAsset(r.asset)), objects = items.filter(r => r.asset.kind === 'object'), textures = items.filter(r => r.asset.kind === 'terrain');
  const songs = d.music ? musicItems(d.library).filter(r => r.bundled) : [];
  const picture = (r: ResolvedAsset): HTMLElement => {
    try { const cv = rgbaToCanvas(pngBase64ToRgba(r.asset.frames[0]!.png)); cv.setAttribute('aria-hidden', 'true'); return cv; } catch { return h('span', {}, '?'); }
  };
  const none = (what: string) => h('p', { class: 'muted small' }, d.library ? 'The ' + what + ' pack is turned off: turn it on under File → Asset library….' : 'Load your turfmast.zip to use these.');

  /** picture tiles an export needs for this object, all sizes of the 3D view included */
  const tiles = (r: ResolvedAsset) => {
    try { return d.p1 ? h('div', { class: 'small muted' }, 'up to ' + estimateObjectBudget(r.asset, d.p1).totalTiles + ' tiles') : null; } catch { return null; }
  };

  const sky = (r: ResolvedAsset) => h('div', { class: 'tp-card tp-sky', 'data-ref': r.ref }, picture(r), h('strong', {}, r.asset.name), creditLine(r.asset),
    isThemeAsset(r.asset) && r.asset.behaviour.ground ? h('div', { class: 'small' }, 'Ground: ' + GROUND_NAMES[r.asset.behaviour.ground].toLowerCase()) : null,
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'small', onclick: () => { store.exec(new HolePatch('Theme', hi, c, { theme: r.ref })); announce('"' + r.asset.name + '" is now the sky of hole ' + (hi + 1) + '.'); } }, 'Use on hole ' + (hi + 1)),
      h('button', { type: 'button', class: 'small', onclick: () => { store.exec(new CompositeCommand('Theme on all holes', c.holes.map((_, i) => new HolePatch('Theme', i, c, { theme: r.ref })))); announce('"' + r.asset.name + '" is now the sky of every hole.'); } }, 'All holes')));
  const object = (r: ResolvedAsset) => h('div', { class: 'tp-card tp-object', 'data-ref': r.ref }, h('div', { class: 'tp-pic' }, picture(r)), h('strong', {}, r.asset.name), creditLine(r.asset), tiles(r),
    h('button', { type: 'button', class: 'small', onclick: () => {
      const item = ports.catalogue.byId(r.ref); if (!item) return;
      store.objectBrush = item; store.setTool('object'); dlg.close(); dlg.remove(); d.picked(); announce('"' + r.asset.name + '" is ready: click the map to place it.');
    } }, 'Place on the map'));

  const texture = (r: ResolvedAsset) => h('div', { class: 'tp-card tp-texture', 'data-ref': r.ref }, h('div', { class: 'tp-pic' }, picture(r)), h('strong', {}, r.asset.name), creditLine(r.asset),
    h('div', { class: 'small muted' }, r.asset.behaviour.kind === 'surface' && r.asset.behaviour.surface === 5 ? 'plays as out of bounds' : 'plays as water'),
    h('button', { type: 'button', class: 'small', onclick: () => {
      const item = ports.catalogue.byId(r.ref); if (!item) return;
      store.brush = item; store.setTool('paint'); dlg.close(); dlg.remove(); d.picked(); announce('"' + r.asset.name + '" is ready: paint with it on the map.');
    } }, 'Paint with it'));

  const ready = !!(d.p1 && d.words && ports.surfacePainter?.get());
  const use = (t: HoleTemplate) => {
    const painter = ports.surfacePainter?.get(); if (!painter || !d.p1 || !d.words) return;
    const old = c.holes[hi]!;
    const base = resolveThemeRef(old.theme, ref => d.library?.resolve(ref), 0).base, type = courseTreeType(d.p1, base);
    const tree = { asset: 'game:' + COURSE_KEYS[base]! + '/obj/' + type.toString(16), type, flags: objectTypeInfo(type).defaultFlags };
    const hole = applyTemplate(store.freshHole(old.number, t.width, t.height), t, d.words, painter, tree);
    store.exec(new ReplaceHole('Hole template', hi, c, { ...hole, theme: old.theme, wind: { ...old.wind }, ...(old.music !== undefined ? { music: old.music } : {}), ...(old.song ? { song: old.song } : {}) }));
    dlg.close(); dlg.remove(); d.replaced(); announce('Hole ' + (hi + 1) + ' is now "' + t.name + '". Undo brings the old hole back.');
  };
  const template = (t: HoleTemplate) => {
    const cv = h('canvas', { width: '150', height: '190', role: 'img', 'aria-label': 'Sketch of ' + t.name }) as HTMLCanvasElement;
    const g = cv.getContext('2d'); if (g) drawTemplate(g, t, 150 * 190 / 150);
    return h('div', { class: 'tp-card tp-template', 'data-template': t.id }, cv, h('strong', {}, t.name + ' · par ' + t.par), h('div', { class: 'small muted' }, t.idea),
      h('button', { type: 'button', class: 'small', disabled: !ready, title: ready ? '' : 'Needs your turfmast.zip and the automatic edges data', onclick: () => use(t) }, 'Replace hole ' + (hi + 1)));
  };

  const dlg = d.dialog('Third Party Content', [
    h('p', { class: 'small' }, 'Skies, objects, ground textures and music, nearly all made by other artists, who released them under ', link(CC0_URL, 'CC0 1.0'), ' (public domain dedication): you may use and share them freely. Credit is not required, but we name every author. The few by Turf Maker are our own work under the same terms. The pictures were cropped, scaled and reduced to the game\'s colours for Turf Maker, and the music was arranged for the game\'s sound chip; the authors do not endorse it.'),
    h('div', { class: 'tp-body' },
      h('h3', {}, 'Skies'), h('p', { class: 'small muted' }, 'A sky uses up to 192 of the roughly 850 free picture tiles of an export, so an export holds for example four different skies, or two skies and about five typical objects.'),
      skies.length ? h('div', { class: 'tp-grid wide' }, skies.map(sky)) : none('skies'),
      h('h3', {}, 'Objects'), objects.length ? h('div', {}, h('p', { class: 'small muted' }, 'Each different object needs tiles from the same free space as the skies, because the game also stores it in several sizes for the 3D view. Placing the same object again costs nothing. The export says when the space is full.'), h('div', { class: 'tp-grid' }, objects.map(object))) : none('objects'),
      textures.length ? [h('h3', {}, 'Ground textures'), h('p', { class: 'small muted' }, 'Seen on the overhead map and during ball flight. The view behind the golfer keeps the standard look of the surface. Each is made for the ground it is named after: snow, or moonlit snow.'), h('div', { class: 'tp-grid' }, textures.map(texture))] : null,
      songs.length ? [h('h3', {}, 'Music'), h('p', { class: 'small muted' }, 'Songs for the game\'s own sound chip. To import your own MIDI file: File → Music…'), h('div', { class: 'tp-grid wide' }, songs.map(r => musicCard(d.music!, r)))] : null,
      h('h3', {}, 'Hole templates'), h('p', { class: 'small muted' }, 'Original layouts by the Turf Maker project (MIT licence), built on classic golf design ideas. A template replaces everything on hole ' + (hi + 1) + ' except its theme, wind and music; one Undo brings the old hole back.'),
      h('div', { class: 'tp-grid' }, HOLE_TEMPLATES.map(template))),
  ], [['Close', () => {}]]);
  dlg.classList.add('third-party');
  dlg.addEventListener('close', stopMusic);
}
