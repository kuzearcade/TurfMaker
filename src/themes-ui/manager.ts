/**
 * Theme manager: every theme the editor can put on a hole (the four game themes from the user's
 * ROM plus custom themes from the library and enabled packs), with previews, New / Import /
 * Export / Edit / Duplicate (settings only) / Delete, and Apply to the current hole or the whole course.
 */
import type { P1Image } from '../core/rom/p1';
import type { AssetLibrary } from '../core/library';
import { LibraryError } from '../core/library';
import { h, download, pickFile } from '../assets-ui/dom';
import { blobToRgba, rgbaToCanvas, pngBase64ToRgba } from '../assets-ui/image-io';
import { injectAssetStyles } from '../assets-ui/styles';
import { themesFromXml, themeToXml, prepareThemeAsset, renderBand } from '../core/themes-custom';
import { listThemes, duplicateDraft, defaultDraft, themeDescription, themeFileName, type ThemeEntry, type GameThemeInfo } from './model';
import { openThemeEditor } from './editor';
import { injectThemeStyles } from './styles';

export interface ThemeManagerOptions {
  library?: AssetLibrary;
  p1?: P1Image;
  /** game themes (catalogue items of group 'theme' with game: ids) and their thumbnails */
  gameThemes: (GameThemeInfo & { thumbnail?: () => CanvasImageSource | undefined })[];
  /** theme of the hole being edited (highlighted) */
  current?: string;
  /** holes of the open course using a theme ref (shown, and asked about before deleting) */
  usage?: (ref: string) => number;
  /** apply a theme; scope 'hole' = the hole being edited, 'course' = every hole */
  onApply?: (ref: string, scope: 'hole' | 'course') => void;
}

export interface ThemeManagerHandle { element: HTMLElement; refresh(): void; destroy(): void }

