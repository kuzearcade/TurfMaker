/**
 * Asset editor dialog: import a picture (file, drag-drop, paste), crop, transparent colour,
 * colour count + dithering with a hardware-accurate preview, anchor and collision box,
 * behaviour, terrain-texture pieces, licence, budget; saves into the AssetLibrary.
 */
import type { UserAsset, AssetBehaviour } from '../core/model/asset';
import type { P1Image } from '../core/rom/p1';
import type { RgbaImage } from '../core/gfx/image';
import { toIndexed, type DitherMode } from '../core/customassets/quantize';
import { previewTextureColours, textureLayout } from '../core/customassets/terrain';
import { GROUND_KINDS, GROUND_NAMES, isGroundKind, type GroundKind } from '../core/themes-custom/ground';
import { previewObject, hardwareColours, type PreparedObject } from '../core/customassets/objects';
import { indexedToRgba } from '../core/artgen/indexed';
import { estimateObjectBudget, usedColours, type AssetLibrary, type LibraryAsset, LibraryError, slugId } from '../core/library';
import { h, pickFile } from './dom';
import { blobToRgba, cropRgba, rgbaToCanvas, rgbaToPngBase64, pngBase64ToRgba, imageFromTransfer } from './image-io';
import { injectAssetStyles } from './styles';
import {
  LICENCES, OBJECT_BEHAVIOURS, SURFACES, TERRAIN_PIECES, TERRAIN_CELL, behaviourValue, rectFromPoints, opaqueBounds,
  hexColour, defaultAnchor, defaultCollision, checkDraft, type Rect,
  TEXTURE_MODES, guessTextureMode, patternSize, textureModeWarnings, type TextureMode,
} from './model';

export interface AssetEditorOptions {
  library: AssetLibrary;
  /** the user's P1 (hardware colour table and the 3D tee-view ladder for the budget); optional */
  p1?: P1Image;
  /** edit an existing library asset */
  edit?: LibraryAsset;
  /** start in terrain-texture mode */
  kind?: 'object' | 'terrain';
  /** ground colour of the open hole: terrain textures are previewed on it first */
  ground?: GroundKind;
  /** pre-loaded picture (tests, paste) */
  image?: RgbaImage;
}

type Mode = 'crop' | 'transparent' | 'anchor' | 'collision';

interface State {
  source?: RgbaImage;
  crop: Rect;
  transparent?: string;
  colours: number;
  dither: DitherMode;
  kind: 'object' | 'terrain';
  behaviour: string;
  surface: number;
  /** terrain layout; texModeSet = chosen by the user (not re-guessed on a new picture) */
  texMode: TextureMode;
  texModeSet: boolean;
  anchor: { x: number; y: number };
  collision?: Rect;
  name: string; author: string; licence: string;
  mode: Mode;
}

