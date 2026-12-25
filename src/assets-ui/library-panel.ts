/**
 * Asset library panel: the user's own assets and the pack registry. Mount inside any container,
 * or open as a dialog with openAssetLibrary().
 */
import type { P1Image } from '../core/rom/p1';
import type { AssetLibrary, ResolvedAsset } from '../core/library';
import { LibraryError, loadPackFromUrl } from '../core/library';
import { h, download, pickFile, fileSafe } from './dom';
import { openAssetEditor } from './editor-dialog';
import { ThumbnailCache } from './catalogue';
import { injectAssetStyles } from './styles';

export interface LibraryPanelOptions { library: AssetLibrary; p1?: P1Image }
export interface LibraryPanelHandle { element: HTMLElement; refresh(): void; destroy(): void }

const KIND_LABEL: Record<string, string> = { object: 'Object', terrain: 'Terrain', backdrop: 'Theme (sky)', artwork: 'Artwork', emblem: 'Emblem', music: 'Music' };

export function mountAssetLibrary(container: HTMLElement, o: LibraryPanelOptions): LibraryPanelHandle {
  injectAssetStyles();
  const lib = o.library;
  const thumbs = new ThumbnailCache();
  const status = h('div', { class: 'status', role: 'status', 'aria-live': 'polite' });
  const say = (msg: string, error = false) => { status.textContent = msg; status.className = 'status' + (error ? ' error' : ''); };
  const selected = new Set<string>();
  const assetsBody = h('tbody');
  const packsBody = h('tbody');
  const exportSelBtn = h('button', { type: 'button', onclick: () => exportSelected() }, 'Export selected as pack…');

  const readFile = async (accept: string) => { const f = await pickFile(accept); return f ? { name: f.name, text: await f.text() } : undefined; };
  const guarded = async (fn: () => Promise<string | void>) => {
    try { const m = await fn(); if (m) say(m); }
    catch (e) { say(e instanceof LibraryError ? e.message : 'Something went wrong: ' + (e as Error).message, true); }
  };

  const el = h('div', { class: 'ntm-lib ntm-assets' },
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'primary', onclick: () => void openAssetEditor({ library: lib, ...(o.p1 ? { p1: o.p1 } : {}) }).then(r => r && say('Saved “' + r.asset.name + '”.')) }, 'New object…'),
      h('button', { type: 'button', onclick: () => void openAssetEditor({ library: lib, kind: 'terrain', ...(o.p1 ? { p1: o.p1 } : {}) }).then(r => r && say('Saved “' + r.asset.name + '”.')) }, 'New terrain texture…'),
      h('button', { type: 'button', onclick: () => guarded(async () => {
        const f = await readFile('.xml,.ntmassets.xml,application/xml'); if (!f) return;
        const r = await lib.importAssetsXml(f.text);
        return 'Imported ' + r.added.length + ' asset(s)' + (r.skipped.length ? ', ' + r.skipped.length + ' already present' : '')
          + (Object.keys(r.renamed).length ? '; renamed ' + Object.entries(r.renamed).map(([a, b]) => a + ' → ' + b).join(', ') : '') + '.';
      }) }, 'Import assets…'),
      exportSelBtn),
    h('h3', {}, 'My assets'),
    h('table', { 'aria-label': 'My assets' }, h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Picture'), h('th', {}, 'Name'), h('th', {}, 'Type'), h('th', {}, 'Licence'), h('th', {}, ''))), assetsBody),
    h('h3', {}, 'Asset packs'),
    h('div', { class: 'row' },
      h('button', { type: 'button', onclick: () => guarded(async () => {
        const f = await readFile('.xml,.ntmassets.xml,application/xml'); if (!f) return;
        const r = await lib.addPackXml(f.text);
        if (r.unchanged) return 'That pack is already installed.';
        return (r.replaced ? 'Updated' : 'Added') + ' pack “' + r.record.pack.name + '”' + (r.renamedFrom ? ' as ' + r.record.id + ' (a different pack named ' + r.renamedFrom + ' is installed)' : '') + '.';
      }) }, 'Add pack…'),
      h('button', { type: 'button', disabled: !lib.settings.allowPackUrls, title: 'Turned off: the editor makes no network requests. Download the pack file and use “Add pack…”.', onclick: () => guarded(async () => {
        const url = prompt('Pack URL (https://…)'); if (!url) return;
        const r = await loadPackFromUrl(lib, url); return 'Added pack “' + r.record.pack.name + '”.';
      }) }, 'Add pack from URL…')),
    h('table', { 'aria-label': 'Asset packs' }, h('thead', {}, h('tr', {}, h('th', {}, 'On'), h('th', {}, 'Pack'), h('th', {}, 'Version'), h('th', {}, 'Assets'), h('th', {}, 'Licence'), h('th', {}, 'Signature'), h('th', {}, ''))), packsBody),
    h('p', { class: 'small' }, 'Assets are stored only in this browser. Courses that use them can embed them or reference them by id; share packs as .ntmassets.xml files. Loading packs from a URL is turned off in this build.'),
    status);

  function render(): void {
    assetsBody.replaceChildren();
    const recs = lib.assets();
    for (const id of [...selected]) if (!lib.asset(id)) selected.delete(id);
    if (!recs.length) assetsBody.append(h('tr', {}, h('td', { colspan: 6, class: 'small' }, 'No assets yet. Create one with “New object…” or import a .ntmassets.xml file.')));
    for (const r of recs) {
      const ra: ResolvedAsset = { ref: 'user:' + r.id, asset: r.asset, source: 'custom' };
      const c = thumbs.get(ra, r.asset.pieces?.['fill'] ?? 0);
      const cb = h('input', { type: 'checkbox', 'aria-label': 'Select ' + r.asset.name, checked: selected.has(r.id), onchange: () => { if (cb.checked) selected.add(r.id); else selected.delete(r.id); exportSelBtn.disabled = !selected.size; } });
      assetsBody.append(h('tr', { 'data-asset': r.id },
        h('td', {}, cb), h('td', {}, c ? cloneCanvas(c) : ''), h('td', {}, r.asset.name || r.id, h('div', { class: 'small' }, r.id)),
        h('td', {}, KIND_LABEL[r.asset.kind] ?? r.asset.kind), h('td', {}, r.asset.licence),
        h('td', {}, h('div', { class: 'row' },
          r.asset.kind === 'music' ? h('span', { class: 'small' }, 'Edit under File → Music…') : h('button', { type: 'button', onclick: () => r.asset.kind === 'backdrop'
            // custom themes have their own editor (src/themes-ui)
            ? void import('../themes-ui/editor').then(m => m.openThemeEditor({ library: lib, edit: r, ...(o.p1 ? { p1: o.p1 } : {}) })).then(x => x && say('Saved “' + x.asset.name + '”.'))
            : void openAssetEditor({ library: lib, edit: r, ...(o.p1 ? { p1: o.p1 } : {}) }).then(x => x && say('Saved “' + x.asset.name + '”.')) }, 'Edit'),
          h('button', { type: 'button', onclick: () => download(fileSafe(r.asset.name || r.id) + '.ntmassets.xml', lib.exportAssetsXml([r.id])) }, 'Export'),
          h('button', { type: 'button', class: 'danger', onclick: () => { if (confirm('Delete “' + (r.asset.name || r.id) + '”? Courses that use it will show a placeholder.')) void lib.remove(r.id); } }, 'Delete')))));
    }
    exportSelBtn.disabled = !selected.size;
    packsBody.replaceChildren();
    const packs = lib.packs();
    if (!packs.length) packsBody.append(h('tr', {}, h('td', { colspan: 7, class: 'small' }, 'No packs installed.')));
    for (const p of packs) {
      const tog = h('input', { type: 'checkbox', checked: p.enabled, 'aria-label': 'Use pack ' + p.pack.name, onchange: () => void lib.setPackEnabled(p.id, tog.checked) });
      packsBody.append(h('tr', { 'data-pack': p.id },
        h('td', {}, tog), h('td', {}, p.pack.name || p.id, p.bundled ? h('span', { class: 'badge' }, ' bundled') : '', h('div', { class: 'small' }, p.id + (p.pack.author ? ' · ' + p.pack.author : ''))),
        h('td', {}, p.pack.version), h('td', {}, String(p.pack.assets.length)), h('td', {}, p.pack.licence),
        h('td', {}, h('span', { class: 'badge ' + p.status }, p.status)),
        h('td', {}, h('div', { class: 'row' },
          h('button', { type: 'button', onclick: () => download(fileSafe(p.id) + '.ntmassets.xml', lib.exportPackXml(p.id)) }, 'Export'),
          h('button', { type: 'button', onclick: () => guarded(async () => { const r = await lib.importAssets(p.pack.assets); return 'Copied ' + r.added.length + ' asset(s) into My assets.'; }) }, 'Copy to my assets'),
          h('button', { type: 'button', class: 'danger', onclick: () => { if (confirm('Remove pack “' + (p.pack.name || p.id) + '”?')) void lib.removePack(p.id); } }, 'Remove')))));
    }
  }

  function exportSelected(): void {
    if (!selected.size) return;
    const name = prompt('Pack name', 'My assets'); if (name === null) return;
    const id = (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'my-assets').slice(0, 48);
    const first = lib.asset([...selected][0]!);
    download(fileSafe(id) + '.ntmassets.xml', lib.exportAssetsXml([...selected], { id, name, version: '1', author: first?.asset.author ?? '', licence: first?.asset.licence ?? '' }));
    say('Exported ' + selected.size + ' asset(s) as “' + name + '”.');
  }

  const off = lib.onChange(render);
  render();
  container.append(el);
  return { element: el, refresh: render, destroy: () => { off(); el.remove(); } };
}

function cloneCanvas(c: HTMLCanvasElement): HTMLCanvasElement {
  const d = document.createElement('canvas'); d.width = c.width; d.height = c.height;
  d.getContext('2d')!.drawImage(c, 0, 0);
  return d;
}

/** Library as a modal dialog. */
export function openAssetLibrary(o: LibraryPanelOptions): Promise<void> {
  injectAssetStyles();
  return new Promise(resolve => {
    const dlg = h('dialog', { class: 'ntm-assets', 'aria-label': 'Asset library' });
    const close = () => { handle.destroy(); dlg.close(); dlg.remove(); resolve(); };
    dlg.append(h('header', {}, h('h2', {}, 'Asset library'), h('button', { type: 'button', 'aria-label': 'Close', onclick: close }, '✕')));
    const handle = mountAssetLibrary(dlg, o);
    dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
  });
}
