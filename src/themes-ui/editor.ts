/**
 * Theme editor dialog: picture -> seamless 512x96 panorama (fit, window, seam) -> hardware preview
 * (palettes fitted and colours as the game shows them), base course, music, palette count and
 * dithering. Saves a 'backdrop' theme asset into the user's library (the game-graphics guard
 * refuses pictures copied from the ROM).
 */
import type { P1Image } from '../core/rom/p1';
import type { RgbaImage } from '../core/gfx/image';
import type { AssetLibrary, LibraryAsset } from '../core/library';
import { LibraryError, slugId } from '../core/library';
import { h } from '../assets-ui/dom';
import { blobToRgba, rgbaToCanvas, rgbaToPngBase64, pngBase64ToRgba, imageFromTransfer } from '../assets-ui/image-io';
import { injectAssetStyles } from '../assets-ui/styles';
import {
  fitPanorama, autoSeam, prepareBand, renderBand, seamStep, sunsetPanorama, nightPanorama, isThemeAsset,
  BAND_WIDTH, BAND_HEIGHT, BAND_TILES, COURSE_NAMES, GROUND_KINDS, GROUND_NAMES, isGroundKind, type PanoramaFit, type PreparedBand,
} from '../core/themes-custom';
import { defaultDraft, validateDraft, draftToAsset, type ThemeDraft } from './model';
import { injectThemeStyles } from './styles';

export interface ThemeEditorOptions {
  library: AssetLibrary;
  p1?: P1Image;
  /** edit an existing custom theme */
  edit?: LibraryAsset;
  /** start with these settings (Duplicate / New based on a game theme); no picture is copied */
  draft?: ThemeDraft;
  /** start with this picture (Import picture) */
  picture?: RgbaImage;
}

/** Window of the band the round screen shows (320 px) starting at column x, wrapping. */
export function bandWindow(band: RgbaImage, x: number, w = 320): RgbaImage {
  const out = { width: w, height: band.height, data: new Uint8ClampedArray(w * band.height * 4) };
  const x0 = ((Math.round(x) % band.width) + band.width) % band.width;
  for (let y = 0; y < band.height; y++) for (let i = 0; i < w; i++) {
    const sx = (x0 + i) % band.width;
    out.data.set(band.data.subarray((y * band.width + sx) * 4, (y * band.width + sx) * 4 + 4), (y * w + i) * 4);
  }
  return out;
}