export function mountThemeManager(container: HTMLElement, o: ThemeManagerOptions): ThemeManagerHandle {
  injectAssetStyles(); injectThemeStyles();
  const lib = o.library;
  const list = h('div', { class: 'theme-list', role: 'list', 'aria-label': 'Themes' });
  const status = h('div', { class: 'status', role: 'status', 'aria-live': 'polite', 'data-testid': 'theme-status' });
  const say = (m: string, err = false) => { status.textContent = m; status.className = 'status' + (err ? ' error' : ''); };
  const guarded = async (fn: () => Promise<string | void>) => {
    try { const m = await fn(); if (m) say(m); } catch (e) { say(e instanceof LibraryError ? e.message : 'Something went wrong: ' + (e as Error).message, true); }
  };
  const thumbCache = new Map<string, HTMLCanvasElement>();
  const thumb = (e: ThemeEntry): HTMLCanvasElement => {
    const key = e.ref + '#' + (e.asset?.frames[0]?.png.length ?? 0) + ':' + (e.asset?.frames[0]?.png.slice(-16) ?? '') + (e.asset ? JSON.stringify(e.asset.behaviour) + e.asset.dither : '');
    let c = thumbCache.get(key);
    if (!c) {
      c = document.createElement('canvas'); c.width = 512; c.height = 96;
      try {
        if (e.asset) rgbaToCanvas(renderBand(prepareThemeAsset(e.asset), o.p1), c);
        else { const g = o.gameThemes.find(x => x.ref === e.ref)?.thumbnail?.(); if (g) c.getContext('2d')!.drawImage(g, 0, 0, 512, 96); }
      } catch { /* left blank */ }
      thumbCache.set(key, c);
    }
    const d = document.createElement('canvas'); d.width = 512; d.height = 96; d.getContext('2d')!.drawImage(c, 0, 0);
    return d;
  };

  const toolbar = h('div', { class: 'row', style: 'padding: 10px 14px 0' },
    h('button', { type: 'button', class: 'primary', 'data-testid': 'theme-new', disabled: !lib, onclick: () => void edit({ draft: defaultDraft(0) }) }, 'New theme…'),
    h('button', { type: 'button', 'data-testid': 'theme-import', disabled: !lib, onclick: () => guarded(importThemes) }, 'Import theme…'),
    h('button', { type: 'button', 'data-testid': 'theme-import-picture', disabled: !lib, onclick: () => guarded(async () => {
      const f = await pickFile('image/*'); if (!f) return;
      await edit({ picture: await blobToRgba(f), draft: { ...defaultDraft(0), name: f.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'My theme' } });
    }) }, 'New theme from a picture…'));

  async function edit(x: Omit<Parameters<typeof openThemeEditor>[0], 'library' | 'p1'>) {
    if (!lib) return;
    const r = await openThemeEditor({ library: lib, ...(o.p1 ? { p1: o.p1 } : {}), ...x });
    if (r) say('Saved theme “' + r.asset.name + '”.');
  }
  async function importThemes(): Promise<string | void> {
    if (!lib) return;
    const f = await pickFile('.xml,.ntmtheme.xml,.ntmassets.xml,application/xml'); if (!f) return;
    let themes;
    try { themes = themesFromXml(await f.text()); } catch (e) { throw new LibraryError('Could not read the theme file: ' + (e as Error).message); }
    const r = await lib.importAssets(themes);
    return 'Imported ' + r.added.length + ' theme(s)' + (r.skipped.length ? ', ' + r.skipped.length + ' already present' : '')
      + (Object.keys(r.renamed).length ? '; renamed ' + Object.entries(r.renamed).map(([a, b]) => a + ' → ' + b).join(', ') : '') + '.';
  }

  function render(): void {
    const entries = listThemes(lib, o.gameThemes);
    list.replaceChildren();
    let thirdParty = false;
    for (const e of entries) {
      if (e.thirdParty && !thirdParty) { thirdParty = true; list.append(h('h3', {}, 'Third Party Content')); }
      const used = o.usage?.(e.ref) ?? 0;
      const actions: HTMLElement[] = [];
      if (o.onApply) {
        actions.push(h('button', { type: 'button', class: 'primary', 'data-testid': 'theme-apply-hole', onclick: () => { o.onApply!(e.ref, 'hole'); say('“' + e.name + '” is now this hole\'s theme.'); render(); } }, 'Use on this hole'));
        actions.push(h('button', { type: 'button', 'data-testid': 'theme-apply-course', onclick: () => { o.onApply!(e.ref, 'course'); say('“' + e.name + '” is now the theme of every hole.'); render(); } }, 'Use on all holes'));
      }
      if (lib) actions.push(h('button', { type: 'button', 'data-testid': 'theme-duplicate', title: e.source === 'game' ? 'A new theme with this course as its base (load your own picture; game pictures are not copied)' : 'A copy of the settings and picture',
        onclick: () => void edit(e.source === 'game' ? { draft: duplicateDraft(e) } : { draft: duplicateDraft(e), ...(e.asset ? { picture: pngBase64ToRgba(e.asset.frames[0]!.png) } : {}) }) }, e.source === 'game' ? 'New theme on this base…' : 'Duplicate…'));
      if (e.asset) actions.push(h('button', { type: 'button', 'data-testid': 'theme-export', onclick: () => { download(themeFileName(e.name), themeToXml({ ...e.asset!, id: e.id ?? e.asset!.id })); say('Exported “' + e.name + '”.'); } }, 'Export'));
      if (e.source === 'custom' && lib && e.id) {
        const rec = lib.asset(e.id);
        actions.push(h('button', { type: 'button', 'data-testid': 'theme-edit', onclick: () => void edit(rec ? { edit: rec } : {}) }, 'Edit…'));
        actions.push(h('button', { type: 'button', class: 'danger', 'data-testid': 'theme-delete', onclick: () => {
          const msg = 'Delete the theme “' + e.name + '”?' + (used ? ' ' + used + ' hole(s) of this course use it; they keep the reference and show it as missing until you pick another theme or import it again.' : '');
          if (confirm(msg)) void guarded(async () => { await lib.remove(e.id!); return 'Deleted “' + e.name + '”.'; });
        } }, 'Delete'));
      }
      list.append(h('div', { class: 'theme-row' + (o.current === e.ref ? ' current' : ''), role: 'listitem', 'data-theme': e.ref },
        thumb(e),
        h('div', {}, h('div', { class: 'name' }, e.name), h('div', { class: 'small' }, themeDescription(e), e.thirdParty && e.asset?.source ? h('span', {}, ' ', h('a', { href: e.asset.source, target: '_blank', rel: 'noopener noreferrer' }, 'Source')) : null), used ? h('div', { class: 'small' }, 'Used by ' + used + ' hole(s) of this course') : null),
        h('div', { class: 'actions' }, ...actions)));
    }
    if (!lib) list.append(h('p', { class: 'small' }, 'Custom themes need your ROM loaded (they are kept in this browser\'s asset library).'));
  }

  const el = h('div', { class: 'ntm-lib' }, toolbar, list,
    h('p', { class: 'small', style: 'padding: 0 14px' }, 'A theme is the sky and horizon band of the round screen plus the scenery of its base course. Custom themes travel inside saved courses (when “Embed my assets” is on), in .ntmtheme.xml files and in asset packs; the export writes them into the ROM (sprite tiles, palettes and a small patch).'),
    status);
  const off = lib?.onChange(render);
  render();
  container.append(el);
  return { element: el, refresh: render, destroy: () => { off?.(); el.remove(); } };
}

/** Theme manager as a modal dialog. */
export function openThemeManager(o: ThemeManagerOptions): Promise<void> {
  injectAssetStyles(); injectThemeStyles();
  return new Promise(resolve => {
    const dlg = h('dialog', { class: 'ntm-assets ntm-themes', 'aria-label': 'Theme manager' });
    const close = () => { handle.destroy(); dlg.close(); dlg.remove(); resolve(); };
    dlg.append(h('header', {}, h('h2', {}, 'Themes (sky, horizon and scenery)'), h('button', { type: 'button', 'aria-label': 'Close', onclick: close }, '✕')));
    const handle = mountThemeManager(dlg, o);
    dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
  });
}
