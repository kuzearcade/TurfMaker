/**
 * Course artwork panel: live previews of every picture the export writes for a custom course
 * (generated from the holes), with featured hole / camera / dither controls and per-picture
 * replacement by the user's own PNG (stored in the course file as an embedded artwork asset).
 */
import { h, replace, announce } from './dom';
import type { Store } from './store';
import type { RomSet } from '../core/rom/romset';
import { MetaPatch } from './commands';
import { previewArtwork, pictureLabel, type ArtworkPreview } from './artwork-preview';
import { assetToXml } from '../core/xml/asset-xml';
import type { UserAsset } from '../core/model/asset';
import type { Course } from '../core/model/course';
import { sha256Hex } from '../core/rom/validate';
import { pickFile } from './files';

const SLOTS = ['USA', 'Germany', 'Japan', 'Australia'];
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function toCanvas(img: { width: number; height: number; data: Uint8ClampedArray }, scale: number): HTMLCanvasElement {
  const cv = h('canvas', { width: img.width, height: img.height, class: 'art-canvas' }) as HTMLCanvasElement;
  cv.style.width = img.width * scale + 'px'; cv.style.height = img.height * scale + 'px';
  cv.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return cv;
}

function b64(bytes: Uint8Array): string {
  let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function openArtworkPanel(o: { store: Store; rom: RomSet }): Promise<void> {
  const { store, rom } = o;
  const c0 = store.course; if (!c0) return;
  const c: Course = c0;
  let slot: number = c.meta.preferredSlot ?? 0;
  const d = h('dialog', { class: 'dlg artwork', 'aria-labelledby': 'art-title' }) as HTMLDialogElement;
  const close = () => { d.close(); d.remove(); };
  const status = h('p', { class: 'small muted', 'aria-live': 'polite' });
  const grid = h('div', { class: 'art-grid' });
  const problems = h('div');
  const slotSel = h('select', { onchange: () => { slot = Number(slotSel.value); void regen(); } },
    SLOTS.map((n, i) => h('option', { value: String(i), selected: i === slot }, n))) as HTMLSelectElement;
  const featured = h('select', { onchange: () => { store.exec(new MetaPatch('Featured hole', c, { artwork: { featuredHole: Number(featured.value) } })); void regen(); } },
    c.holes.map((_, i) => h('option', { value: String(i + 1), selected: c.artwork.featuredHole === i + 1 }, 'Hole ' + (i + 1)))) as HTMLSelectElement;
  const camOut = h('output', {}, String(c.artwork.cameraAngle));
  const cam = h('input', { type: 'range', min: '-8', max: '8', value: String(Math.max(-8, Math.min(8, c.artwork.cameraAngle))), 'aria-label': 'Card photo camera turn',
    oninput: () => { camOut.textContent = cam.value; }, onchange: () => { store.exec(new MetaPatch('Camera angle', c, { artwork: { cameraAngle: Number(cam.value) } })); void regen(); } }) as HTMLInputElement;
  const dither = h('select', { onchange: () => { store.exec(new MetaPatch('Dither', c, { artwork: { dither: dither.value as 'ordered' | 'none' } })); void regen(); } },
    h('option', { value: 'ordered', selected: (c.artwork.dither ?? 'ordered') === 'ordered' }, 'Ordered dithering'),
    h('option', { value: 'none', selected: c.artwork.dither === 'none' }, 'No dithering')) as HTMLSelectElement;
  let gen = 0;

  async function replacePicture(key: string): Promise<void> {
    const f = await pickFile('.png,image/png'); if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (!PNG_SIG.every((v, i) => bytes[i] === v)) { announce('That file is not a PNG image.'); return; }
    if (bytes.length > 4 * 1024 * 1024) { announce('The image is too large (max 4 MiB).'); return; }
    const hash = await sha256Hex(bytes);
    const id = 'art-' + key.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '-' + hash.slice(0, 8);
    const asset: UserAsset = { id, name: pictureLabel(key), author: c.meta.author, licence: c.meta.licence, kind: 'artwork',
      behaviour: { kind: 'picture' }, anchor: { x: 0, y: 0 }, dither: (c.artwork.dither ?? 'ordered') === 'none' ? 'none' : 'ordered', frames: [{ png: b64(bytes), durationFrames: 1 }] };
    const xml = assetToXml(asset);
    const sha = await sha256Hex(new TextEncoder().encode(xml));
    const old = c.artwork.overrides[key];
    const embedded = c.embeddedAssets.filter(e => e.id !== id && !(old && 'user:' + e.id === old && !Object.entries(c.artwork.overrides).some(([k, v]) => k !== key && v === old)));
    embedded.push({ id, sha256: sha, xml });
    store.exec(new MetaPatch('Replace picture', c, { artwork: { overrides: { ...c.artwork.overrides, [key]: 'user:' + id } }, embeddedAssets: embedded }));
    void regen();
  }
  function resetPicture(key: string): void {
    const old = c!.artwork.overrides[key]; if (!old) return;
    const overrides = { ...c!.artwork.overrides }; delete overrides[key];
    const stillUsed = Object.values(overrides).includes(old);
    const embedded = stillUsed ? c!.embeddedAssets : c!.embeddedAssets.filter(e => 'user:' + e.id !== old);
    store.exec(new MetaPatch('Reset picture', c!, { artwork: { overrides }, embeddedAssets: embedded }));
    void regen();
  }

  function render(p: ArtworkPreview): void {
    status.textContent = p.pictures.length + ' pictures for the ' + SLOTS[p.slot] + ' slot, made in ' + Math.round(p.ms) + ' ms'
      + (p.report ? ' · ' + p.report.tiles.written + ' of ' + p.report.tiles.poolCapacity + ' free sprite tiles used' : '') + '.';
    replace(problems, p.problems.length ? h('ul', { class: 'export-issues' }, p.problems.slice(0, 30).map(m => h('li', { class: 'warning' }, '⚠ ' + m))) : null);
    replace(grid, p.pictures.map(pic => {
      const over = !!c!.artwork.overrides[pic.key];
      const scale = pic.image.width > 160 ? 1 : 2;
      return h('figure', { class: 'art-item', dataset: { key: pic.key } }, toCanvas(pic.image, scale),
        h('figcaption', {}, h('span', {}, pictureLabel(pic.key)), h('small', { class: 'muted' }, ' ' + pic.image.width + '×' + pic.image.height + ' · ' + pic.info.tiles + ' tiles' + (over ? ' · your image' : ''))),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'small', onclick: () => void replacePicture(pic.key) }, 'Replace with image…'),
          over ? h('button', { type: 'button', class: 'small', onclick: () => resetPicture(pic.key) }, 'Reset') : null));
    }));
  }

  async function regen(): Promise<void> {
    const my = ++gen;
    status.textContent = 'Generating pictures…';
    await new Promise(r => setTimeout(r, 30));
    try {
      const p = await previewArtwork(rom, c!, slot);
      if (my === gen) render(p);
    } catch (e) { if (my === gen) status.textContent = 'Could not generate the artwork: ' + (e as Error).message; }
  }

  d.append(
    h('h2', { id: 'art-title' }, 'Course artwork'),
    h('p', { class: 'small' }, 'These pictures replace the original course\'s artwork when you export. They are made from your holes and names; replace any of them with your own PNG.'),
    h('div', { class: 'row wrap art-controls' },
      h('label', {}, 'Preview for slot ', slotSel), h('label', {}, 'Featured hole ', featured),
      h('label', {}, 'Card camera ', camOut, cam), h('label', {}, 'Colours ', dither),
      h('button', { type: 'button', class: 'small', onclick: () => void regen() }, 'Regenerate')),
    status, problems, grid,
    h('div', { class: 'dlg-buttons' }, h('button', { type: 'button', class: 'primary', onclick: close }, 'Done')));
  d.addEventListener('cancel', () => d.remove());
  document.body.appendChild(d); d.showModal();
  void regen();
}