/** Opens the dialog; resolves with the saved record, or undefined when cancelled. */
export function openAssetEditor(o: AssetEditorOptions): Promise<LibraryAsset | undefined> {
  injectAssetStyles();
  const editing = o.edit?.asset;
  const st: State = {
    crop: { x: 0, y: 0, w: 1, h: 1 }, colours: 15, dither: editing?.dither ?? 'none',
    kind: editing ? (editing.kind === 'terrain' ? 'terrain' : 'object') : (o.kind ?? 'object'),
    behaviour: editing ? behaviourValue(editing.behaviour) : 'obstacle-a',
    surface: editing && editing.behaviour.kind === 'surface' ? editing.behaviour.surface : 0,
    texMode: 'single', texModeSet: !!editing,
    anchor: editing?.anchor ?? { x: 0, y: 0 }, name: editing?.name ?? '', author: editing?.author ?? '',
    licence: editing?.licence ?? 'CC0-1.0', mode: 'crop',
    ...(editing?.collision ? { collision: editing.collision } : {}),
    ...(editing?.transparent ? { transparent: editing.transparent } : {}),
  };

  return new Promise(resolve => {
    let done = false;
    const finish = (v: LibraryAsset | undefined) => { if (done) return; done = true; dlg.close(); dlg.remove(); resolve(v); };

    // ---------- widgets
    const srcCanvas = h('canvas', { 'aria-label': 'Imported picture' });
    const hint = h('div', { class: 'drop-hint' }, 'Drop a PNG here, paste an image (Ctrl+V) or use “Import picture…”.');
    const srcBox = h('div', { class: 'canvas-box', tabindex: 0 }, srcCanvas, hint);
    const prevCanvas = h('canvas', { 'aria-label': 'Preview as the game shows it' });
    const prevBox = h('div', { class: 'canvas-box' }, prevCanvas);
    const info = h('div', { class: 'small' });
    const budget = h('div', { class: 'budget', 'aria-live': 'polite' });
    const errorsEl = h('div', { class: 'errors', role: 'alert' });
    const warnEl = h('div', { class: 'warnings' });

    const modeBtns = new Map<Mode, HTMLButtonElement>();
    const modeBtn = (m: Mode, label: string, title: string) => {
      const b = h('button', { type: 'button', title, 'aria-pressed': String(st.mode === m), onclick: () => { st.mode = m; syncModes(); } }, label);
      modeBtns.set(m, b); return b;
    };
    const syncModes = () => { for (const [m, b] of modeBtns) b.setAttribute('aria-pressed', String(st.mode === m)); };

    const sel = (opts: [string, string][], value: string, on: (v: string) => void, label: string) => {
      const s = h('select', { 'aria-label': label, onchange: () => { on(s.value); refresh(); } });
      for (const [v, t] of opts) s.append(h('option', { value: v, selected: v === value }, t));
      return s;
    };
    const txt = (value: string, on: (v: string) => void, attrs: Record<string, string> = {}) => {
      const i = h('input', { type: 'text', value, ...attrs, oninput: () => { on(i.value); refresh(false); } }); return i;
    };

    const kindSel = sel([['object', 'Object (tree, decoration…)'], ['terrain', 'Terrain texture']], st.kind, v => { st.kind = v as State['kind']; }, 'Asset type');
    const behSel = sel(OBJECT_BEHAVIOURS.map(b => [b.value, b.label]), st.behaviour, v => { st.behaviour = v; }, 'Behaviour');
    const surfSel = sel(SURFACES.map(s => [String(s.code), s.label]), String(st.surface), v => { st.surface = Number(v); }, 'Plays like');
    const texModeSel = sel(TEXTURE_MODES.map(m => [m.value, m.label]), st.texMode, v => { st.texMode = v as TextureMode; st.texModeSet = true; }, 'Texture layout');
    const ditherSel = sel([['none', 'No dithering'], ['ordered', 'Ordered dithering'], ['floyd-steinberg', 'Error diffusion']], st.dither, v => { st.dither = v as DitherMode; }, 'Dithering');
    const colourInput = h('input', { type: 'range', min: 2, max: 15, value: st.colours, 'aria-label': 'Colours', oninput: () => { st.colours = Number(colourInput.value); colourLabel.textContent = st.colours + ' colours'; refresh(); } });
    const colourLabel = h('span', { class: 'small' }, st.colours + ' colours');
    const transSwatch = h('span', { class: 'swatch' });
    const transText = h('span', { class: 'small' });
    const licSel = sel(LICENCES.map(l => [l.id, l.label]), st.licence, v => { st.licence = v; }, 'Licence');

    const behRow = h('label', {}, 'Behaviour', behSel);
    const surfRow = h('label', {}, 'Plays like', surfSel);
    const texModeRow = h('label', { title: 'Single tile: one 16x16 tile everywhere. Repeating pattern: the whole picture (e.g. 32x32 or 64x64) repeats across cells, one game tile per 16x16 cell. Piece sheet: fill plus edge pieces in the 3x5 guide.' }, 'Texture layout', texModeSel);
    // preview only: the export matches a texture to the ground of the holes that use it
    let ground = o.ground;
    const groundRow = h('label', { title: 'Preview only. The export matches the texture to the ground colour of the holes that use it.' }, 'Preview on',
      sel([['', 'Normal grass'], ...GROUND_KINDS.map(k => [k, GROUND_NAMES[k]] as [string, string])], ground ?? '', v => { ground = isGroundKind(v) ? v : undefined; }, 'Preview on'));
    const colourWarnEl = h('div', { class: 'warnings', 'aria-live': 'polite' });

    const importBtn = h('button', { type: 'button', onclick: async () => { const f = await pickFile('image/*,.png'); if (f) await load(f); } }, 'Import picture…');
    const trimBtn = h('button', { type: 'button', title: 'Crop to the visible pixels', onclick: () => { if (!st.source) return; const b = opaqueBounds(st.source.data, st.source.width, st.source.height, st.transparent); if (b) { st.crop = b; resetAnchor(); refresh(); } } }, 'Trim');
    const clearTransBtn = h('button', { type: 'button', onclick: () => { delete st.transparent; refresh(); } }, 'No key colour');
    const saveBtn = h('button', { type: 'button', class: 'primary', onclick: () => void save() }, 'Save asset');

    const dlg = h('dialog', { class: 'ntm-assets', 'aria-label': 'Asset editor' },
      h('header', {}, h('h2', {}, editing ? 'Edit asset: ' + editing.name : 'New asset'), h('button', { type: 'button', 'aria-label': 'Close', onclick: () => finish(undefined) }, '✕')),
      h('div', { class: 'body' },
        h('div', { class: 'col' },
          h('div', { class: 'row' }, importBtn, trimBtn),
          h('div', { class: 'modes', role: 'toolbar', 'aria-label': 'Picture tools' },
            modeBtn('crop', 'Crop', 'Drag a rectangle on the picture'),
            modeBtn('transparent', 'Key colour', 'Click a colour that should be transparent')),
          srcBox,
          h('div', { class: 'row' }, h('span', { class: 'small' }, 'Transparent colour:'), transSwatch, transText, clearTransBtn)),
        h('div', { class: 'col' },
          h('div', { class: 'modes', role: 'toolbar', 'aria-label': 'Preview tools' },
            modeBtn('anchor', 'Anchor', 'Click where the object touches the ground'),
            modeBtn('collision', 'Collision box', 'Drag the area the ball hits')),
          prevBox, info),
        h('div', { class: 'col' },
          h('label', {}, 'Type', kindSel), behRow, surfRow, groundRow, texModeRow,
          h('label', {}, 'Colours', h('div', { class: 'row' }, colourInput, colourLabel)),
          h('label', {}, 'Dithering', ditherSel),
          h('label', {}, 'Name', txt(st.name, v => { st.name = v; }, { maxlength: '60', 'aria-label': 'Name' })),
          h('label', {}, 'Author', txt(st.author, v => { st.author = v; }, { maxlength: '60', 'aria-label': 'Author' })),
          h('label', {}, 'Licence', licSel),
          budget, errorsEl, warnEl, colourWarnEl)),
      h('footer', {}, h('span', { class: 'small', style: 'margin-right:auto' }, 'Only import artwork you made or may share. Pictures that match game graphics are refused.'),
        h('button', { type: 'button', onclick: () => finish(undefined) }, 'Cancel'), saveBtn));
    dlg.addEventListener('cancel', e => { e.preventDefault(); finish(undefined); });
    document.body.append(dlg);
    dlg.showModal();

    // ---------- loading
    const resetAnchor = () => {
      st.anchor = defaultAnchor(st.crop.w, st.crop.h);
      if (st.behaviour.startsWith('obstacle')) st.collision = defaultCollision(st.crop.w, st.crop.h); else delete st.collision;
    };
    const setSource = (img: RgbaImage, keepAnchor = false) => {
      st.source = img;
      st.crop = { x: 0, y: 0, w: img.width, h: img.height };
      if (st.kind === 'object' && (img.width > 256 || img.height > 256)) {
        const b = opaqueBounds(img.data, img.width, img.height, st.transparent);
        st.crop = b && b.w <= 256 && b.h <= 256 ? b : { x: 0, y: 0, w: Math.min(256, img.width), h: Math.min(256, img.height) };
      }
      if (!st.texModeSet) { st.texMode = guessTextureMode(img.width, img.height); texModeSel.value = st.texMode; }
      if (!keepAnchor) resetAnchor();
      refresh();
    };
    const load = async (blob: Blob) => {
      try { setSource(await blobToRgba(blob)); if (!st.name && blob instanceof File) { st.name = blob.name.replace(/\.[^.]+$/, ''); (dlg.querySelector('input[aria-label=Name]') as HTMLInputElement).value = st.name; refresh(false); } }
      catch (e) { errorsEl.textContent = 'Could not read that picture: ' + (e as Error).message; }
    };
    srcBox.addEventListener('dragover', e => { e.preventDefault(); });
    srcBox.addEventListener('drop', e => { e.preventDefault(); const f = imageFromTransfer(e.dataTransfer); if (f) void load(f); });
    dlg.addEventListener('paste', e => { const f = imageFromTransfer(e.clipboardData); if (f) { e.preventDefault(); void load(f); } });

    // ---------- derived images
    let cropped: RgbaImage | undefined;
    let prepared: PreparedObject | undefined;
    let quantSheet: RgbaImage | undefined;
    let srcScale = 1, prevScale = 1;

    const behaviour = (): AssetBehaviour => st.kind === 'terrain' ? { kind: 'surface', surface: st.surface }
      : (OBJECT_BEHAVIOURS.find(b => b.value === st.behaviour) ?? OBJECT_BEHAVIOURS[0]!).behaviour;

    const terrainPieces = (img: RgbaImage) => {
      const frames: RgbaImage[] = [], pieces: Record<string, number> = {};
      for (const p of TERRAIN_PIECES) {
        const x = p.col * TERRAIN_CELL, y = p.row * TERRAIN_CELL;
        if (x + TERRAIN_CELL > img.width || y + TERRAIN_CELL > img.height) continue;
        const cell = cropRgba(img, x, y, TERRAIN_CELL, TERRAIN_CELL);
        let any = false; for (let i = 3; i < cell.data.length; i += 4) if (cell.data[i]! >= 128) { any = true; break; }
        if (!any) continue;
        pieces[p.name] = frames.length; frames.push(cell);
      }
      // a single 16x16 picture is just the fill
      if (!frames.length && img.width >= 1) { pieces['fill'] = 0; frames.push(cropRgba(img, 0, 0, TERRAIN_CELL, TERRAIN_CELL)); }
      return { frames, pieces };
    };

    /** stored frames for the chosen layout: one 16x16 fill, one pattern picture, or the sheet's pieces */
    const terrainFrames = (img: RgbaImage): { frames: RgbaImage[]; pieces: Record<string, number> } => {
      if (st.texMode === 'sheet') return terrainPieces(img);
      if (st.texMode === 'pattern') { const p = patternSize(img.width, img.height); return { frames: [cropRgba(img, 0, 0, p.w, p.h)], pieces: { fill: 0 } }; }
      return { frames: [cropRgba(img, 0, 0, TERRAIN_CELL, TERRAIN_CELL)], pieces: { fill: 0 } };
    };
    /** the fill picture the game will use (pattern or single tile) */
    const terrainFill = (): RgbaImage | undefined => {
      if (!quantSheet) return undefined;
      const t = terrainFrames(quantSheet); const i = t.pieces['fill'];
      return i === undefined ? undefined : t.frames[i];
    };
    let gamePreview: { image: RgbaImage; merged: number; sourceColours: number } | undefined;
    const updateGamePreview = () => {
      gamePreview = undefined;
      const fill = st.kind === 'terrain' ? terrainFill() : undefined;
      if (fill && o.p1) { try { gamePreview = previewTextureColours(o.p1, fill, st.surface, st.dither, undefined, ground); } catch { gamePreview = undefined; } }
    };

    function draft(withFrames: boolean): UserAsset {
      const a: UserAsset = {
        id: o.edit?.id ?? '', name: st.name.trim(), author: st.author.trim(), licence: st.licence, kind: st.kind,
        behaviour: behaviour(), anchor: st.anchor, dither: st.dither, frames: [],
        ...(st.transparent ? { transparent: st.transparent } : {}),
        ...(st.kind === 'object' && st.collision && behaviour().kind === 'obstacle' ? { collision: st.collision } : {}),
      };
      if (st.kind === 'terrain' && quantSheet) {
        const t = terrainFrames(quantSheet);
        a.pieces = t.pieces;
        if (withFrames) a.frames = t.frames.map(f => ({ png: rgbaToPngBase64(f), durationFrames: 1 }));
        a.anchor = { x: 0, y: 0 };
      } else if (withFrames && quantSheet) a.frames = [{ png: rgbaToPngBase64(quantSheet), durationFrames: 1 }];
      return a;
    }

    function refresh(images = true): void {
      behRow.hidden = st.kind !== 'object';
      surfRow.hidden = st.kind !== 'terrain';
      groundRow.hidden = st.kind !== 'terrain' || !o.p1;
      texModeRow.hidden = st.kind !== 'terrain';
      modeBtns.get('anchor')!.hidden = st.kind !== 'object';
      modeBtns.get('collision')!.hidden = st.kind !== 'object' || !st.behaviour.startsWith('obstacle');
      transSwatch.style.background = st.transparent ?? 'transparent';
      transText.textContent = st.transparent ?? 'none (uses the picture’s alpha)';
      hint.hidden = !!st.source;
      if (images) {
        if (st.source) {
          cropped = cropRgba(st.source, st.crop.x, st.crop.y, st.crop.w, st.crop.h);
          const { img, palette } = toIndexed(cropped, { ...(st.transparent ? { transparent: st.transparent } : {}), dither: st.dither, colours: st.colours });
          const b = behaviour();
          prepared = { id: 'draft', gameType: b.kind === 'obstacle' || b.kind === 'decoration' ? b.gameType : 0x0a, decoration: b.kind === 'decoration', img, palette, anchor: st.anchor };
          quantSheet = indexedToRgba(img, hardwareColours(palette, undefined));
          // transparent pixels stay transparent in the stored picture
          for (let i = 0; i < img.px.length; i++) if (!img.px[i]) quantSheet.data[i * 4 + 3] = 0;
        } else { cropped = undefined; prepared = undefined; quantSheet = undefined; }
        updateGamePreview();
        drawSource(); drawPreview();
      } else drawPreview();
      const a = draft(false);
      const p = checkDraft(a, cropped);
      if (st.kind === 'terrain' && cropped) p.warnings.push(...textureModeWarnings(st.texMode, cropped.width, cropped.height));
      errorsEl.textContent = p.errors.join('\n');
      warnEl.textContent = p.warnings.join('\n');
      colourWarnEl.textContent = gamePreview && gamePreview.merged > 0
        ? 'Colours merge in the game: ' + gamePreview.merged + ' of the picture\'s ' + gamePreview.sourceColours + ' colours share a game colour with another (the game\'s terrain colours are fixed per surface). Use colours closer to the surface\'s own, or fewer colours.'
        : '';
      saveBtn.disabled = p.errors.length > 0;
      updateBudget();
    }

    function updateBudget(): void {
      if (!prepared || !cropped) { budget.textContent = 'Budget: import a picture to see how much space it needs.'; return; }
      if (st.kind === 'terrain') {
        if (st.texMode === 'pattern' && quantSheet) {
          const p = patternSize(quantSheet.width, quantSheet.height);
          budget.textContent = 'Budget: ' + p.cols + 'x' + p.rows + ' repeating pattern = ' + p.cols * p.rows + ' game tile' + (p.cols * p.rows === 1 ? '' : 's') + ' (free terrain ids of this surface), ' + usedColours(prepared.img) + ' colours (one palette).';
        } else {
          const n = quantSheet ? Object.keys(terrainFrames(quantSheet).pieces).length : 0;
          budget.textContent = 'Budget: 1 game tile for the fill' + (n > 1 ? ' (' + (n - 1) + ' edge piece' + (n === 2 ? '' : 's') + ' kept with the asset; the game uses its own edges)' : '') + ', ' + usedColours(prepared.img) + ' colours (one palette).';
        }
        return;
      }
      try {
        const b = estimateObjectBudget(prepared, o.p1);
        budget.textContent = 'Budget: ' + b.width + 'x' + b.height + ' px, ' + b.colours + ' colours. Overhead view ' + b.overheadTiles + ' tiles'
          + (b.teeViewTiles !== undefined ? ', 3D tee view ' + b.teeViewTiles + ' tiles (' + (b.teeViewScales?.length ?? 0) + ' sizes)' : ', 3D tee view: needs the ROM')
          + '. About ' + b.totalTiles + ' of ~850 free sprite tiles, ~' + Math.ceil(b.p1Bytes / 100) / 10 + ' KB program ROM.';
      } catch (e) { budget.textContent = 'Budget: ' + (e as Error).message; }
    }

    function fitScale(w: number, hh: number, box = 340): number {
      const s = Math.min(box / w, box / hh);
      return s >= 1 ? Math.floor(s) : s;
    }

    function drawSource(): void {
      const s = st.source;
      if (!s) { srcCanvas.width = srcCanvas.height = 1; return; }
      srcScale = fitScale(s.width, s.height);
      const base = rgbaToCanvas(s);
      srcCanvas.width = Math.round(s.width * srcScale); srcCanvas.height = Math.round(s.height * srcScale);
      const ctx = srcCanvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(base, 0, 0, srcCanvas.width, srcCanvas.height);
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      const c = st.crop, k = srcScale;
      ctx.fillRect(0, 0, srcCanvas.width, c.y * k); ctx.fillRect(0, (c.y + c.h) * k, srcCanvas.width, srcCanvas.height);
      ctx.fillRect(0, c.y * k, c.x * k, c.h * k); ctx.fillRect((c.x + c.w) * k, c.y * k, srcCanvas.width, c.h * k);
      ctx.strokeStyle = '#ffd54f'; ctx.lineWidth = 1; ctx.strokeRect(c.x * k + .5, c.y * k + .5, c.w * k - 1, c.h * k - 1);
      if (st.kind === 'terrain' && st.texMode !== 'sheet') {
        // pattern / single: the 16x16 cells that become game tiles
        const p = st.texMode === 'pattern' ? patternSize(c.w, c.h) : { w: TERRAIN_CELL, h: TERRAIN_CELL };
        ctx.strokeStyle = 'rgba(255,255,255,.6)';
        for (let y = 0; y < p.h; y += TERRAIN_CELL) for (let x = 0; x < p.w; x += TERRAIN_CELL)
          ctx.strokeRect((c.x + x) * k + .5, (c.y + y) * k + .5, TERRAIN_CELL * k - 1, TERRAIN_CELL * k - 1);
      } else if (st.kind === 'terrain') {
        ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.font = '10px sans-serif'; ctx.fillStyle = '#fff';
        for (const p of TERRAIN_PIECES) {
          const x = (c.x + p.col * TERRAIN_CELL) * k, y = (c.y + p.row * TERRAIN_CELL) * k;
          ctx.strokeRect(x + .5, y + .5, TERRAIN_CELL * k - 1, TERRAIN_CELL * k - 1);
          if (k >= 3) ctx.fillText(p.name.replace('corner-', 'c-').replace('inner-', 'i-').replace('edge-', 'e-'), x + 2, y + 10);
        }
      }
    }

    function drawPreview(): void {
      if (!prepared || !quantSheet) { prevCanvas.width = prevCanvas.height = 1; info.textContent = ''; return; }
      // terrain: the fill as the game draws it (its fixed palette), tiled 2x2 to show the repeat
      let img = st.kind === 'object' ? previewObject(prepared, o.p1) : quantSheet;
      if (st.kind === 'terrain' && st.texMode !== 'sheet') {
        const f = gamePreview?.image ?? terrainFill();
        if (f) {
          const t = { width: f.width * 2, height: f.height * 2, data: new Uint8ClampedArray(f.width * f.height * 16) };
          for (let y = 0; y < t.height; y++) for (let x = 0; x < t.width; x++) {
            const s = ((y % f.height) * f.width + (x % f.width)) * 4, d = (y * t.width + x) * 4;
            for (let q = 0; q < 4; q++) t.data[d + q] = f.data[s + q]!;
          }
          img = t;
        }
      }
      prevScale = fitScale(img.width, img.height, 300);
      const base = rgbaToCanvas(img);
      prevCanvas.width = Math.round(img.width * prevScale); prevCanvas.height = Math.round(img.height * prevScale);
      const ctx = prevCanvas.getContext('2d')!; ctx.imageSmoothingEnabled = false;
      ctx.drawImage(base, 0, 0, prevCanvas.width, prevCanvas.height);
      const k = prevScale;
      if (st.kind === 'object') {
        const ax = (st.anchor.x + .5) * k, ay = (st.anchor.y + .5) * k;
        if (st.collision && st.behaviour.startsWith('obstacle')) {
          ctx.strokeStyle = '#ff5252'; ctx.lineWidth = 2;
          ctx.strokeRect((st.anchor.x + st.collision.x) * k, (st.anchor.y + st.collision.y) * k, st.collision.w * k, st.collision.h * k);
        }
        ctx.strokeStyle = '#00e5ff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(ax - 8, ay); ctx.lineTo(ax + 8, ay); ctx.moveTo(ax, ay - 8); ctx.lineTo(ax, ay + 8); ctx.stroke();
        info.textContent = 'Preview in the game’s colours' + (o.p1 ? '' : ' (approximate: no ROM loaded)') + '. Cyan cross = anchor (ground point); red box = collision.';
      } else {
        ctx.strokeStyle = 'rgba(255,255,255,.35)';
        for (let x = 0; x <= img.width; x += TERRAIN_CELL) { ctx.beginPath(); ctx.moveTo(x * k + .5, 0); ctx.lineTo(x * k + .5, prevCanvas.height); ctx.stroke(); }
        for (let y = 0; y <= img.height; y += TERRAIN_CELL) { ctx.beginPath(); ctx.moveTo(0, y * k + .5); ctx.lineTo(prevCanvas.width, y * k + .5); ctx.stroke(); }
        const where = gamePreview ? 'in the game’s colours for this surface' + (ground ? ' on ' + GROUND_NAMES[ground].toLowerCase() : '') : o.p1 ? 'in your colours (could not match game colours)' : 'in your colours (load the ROM to see the game’s colours)';
        info.textContent = st.texMode === 'sheet'
          ? 'Piece sheet, 16x16 pieces: row 1 nw/n/ne corners and edges, row 2 w/fill/e, row 3 sw/s/se, rows 4-5 inner corners. Only the fill piece is required; the game draws its own edges.'
          : st.texMode === 'pattern'
            ? 'Repeating pattern, shown 2x2 ' + where + '. Each 16x16 cell is one game tile; the pattern lines up across the map.'
            : 'Single tile, shown 2x2 ' + where + '.';
      }
    }

    // ---------- pointer interaction
    const pos = (c: HTMLCanvasElement, e: PointerEvent, k: number) => { const r = c.getBoundingClientRect(); return { x: (e.clientX - r.left) * (c.width / r.width) / k, y: (e.clientY - r.top) * (c.height / r.height) / k }; };
    let drag: { x: number; y: number } | undefined;
    srcCanvas.addEventListener('pointerdown', e => {
      if (!st.source) return;
      const p = pos(srcCanvas, e, srcScale);
      if (st.mode === 'transparent') {
        const x = Math.min(st.source.width - 1, Math.floor(p.x)), y = Math.min(st.source.height - 1, Math.floor(p.y)), i = (y * st.source.width + x) * 4;
        st.transparent = hexColour(st.source.data[i]!, st.source.data[i + 1]!, st.source.data[i + 2]!);
        refresh(); return;
      }
      st.mode = 'crop'; syncModes();
      drag = p; srcCanvas.setPointerCapture(e.pointerId);
    });
    srcCanvas.addEventListener('pointermove', e => {
      if (!drag || !st.source) return;
      const p = pos(srcCanvas, e, srcScale);
      st.crop = rectFromPoints(drag.x, drag.y, p.x, p.y, st.source.width, st.source.height);
      drawSource();
    });
    srcCanvas.addEventListener('pointerup', () => { if (drag) { drag = undefined; resetAnchor(); refresh(); } });

    let pdrag: { x: number; y: number } | undefined;
    prevCanvas.addEventListener('pointerdown', e => {
      if (!prepared || st.kind !== 'object') return;
      const p = pos(prevCanvas, e, prevScale);
      if (st.mode === 'collision') { pdrag = p; prevCanvas.setPointerCapture(e.pointerId); return; }
      st.mode = 'anchor'; syncModes();
      st.anchor = { x: Math.max(0, Math.min(prepared.img.width - 1, Math.floor(p.x))), y: Math.max(0, Math.min(prepared.img.height - 1, Math.floor(p.y))) };
      prepared.anchor = st.anchor; refresh(false);
    });
    prevCanvas.addEventListener('pointermove', e => {
      if (!pdrag || !prepared) return;
      const p = pos(prevCanvas, e, prevScale);
      const r = rectFromPoints(pdrag.x, pdrag.y, p.x, p.y, prepared.img.width, prepared.img.height);
      st.collision = { x: r.x - st.anchor.x, y: r.y - st.anchor.y, w: r.w, h: r.h };
      drawPreview();
    });
    prevCanvas.addEventListener('pointerup', () => { if (pdrag) { pdrag = undefined; refresh(false); } });

    // ---------- save
    async function save(): Promise<void> {
      const a = draft(true);
      const p = checkDraft(a, cropped);
      if (p.errors.length) { errorsEl.textContent = p.errors.join('\n'); return; }
      if (!a.id) a.id = o.library.freeId(slugId(a.name));
      saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
      try { finish(await o.library.save(a)); }
      catch (e) { errorsEl.textContent = e instanceof LibraryError ? e.message : 'Could not save: ' + (e as Error).message; saveBtn.disabled = false; saveBtn.textContent = 'Save asset'; }
    }

    // ---------- initial picture
    if (o.image) setSource(o.image);
    else if (editing) {
      try {
        const fillFrame = editing.kind === 'terrain' ? editing.frames[editing.pieces?.['fill'] ?? 0] : undefined;
        const fillImg = fillFrame ? pngBase64ToRgba(fillFrame.png) : undefined;
        if (editing.kind === 'terrain') { st.texMode = textureLayout(editing, fillImg); texModeSel.value = st.texMode; }
        if (editing.kind === 'terrain' && st.texMode !== 'sheet' && fillImg) setSource(fillImg, true);
        else if (editing.kind === 'terrain' && editing.pieces) {
          // rebuild the sheet from the stored pieces
          const sheet = { width: 3 * TERRAIN_CELL, height: 5 * TERRAIN_CELL, data: new Uint8ClampedArray(3 * TERRAIN_CELL * 5 * TERRAIN_CELL * 4) };
          for (const pc of TERRAIN_PIECES) {
            const fi = editing.pieces[pc.name]; const f = fi === undefined ? undefined : editing.frames[fi]; if (!f) continue;
            const img = pngBase64ToRgba(f.png);
            for (let y = 0; y < TERRAIN_CELL; y++) for (let x = 0; x < TERRAIN_CELL; x++) {
              const s = (y * img.width + x) * 4, d = ((pc.row * TERRAIN_CELL + y) * sheet.width + pc.col * TERRAIN_CELL + x) * 4;
              for (let k = 0; k < 4; k++) sheet.data[d + k] = img.data[s + k] ?? 0;
            }
          }
          setSource(sheet, true);
        } else if (editing.frames[0]) setSource(pngBase64ToRgba(editing.frames[0].png), true);
      } catch (e) { errorsEl.textContent = 'Could not read the stored picture: ' + (e as Error).message; }
    } else refresh();
    srcBox.focus();
  });
}
