/**
 * Course thumbnail dialog: choose or drop a picture, frame it to the select-screen card (crop or
 * fit), pick the dithering, and see the card as the game draws it. Saving stores the framed 72 x 56
 * picture in the course file (one undo step); nothing is uploaded anywhere.
 */
import { h, announce } from './dom';
import type { Store } from './store';
import type { RomSet } from '../core/rom/romset';
import type { AssetLibrary } from '../core/library';
import { RomTileIndex, checkImageAgainstRom } from '../core/library/guard';
import type { RgbaImage } from '../core/gfx/image';
import type { UserAsset } from '../core/model/asset';
import {
  frameThumbnail, prepareThumbnail, previewCard, resampleArea, THUMBNAIL_KEY, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, MAX_THUMBNAIL_ZOOM,
  type ThumbnailFraming,
} from '../core/identity/thumbnail';
import { blobToRgba, rgbaToPngBase64, pngBase64ToRgba, imageFromTransfer, rgbaToCanvas } from '../assets-ui/image-io';
import { artworkOverrides } from './export-integration';
import { overrideCommand, resetCommand } from './artwork-override';
import { pickFile } from './files';

const MAX_FILE_BYTES = 16 * 1024 * 1024;
const TYPES = /^image\/(png|jpeg|webp|gif|bmp)$/;
/** Pictures are reduced to this size for framing; the card shows 72 x 56 pixels. */
const WORK_SIZE = 1024;

export interface PictureCheck { (img: RgbaImage): string | undefined }

/** Game-graphics check for pictures: the library's, or one built from the ROM when there is no library. */
export function pictureCheck(rom: RomSet, library?: AssetLibrary): PictureCheck {
  if (library) return img => library.checkPicture(img);
  let index: RomTileIndex | undefined;
  return img => {
    index ??= RomTileIndex.build(rom.original('200-c1.c1'), rom.original('200-c2.c2'));
    const r = checkImageAgainstRom(img, index);
    return r.ok ? undefined : r.message;
  };
}