export function openThemeEditor(o: ThemeEditorOptions): Promise<LibraryAsset | undefined> {
  injectAssetStyles(); injectThemeStyles();
  const lib = o.library;
  const editing = o.edit && isThemeAsset(o.edit.asset) ? o.edit : undefined;
  const d: ThemeDraft = editing ? {
    name: editing.asset.name, author: editing.asset.author, licence: editing.asset.licence,
    base: (editing.asset.behaviour as { base: number }).base,
    ...((editing.asset.behaviour as { music?: number }).music !== undefined ? { music: (editing.asset.behaviour as { music?: number }).music! } : {}),
    palettes: (editing.asset.behaviour as { palettes?: number }).palettes ?? 4,
    ...(isGroundKind((editing.asset.behaviour as { ground?: string }).ground) ? { ground: (editing.asset.behaviour as { ground?: ThemeDraft['ground'] }).ground! } : {}), dither: editing.asset.dither,
  } : { ...(o.draft ?? defaultDraft()) };
  let source: RgbaImage | undefined = editing ? pngBase64ToRgba(editing.asset.frames[0]!.png) : o.picture;
  let fit: PanoramaFit = 'stretch', offsetX = 0.5, seam = editing ? 0 : source ? autoSeam(fitPanorama(source, { seam: 0 })) : 16;
  let band: RgbaImage | undefined, prepared: PreparedBand | undefined, hw: RgbaImage | undefined;
  let angle = 0;

  return new Promise(resolve => {
    const dlg = h('dialog', { class: 'ntm-assets ntm-themes', 'aria-label': editing ? 'Edit theme' : 'New theme' });
    const finish = (r: LibraryAsset | undefined) => { dlg.close(); dlg.remove(); resolve(r); };
    const sel = (label: string, options: [string, string][], value: string, on: (v: string) => void, testid?: string) => {
      const s = h('select', { 'data-testid': testid, onchange: () => { on(s.value); update(); } }, ...options.map(([v, t]) => h('option', { value: v, selected: v === value }, t))) as HTMLSelectElement;
      return h('label', {}, label, s);
    };
    const text = (label: string, value: string, on: (v: string) => void, testid?: string, max = 60) => {
      const i = h('input', { type: 'text', value, maxlength: String(max), 'data-testid': testid, oninput: () => { on(i.value); updateErrors(); } }) as HTMLInputElement;
      return h('label', {}, label, i);
    };
    const bandCanvas = h('canvas', { class: 'band-preview', width: BAND_WIDTH, height: BAND_HEIGHT, 'data-testid': 'theme-band-preview', 'aria-label': 'Panorama as the game will show it' }) as HTMLCanvasElement;
    const viewCanvas = h('canvas', { class: 'view-preview', width: 320, height: BAND_HEIGHT, 'aria-label': 'What one view of the round screen shows' }) as HTMLCanvasElement;
    const angleIn = h('input', { type: 'range', min: '0', max: String(BAND_WIDTH - 1), value: '0', 'aria-label': 'Turn the view', oninput: () => { angle = Number(angleIn.value); drawView(); } }) as HTMLInputElement;
    const stats = h('div', { class: 'stats', 'data-testid': 'theme-stats', role: 'status', 'aria-live': 'polite' });
    const errors = h('div', { class: 'errors', 'data-testid': 'theme-errors' });
    const offsetIn = h('input', { type: 'range', min: '0', max: '100', value: '50', 'aria-label': 'Window position', oninput: () => { offsetX = Number(offsetIn.value) / 100; update(); } }) as HTMLInputElement;
    const seamIn = h('input', { type: 'number', min: '0', max: '128', value: String(seam), 'aria-label': 'Seam blend in pixels', oninput: () => { seam = Math.max(0, Math.min(128, Number(seamIn.value) || 0)); update(); } }) as HTMLInputElement;
    const drop = h('div', { class: 'drop', 'data-testid': 'theme-drop' }, bandCanvas,
      h('p', { class: 'small' }, 'Drop a picture here or use “Load picture…”. Wide panoramas work best: the band is ' + BAND_WIDTH + '×' + BAND_HEIGHT + ' pixels and wraps once per full turn, sky at the top and the horizon near the bottom.'));
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); const f = imageFromTransfer(e.dataTransfer); if (f) void load(f); });
    const fileIn = h('input', { type: 'file', accept: 'image/*', style: 'display:none', 'data-testid': 'theme-picture-input', onchange: () => { const f = fileIn.files?.[0]; if (f) void load(f); } }) as HTMLInputElement;
    const save = h('button', { type: 'button', class: 'primary', 'data-testid': 'theme-save', onclick: () => void doSave() }, 'Save theme');

    async function load(f: Blob) {
      try { source = await blobToRgba(f); seam = autoSeam(fitPanorama(source, { fit, offsetX, seam: 0 })); seamIn.value = String(seam); update(); }
      catch (e) { errors.textContent = 'Could not read that picture: ' + (e as Error).message; }
    }
    function drawView() { if (hw) rgbaToCanvas(bandWindow(hw, angle), viewCanvas); }
    let pending = 0;
    function update() {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        if (!source) { updateErrors(); return; }
        band = fitPanorama(source, { fit, offsetX, seam });
        prepared = prepareBand(band, { palettes: d.palettes, dither: d.dither });
        hw = renderBand(prepared, o.p1);
        rgbaToCanvas(hw, bandCanvas);
        drawView();
        const step = seamStep(band);
        stats.textContent = prepared.distinctTiles + ' of ' + BAND_TILES + ' tiles (sprite ROM space) · ' + prepared.palettes.length + ' palette(s) of 15 colours · '
          + 'colour error ' + Math.round(Math.sqrt(prepared.error)) + ' · wrap seam ' + (step < 12 ? 'smooth' : step < 30 ? 'slightly visible (' + Math.round(step) + ')' : 'visible (' + Math.round(step) + '): raise the seam blend');
        updateErrors();
      });
    }
    function updateErrors() {
      const errs = validateDraft(d, !!source);
      errors.textContent = errs.join('\n');
      save.disabled = errs.length > 0;
    }
    async function doSave() {
      if (!band || validateDraft(d, true).length) return;
      const id = editing?.id ?? lib.freeId(slugId(d.name));
      try {
        const rec = await lib.save(draftToAsset(d, rgbaToPngBase64(band), id));
        finish(rec);
      } catch (e) { errors.textContent = e instanceof LibraryError ? e.message : 'Could not save: ' + (e as Error).message; }
    }

    dlg.append(
      h('header', {}, h('h2', {}, editing ? 'Edit theme “' + editing.asset.name + '”' : 'New theme'), h('button', { type: 'button', 'aria-label': 'Close', onclick: () => finish(undefined) }, '✕')),
      h('div', { class: 'editor-body' },
        h('div', { class: 'col' },
          h('div', { class: 'row' },
            h('button', { type: 'button', onclick: () => fileIn.click() }, 'Load picture…'), fileIn,
            h('button', { type: 'button', 'data-testid': 'theme-sample-sunset', onclick: () => { source = sunsetPanorama(); seam = 0; seamIn.value = '0'; update(); } }, 'Sample: sunset'),
            h('button', { type: 'button', 'data-testid': 'theme-sample-night', onclick: () => { source = nightPanorama(); seam = 0; seamIn.value = '0'; update(); } }, 'Sample: night')),
          drop,
          h('div', { class: 'row' },
            sel('Fit', [['stretch', 'Whole picture = one full turn'], ['crop', 'Keep the height, crop a window'], ['repeat', 'Keep the height, repeat it']], fit, v => { fit = v as PanoramaFit; }),
            h('label', {}, 'Window position (crop)', offsetIn),
            h('label', {}, 'Seam blend (px)', seamIn)),
          h('h3', {}, 'One view of the round screen'),
          viewCanvas, h('label', {}, 'Turn the view', angleIn),
          stats),
        h('div', { class: 'col' },
          text('Name', d.name, v => { d.name = v; }, 'theme-name'),
          sel('Base course', COURSE_NAMES.map((n, i) => [String(i), n] as [string, string]), String(d.base), v => { d.base = Number(v); }, 'theme-base'),
          h('p', { class: 'small' }, 'The base course supplies everything around your sky: the golfer scene colours, the picture behind the shot result, how the lower part of the band scrolls (Japan and Australia move it separately for their water) and the default music.'),
          sel('Music (when the course follows the scenery)', [['', 'Base course'], ...COURSE_NAMES.map((n, i) => [String(i), n] as [string, string])], d.music === undefined ? '' : String(d.music), v => { if (v === '') delete d.music; else d.music = Number(v); }, 'theme-music'),
          sel('Ground', [['', 'Grass (as in the game)'], ...GROUND_KINDS.map(k => [k, GROUND_NAMES[k]] as [string, string])], d.ground ?? '', v => { if (isGroundKind(v)) d.ground = v; else delete d.ground; }, 'theme-ground'),
          h('p', { class: 'small' }, 'Recolours the grass, tees, putting greens and trees of the holes that use the theme, in play, on the maps and in the pictures around a hole. Water, bunkers and your own objects keep their colours. The editor\'s map shows it too.'),
          sel('Palettes', [['4', '4 (60 colours)'], ['3', '3 (45 colours)'], ['2', '2 (30 colours)'], ['1', '1 (15 colours)']], String(d.palettes), v => { d.palettes = Number(v); }, 'theme-palettes'),
          sel('Dithering', [['ordered', 'Ordered'], ['floyd-steinberg', 'Error diffusion'], ['none', 'None']], d.dither, v => { d.dither = v as ThemeDraft['dither']; }),
          text('Author', d.author, v => { d.author = v; }),
          text('Licence', d.licence, v => { d.licence = v; }),
          h('p', { class: 'small' }, 'Use only pictures you made or may share. Pictures copied from the game are refused.'),
          errors)),
      h('footer', {}, h('button', { type: 'button', onclick: () => finish(undefined) }, 'Cancel'), save));
    dlg.addEventListener('cancel', e => { e.preventDefault(); finish(undefined); });
    document.body.append(dlg);
    dlg.showModal();
    update();
  });
}
