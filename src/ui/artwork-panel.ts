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
import { decodePng } from '../core/artgen/png';
import type { AssetLibrary } from '../core/library';
import { THUMBNAIL_KEY } from '../core/identity/thumbnail';
import type { Course } from '../core/model/course';
import { overrideCommand, resetCommand } from './artwork-override';
import { isSceneKey, type SceneKey } from '../core/scenes/model';
import { openThumbnailDialog, openSceneDialog, pictureCheck } from './thumbnail-dialog';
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

export async function openArtworkPanel(o: { store: Store; rom: RomSet; library?: AssetLibrary }): Promise<void> {
  const { store, rom } = o;
  const check = pictureCheck(rom, o.library);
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
    let bad: string | undefined;
    try { bad = check(decodePng(bytes)); } catch (e) { bad = 'The image could not be read: ' + (e as Error).message; }
    if (bad) { announce(bad); status.textContent = bad; return; }
    store.exec(await overrideCommand(c, key, b64(bytes), pictureLabel(key), (c.artwork.dither ?? 'ordered') === 'none' ? 'none' : 'ordered'));
    void regen();
  }
  function resetPicture(key: string): void {
    const cmd = resetCommand(c, key); if (!cmd) return;
    store.exec(cmd);
    void regen();
  }
  async function chooseThumbnail(): Promise<void> {
    if (await openThumbnailDialog({ store, rom, slot, ...(o.library ? { library: o.library } : {}) })) void regen();
  }

  async function chooseScene(key: SceneKey): Promise<void> {
    if (await openSceneDialog({ store, rom, slot, ...(o.library ? { library: o.library } : {}) }, key)) void regen();
  }
  const choose = (key: string): void => void (key === THUMBNAIL_KEY ? chooseThumbnail() : isSceneKey(key) ? chooseScene(key) : replacePicture(key));

  function render(p: ArtworkPreview): void {
    status.textContent = p.pictures.length + ' pictures for the ' + SLOTS[p.slot] + ' slot, made in ' + Math.round(p.ms) + ' ms'
      + (p.report ? ' · ' + p.report.tiles.written + ' of ' + p.report.tiles.poolCapacity + ' free sprite tiles used' : '') + '.';
    replace(problems, p.problems.length ? h('ul', { class: 'export-issues' }, p.problems.slice(0, 30).map(m => h('li', { class: 'warning' }, '⚠ ' + m))) : null);
    replace(grid, p.pictures.map(pic => {
      const over = !!c!.artwork.overrides[pic.key];
      const scale = pic.image.width > 160 ? 1 : 2;
      return h('figure', { class: 'art-item', dataset: { key: pic.key } }, toCanvas(pic.image, scale),
        h('figcaption', {}, h('span', {}, pictureLabel(pic.key)), h('small', { class: 'muted' }, ' ' + pic.image.width + '×' + pic.image.height + (pic.note ? ' · ' + pic.note : pic.original ? ' · the game\'s own picture' : ' · ' + pic.info.tiles + ' tiles') + (over ? ' · your image' : ''))),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'small', onclick: () => choose(pic.key) }, pic.key === THUMBNAIL_KEY ? 'Choose thumbnail…' : isSceneKey(pic.key) ? 'Choose picture…' : 'Replace with image…'),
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
    h('p', { class: 'small' }, 'These pictures replace the original course\'s artwork when you export. They are made from your holes and names; replace any of them with your own PNG. The first four are full-screen pictures of the game, which you can replace with a picture of your own.'),
    h('div', { class: 'row wrap art-controls' },
      h('label', {}, 'Preview for slot ', slotSel), h('label', {}, 'Featured hole ', featured),
      h('label', {}, 'Card camera ', camOut, cam), h('label', {}, 'Colours ', dither),
      h('button', { type: 'button', class: 'small', onclick: () => void regen() }, 'Regenerate'),
      h('button', { type: 'button', class: 'primary', 'data-testid': 'art-thumbnail', onclick: () => void chooseThumbnail() }, 'Course thumbnail…')),
    status, problems, grid,
    h('div', { class: 'dlg-buttons' }, h('button', { type: 'button', class: 'primary', onclick: close }, 'Done')));
  d.addEventListener('cancel', () => d.remove());
  document.body.appendChild(d); d.showModal();
  void regen();
}