/** Resolves true when the course changed. */
export function openThumbnailDialog(o: { store: Store; rom: RomSet; library?: AssetLibrary; slot?: number }): Promise<boolean> {
  const { store, rom } = o;
  const c = store.course;
  if (!c) return Promise.resolve(false);
  const check = pictureCheck(rom, o.library);
  const slot = o.slot ?? c.meta.preferredSlot ?? 0;
  const p1 = rom.originalP1(), s1 = rom.original('200-s1.s1');
  const f: ThumbnailFraming & { zoom: number; x: number; y: number } = { mode: 'crop', zoom: 1, x: 0.5, y: 0.5, background: [0, 0, 0] };
  let dither: UserAsset['dither'] = 'ordered';
  let source: RgbaImage | undefined;
  let changed = false;

  return new Promise(resolve => {
    const d = h('dialog', { class: 'dlg thumbnail', 'aria-labelledby': 'thumb-title' }) as HTMLDialogElement;
    const finish = () => { d.close(); d.remove(); resolve(changed); };
    const canvas = h('canvas', { class: 'art-canvas thumb-canvas', width: 1, height: 1, 'aria-label': 'The card as the game will show it', 'data-testid': 'thumb-preview' }) as HTMLCanvasElement;
    const status = h('p', { class: 'small', role: 'status', 'aria-live': 'polite', 'data-testid': 'thumb-status' });
    const error = h('p', { class: 'error', role: 'alert', 'data-testid': 'thumb-error' });

    const range = (label: string, id: string, min: number, max: number, step: number, set: (v: number) => void) => {
      const i = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), 'data-testid': id, oninput: () => { set(Number(i.value)); draw(); } }) as HTMLInputElement;
      return { i, row: h('label', {}, label + ' ', i) };
    };
    const zoom = range('Zoom', 'thumb-zoom', 1, MAX_THUMBNAIL_ZOOM, 0.05, v => { f.zoom = v; });
    const posX = range('Left / right', 'thumb-x', 0, 1, 0.01, v => { f.x = v; });
    const posY = range('Up / down', 'thumb-y', 0, 1, 0.01, v => { f.y = v; });
    const mode = h('select', { 'data-testid': 'thumb-mode', onchange: () => { f.mode = mode.value as 'crop' | 'fit'; draw(); } },
      h('option', { value: 'crop' }, 'Crop to fill the card'), h('option', { value: 'fit' }, 'Fit the whole picture')) as HTMLSelectElement;
    const bg = h('input', { type: 'color', value: '#000000', 'data-testid': 'thumb-background', oninput: () => {
      const v = parseInt(bg.value.slice(1), 16); f.background = [v >> 16, (v >> 8) & 255, v & 255]; draw();
    } }) as HTMLInputElement;
    const dith = h('select', { 'data-testid': 'thumb-dither', onchange: () => { dither = dith.value as UserAsset['dither']; draw(); } },
      h('option', { value: 'ordered' }, 'Ordered'), h('option', { value: 'floyd-steinberg' }, 'Error diffusion'), h('option', { value: 'none' }, 'None')) as HTMLSelectElement;
    const save = h('button', { type: 'button', class: 'primary', 'data-testid': 'thumb-save', onclick: () => void doSave() }, 'Use this thumbnail');
    const remove = h('button', { type: 'button', 'data-testid': 'thumb-remove', onclick: () => {
      const cmd = resetCommand(c, THUMBNAIL_KEY, 'Remove thumbnail'); if (!cmd) return;
      store.exec(cmd); changed = true; announce('Thumbnail removed: the generated picture is used.'); finish();
    } }, 'Remove (use the generated picture)');
    const drop = h('div', { class: 'thumb-drop', 'data-testid': 'thumb-drop' }, canvas,
      h('p', { class: 'small muted' }, 'Drop a picture here, or '),
      h('button', { type: 'button', 'data-testid': 'thumb-choose', onclick: async () => { const file = await pickFile('image/png,image/jpeg,image/webp,image/gif,image/bmp'); if (file) await load(file); } }, 'Choose picture…'));

    function draw(): void {
      const has = !!source;
      const crop = f.mode === 'crop';
      for (const i of [mode, dith]) i.disabled = !has;
      for (const r of [zoom, posX, posY]) r.i.disabled = !has || !crop;
      bg.disabled = !has;
      save.disabled = !has;
      remove.disabled = !c!.artwork.overrides[THUMBNAIL_KEY];
      canvas.hidden = !has;
      if (!source) { status.textContent = 'No thumbnail chosen: the card shows a picture made from the featured hole.'; return; }
      const card = previewCard(p1, s1, prepareThumbnail(frameThumbnail(source, f), dither), c!.meta.shortName, slot);
      rgbaToCanvas(card.image, canvas);
      canvas.style.width = card.image.width * 4 + 'px'; canvas.style.height = card.image.height * 4 + 'px';
      status.textContent = 'Card picture ' + THUMBNAIL_WIDTH + ' × ' + THUMBNAIL_HEIGHT + ' pixels, 15 colours, shown 4 times larger. The game draws the course name over the lower edge.';
    }

    async function load(file: Blob): Promise<void> {
      error.textContent = '';
      try {
        if (!TYPES.test(file.type)) throw new Error('Choose a PNG, JPEG, WebP, GIF or BMP picture.');
        if (file.size > MAX_FILE_BYTES) throw new Error('The picture is too large (max 16 MiB).');
        let img = await blobToRgba(file);
        const big = Math.max(img.width, img.height);
        if (big > WORK_SIZE) img = shrink(img, WORK_SIZE / big);
        const bad = check(img); if (bad) throw new Error(bad);
        source = img;
        Object.assign(f, { zoom: 1, x: 0.5, y: 0.5 }); zoom.i.value = '1'; posX.i.value = posY.i.value = '0.5';
        draw();
      } catch (e) { error.textContent = (e as Error).message || 'That file is not a picture this browser can read.'; }
    }

    async function doSave(): Promise<void> {
      if (!source) return;
      const framed = frameThumbnail(source, f);
      const bad = check(framed); if (bad) { error.textContent = bad; return; }
      save.disabled = true;
      store.exec(await overrideCommand(c!, THUMBNAIL_KEY, rgbaToPngBase64(framed), 'Course thumbnail', dither, 'Course thumbnail'));
      changed = true; announce('Course thumbnail saved.'); finish();
    }

    d.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); drop.classList.add('over'); });
    d.addEventListener('dragleave', () => drop.classList.remove('over'));
    d.addEventListener('drop', e => {
      e.preventDefault(); e.stopPropagation(); drop.classList.remove('over');
      const file = imageFromTransfer(e.dataTransfer);
      if (file) void load(file); else error.textContent = 'Drop a picture file.';
    });
    d.addEventListener('cancel', e => { e.preventDefault(); finish(); });

    // the thumbnail in use can be framed further (it was stored at card size)
    const now = artworkOverrides(c).overrides[THUMBNAIL_KEY];
    if (now?.frames[0]) {
      try { source = pngBase64ToRgba(now.frames[0].png); dither = now.dither; dith.value = dither; } catch { /* shown as not chosen */ }
    }

    d.append(
      h('h2', { id: 'thumb-title' }, 'Course thumbnail'),
      h('p', { class: 'small' }, 'Your own picture for this course on the game\'s course select screen. It is saved inside the course file, so only use pictures you may share.'),
      drop, error, status,
      h('div', { class: 'thumb-controls' }, h('label', {}, 'Framing ', mode), zoom.row, posX.row, posY.row, h('label', {}, 'Background ', bg), h('label', {}, 'Dithering ', dith)),
      h('div', { class: 'dlg-buttons' }, remove, h('button', { type: 'button', onclick: finish }, 'Cancel'), save));
    document.body.appendChild(d); d.showModal(); draw();
  });
}

function shrink(img: RgbaImage, s: number): RgbaImage {
  const w = Math.max(1, Math.round(img.width * s)), hh = Math.max(1, Math.round(img.height * s));
  // fully opaque pictures (photos) lose nothing; transparent ones are flattened onto black
  return resampleArea(img, 0, 0, img.width, img.height, w, hh);
}
