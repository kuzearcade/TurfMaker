/** The editor screen: top bar, palette, map, inspector, hole strip, dialogs. */
import { h, replace, announce, clear } from './dom';
import { openAbout } from './about';
import { schemeToggle } from './color-scheme';
import { Store, type ToolId, type PaletteFilter, type OpenCourse } from './store';
import type { Ports, CatalogueItem, Issue } from './ports';
import { Viewport } from './viewport';
import { HolePatch, MetaPatch, ReplaceHole, TerrainBatch, CompositeCommand, type Command } from './commands';
import { courseToXml, courseFromXml } from '../core/xml/course-xml';
import { type Course, type Hole, emptyCourse } from '../core/model/course';
import { starterHole, type TemplateWords } from './template';
import { openExportDialog } from './export-dialog';
import { download, pickFile, dropZone, safeFileName } from './files';
import { saveProject, listProjects, deleteProject, forgetRom } from './persist';
import { validateCourse, romObjectCounter } from './validate';
import { NAME_RULES, normaliseName, checkName, NAME_ALLOWED_TEXT } from './names';
import { bindShortcuts, prettyKeys, type Shortcut } from './shortcuts';
import { fillRect, mirrorClipboard } from './tools-core';
import { cellIndex, estimateYardage } from './units';
import { openArtworkPanel } from './artwork-panel';
import { openThirdParty } from './third-party';
import { groupThirdParty, thirdPartyGroup } from './third-party-groups';
import { openMusic, songOptions, type MusicDeps } from './music';
import { openThumbnailDialog } from './thumbnail-dialog';
import { bindMenus } from './menus';
import { openEmulatorPanel } from '../emu/panel';
import { mountPreview, previewPortsFromRom, type PreviewHandle, type PreviewPorts } from '../preview';
import type { RomSet } from '../core/rom/romset';
import type { AssetLibrary } from '../core/library';
import { openReadyMade, openSaveSet, openSetTabs } from './course-sets';
import { courseSetFromXml, isCourseSetXml, MAX_SET_XML_BYTES, type CourseSet } from '../core/xml/set-xml';
import { embedUsedAssets, importEmbeddedAssets, sameEmbeds } from './custom-assets';
import { romMaker } from './quick-rom';
import { playtestPorts } from './preview-image';
import { openRandomizer } from './randomizer';
import { createTutorialHost, type TutorialHost } from './tutorial-host';

const TOOLS: { id: ToolId; label: string; icon: string; keys: string }[] = [
  { id: 'paint', label: 'Paint terrain', icon: '🖌', keys: 'b' },
  { id: 'rect', label: 'Rectangle', icon: '▭', keys: 'r' },
  { id: 'fill', label: 'Fill area', icon: '🪣', keys: 'f' },
  { id: 'eraser', label: 'Eraser', icon: '⌫', keys: 'e' },
  { id: 'slope', label: 'Green slope', icon: '⛰', keys: 'k' },
  { id: 'eyedropper', label: 'Pick terrain', icon: '💧', keys: 'i' },
  { id: 'select', label: 'Select / move', icon: '➤', keys: 'v' },
  { id: 'object', label: 'Place object', icon: '🌳', keys: 'o' },
  { id: 'ruler', label: 'Ruler (yards)', icon: '📏', keys: 'u' },
  { id: 'pan', label: 'Pan', icon: '✋', keys: 'h' },
];
const FILTERS: [PaletteFilter, string][] = [['all', 'All'], ['usa', 'USA'], ['germany', 'Germany'], ['japan', 'Japan'], ['australia', 'Australia'], ['custom', 'Custom'], ['packs', 'Packs']];
const AUTOSAVE_MS = 1500;

export interface EditorOptions { rom: RomSet | null; ports: Ports; onForgetRom?: () => void; initialCourse?: Course; library?: AssetLibrary }

const EMBED_KEY = 'ntm.embedAssets';
/** 'Embed my assets' save option (default on), remembered on this device. */
export function embedAssetsOption(): boolean { try { return localStorage.getItem(EMBED_KEY) !== '0'; } catch { return true; } }
function setEmbedAssetsOption(on: boolean): void { try { localStorage.setItem(EMBED_KEY, on ? '1' : '0'); } catch { /* private mode */ } }

export function mountEditor(root: HTMLElement, opts: EditorOptions): Store {
  const { ports } = opts;
  const store = new Store();
  const live = h('div', { id: 'status-live', class: 'status-live', role: 'status', 'aria-live': 'polite' });
  const hoverText = h('span', { class: 'hover-text' });

  // ---------------------------------------------------------------- top bar
  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Open courses' });
  const undoBtn = h('button', { type: 'button', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', onclick: () => doUndo() }, '↶');
  const redoBtn = h('button', { type: 'button', title: 'Redo (Ctrl+Shift+Z)', 'aria-label': 'Redo', onclick: () => doRedo() }, '↷');
  const issuesBtn = h('button', { type: 'button', class: 'issues-btn', 'data-tut': 'checks-btn', onclick: () => issuesPanel.scrollIntoView({ behavior: 'smooth' }) }, 'Checks');
  const embedBox = h('input', { type: 'checkbox', checked: embedAssetsOption(), 'data-testid': 'embed-assets', onchange: () => { setEmbedAssetsOption(embedBox.checked); announce(embedBox.checked ? 'Saved courses include your custom assets.' : 'Saved courses only refer to your custom assets by name.'); } }) as HTMLInputElement;
  const embedToggle = h('label', { class: 'menu-check', role: 'menuitemcheckbox', title: 'Put the custom objects and textures this course uses into the saved file, so it opens anywhere' }, embedBox, ' Embed my assets when saving');
  const menu = h('details', { class: 'menu', 'data-tut': 'file-menu' },
    h('summary', { 'aria-label': 'File menu' }, 'File'),
    h('div', { class: 'menu-items', role: 'menu' },
      menuItem('New course', 'Ctrl+Alt+N', () => newCourse()),
      menuItem('Open course XML…', 'Ctrl+O', () => void openFile()),
      menuItem('Paste course XML…', '', () => pasteDialog()),
      menuItem('Save course XML', 'Ctrl+S', () => saveCourse()),
      menuItem('Open course set…', '', () => void openFile()),
      menuItem('Save course set…', '', () => saveSet()),
      menuItem('Ready-made course sets…', '', () => openReadyMade({ dialog, open: s => void openSet(s), ...(opts.rom ? { maker: (s: CourseSet) => romMaker(opts.rom!, s, false) } : {}) })),
      embedToggle,
      h('hr'),
      menuItem('Third Party Content…', '', () => thirdPartyDialog()),
      menuItem('Music…', '', () => musicDialog()),
      opts.library ? menuItem('Asset library…', '', () => void openLibrary()) : null,
      opts.library ? menuItem('New custom object…', '', () => void newAsset('object')) : null,
      opts.library ? menuItem('New terrain texture…', '', () => void newAsset('terrain')) : null,
      menuItem('Theme manager…', '', () => void openThemes()),
      opts.library ? h('hr') : null,
      menuItem('Restore autosaved course…', '', () => void restoreDialog()),
      menuItem('Import an original hole…', '', () => importHoleDialog()),
      menuItem('Randomize hole…', '', () => randomizeDialog()),
      menuItem('Course settings…', '', () => settingsDialog()),
      menuItem('Course artwork…', '', () => openArtwork()),
      menuItem('Course thumbnail…', '', () => openThumbnail()),
      menuItem('Test in emulator…', '', () => openEmu()),
      h('hr'),
      menuItem('Keyboard shortcuts', '?', () => helpDialog()),
      opts.rom ? menuItem('Forget the ROM saved on this device', '', () => void (async () => { await forgetRom(); announce('The remembered ROM was removed from this device.'); opts.onForgetRom?.(); })()) : null));
  // own class: tests and styles address the File menu as details.menu
  const helpMenu: HTMLDetailsElement = h('details', { class: 'menu-help', 'data-tut': 'help-menu' },
    h('summary', { 'aria-label': 'Help menu' }, 'Help'),
    h('div', { class: 'menu-items', role: 'menu' },
      menuItem('Tutorial: build your first hole', '', () => tutorial.start(), () => helpMenu),
      menuItem('Keyboard shortcuts', '?', () => helpDialog(), () => helpMenu),
      h('hr'),
      menuItem('About Turf Maker', '', () => openAbout('about'), () => helpMenu),
      menuItem('Credits', '', () => openAbout('credits'), () => helpMenu),
      menuItem('Legal', '', () => openAbout('legal'), () => helpMenu)));
  const exportBtn = h('button', { type: 'button', class: 'primary', 'data-tut': 'export', disabled: !opts.rom, title: opts.rom ? 'Build a ROM set with your courses' : 'Load your turfmast.zip to export',
    onclick: () => { if (opts.rom) void openExportDialog({ store, rom: opts.rom, goto: (tab, hole) => { store.activate(tab); store.setHole(hole); } }); } }, 'Export ROM…');
  const top = h('header', { class: 'topbar' },
    h('span', { class: 'brand' }, 'Turf Maker'), menu, helpMenu, undoBtn, redoBtn, tabs,
    h('button', { type: 'button', class: 'new-tab', 'aria-label': 'New course tab', title: 'New course', onclick: () => newCourse() }, '+'),
    h('span', { class: 'spacer' }),
    schemeToggle(),
    h('button', { type: 'button', onclick: () => settingsDialog() }, 'Course settings'), issuesBtn,
    h('button', { type: 'button', 'data-tut': 'emu', disabled: !opts.rom, title: opts.rom ? 'Play your course in the emulator' : 'Load your turfmast.zip first', onclick: () => openEmu() }, 'Test ▶'), exportBtn);

  bindMenus([menu, helpMenu]);

  function menuItem(label: string, keys: string, run: () => void, owner: () => HTMLDetailsElement = () => menu): HTMLElement {
    return h('button', { type: 'button', role: 'menuitem', onclick: () => { owner().open = false; run(); } }, h('span', {}, label), keys ? h('kbd', {}, keys) : null);
  }

  // ---------------------------------------------------------------- left: tools + palette
  const toolBtns = new Map<ToolId, HTMLButtonElement>();
  const toolbar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Tools' },
    TOOLS.map(t => { const b = h('button', { type: 'button', class: 'tool', 'data-tut': 'tool-' + t.id, title: t.label + ' (' + t.keys.toUpperCase() + ')', 'aria-label': t.label, 'aria-pressed': 'false', onclick: () => store.setTool(t.id) }, t.icon); toolBtns.set(t.id, b); return b; }));
  const sizeOut = h('output', { for: 'brush-size' }, '1');
  const sizeInput = h('input', { type: 'range', id: 'brush-size', min: '1', max: '16', value: '1', oninput: () => { store.brushSize = Number(sizeInput.value); sizeOut.textContent = sizeInput.value; viewport.request(); } }) as HTMLInputElement;
  const filterBar = h('div', { class: 'filters', role: 'tablist', 'aria-label': 'Show content from' });
  const paletteList = h('div', { class: 'palette-list', 'data-tut': 'palette' });
  // auto-tiling options: edges on/off, per-course style, green slope brush settings
  const autoStatus = h('small', { class: 'muted' }, ports.surfacePainter ? ' (loading…)' : ' (not available)');
  const autoBox = h('input', { type: 'checkbox', checked: true, disabled: !ports.surfacePainter, onchange: () => { store.autotile = autoBox.checked; announce(autoBox.checked ? 'Automatic edges on.' : 'Automatic edges off: brushes paint single terrain pieces.'); } }) as HTMLInputElement;
  const styleSel = h('select', { 'aria-label': 'Edge style', onchange: () => { store.paintStyle = styleSel.value === 'mix' ? 'mix' : Number(styleSel.value); } },
    h('option', { value: 'mix' }, 'Mix all courses'), h('option', { value: '0' }, 'USA style'), h('option', { value: '1' }, 'Germany style'),
    h('option', { value: '2' }, 'Japan style'), h('option', { value: '3' }, 'Australia style')) as HTMLSelectElement;
  const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const ARROWS = ['↑', '↗', '↗', '↗', '→', '↘', '↘', '↘', '↓', '↙', '↙', '↙', '←', '↖', '↖', '↖'];
  const slopeDirSel = h('select', { 'aria-label': 'Slope direction (downhill)', onchange: () => { store.slopeDir = Number(slopeDirSel.value); } },
    COMPASS.map((c, i) => h('option', { value: String(i) }, ARROWS[i] + ' ' + c))) as HTMLSelectElement;
  const slopeOut = h('output', {}, '1');
  const slopeStr = h('input', { type: 'range', min: '0', max: '3', value: '1', 'aria-label': 'Slope strength', oninput: () => { store.slopeStrength = Number(slopeStr.value); slopeOut.textContent = slopeStr.value; } }) as HTMLInputElement;
  const slopeOpts = h('div', { class: 'slope-opts', hidden: true },
    h('label', {}, 'Downhill ', slopeDirSel), h('label', {}, 'Strength ', slopeOut, slopeStr),
    h('p', { class: 'muted small' }, 'Paint on a green to tilt it; strength 0 makes it flat.'));
  const autoOpts = h('div', { class: 'auto-opts' },
    h('label', { class: 'check', 'data-tut': 'auto-edges', title: 'Solid-ground brushes pick matching edge and corner pieces, like the original courses' }, autoBox, ' Automatic edges', autoStatus),
    h('label', {}, 'Style ', styleSel), slopeOpts);
  void ports.surfacePainter?.ready.then(p => { store.autotileReady = !!p; autoStatus.textContent = p ? '' : ' (not available)'; if (!p) { autoBox.checked = false; autoBox.disabled = true; } });
  const left = h('aside', { class: 'left', 'aria-label': 'Tools and palette', 'data-tut-anchor': '' }, toolbar,
    h('label', { class: 'brush-size', for: 'brush-size' }, 'Brush size ', sizeOut), sizeInput, autoOpts, filterBar, paletteList);

  function renderFilters(): void {
    replace(filterBar, FILTERS.map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(store.filter === id), class: store.filter === id ? 'on' : '',
      onclick: () => { store.filter = id; renderFilters(); renderPalette(); } }, label)));
  }
  function matchesFilter(i: CatalogueItem): boolean {
    const f = store.filter;
    if (f === 'all') return true;
    if (f === 'custom') return i.source === 'custom';
    if (f === 'packs') return i.source === 'pack';
    return i.source === f || i.source === 'shared';
  }
  let templateWords: TemplateWords | undefined;
  const THIRD_PARTY = 'Third Party Content';
  const openFamilies = new Set<string>();
  // Third Party Content and its categories start folded away; picking one of its objects (also in its own window) opens both
  const openThird = new Set<string>();
  let thirdOpen = false, thirdPicked: string | undefined;
  function renderPalette(): void {
    const items = ports.catalogue.items().filter(i => i.group !== 'theme' && matchesFilter(i));
    const groups: [string, CatalogueItem[]][] = [
      ['Terrain', items.filter(i => i.group === 'terrain')],
      ['Course markers', items.filter(i => i.group === 'special')],
      ['Objects', items.filter(i => i.group === 'object' && !i.thirdParty)],
    ];
    const third = items.filter(i => i.group === 'object' && i.thirdParty);
    if (third.length) groups.push([THIRD_PARTY, third]);
    const picked = third.find(i => i.id === store.objectBrush?.id)?.id;
    if (picked && picked !== thirdPicked) { thirdOpen = true; openThird.add(thirdPartyGroup(picked)); }
    thirdPicked = picked;
    const body = (title: string, list: CatalogueItem[]): Node => {
      if (!list.length) return h('p', { class: 'muted small' }, store.filter === 'custom' ? (opts.library ? 'No custom assets yet: File → New custom object… or New terrain texture….' : 'Custom assets need your ROM loaded.') : 'Nothing here yet.');
      if (title === THIRD_PARTY) return h('div', {}, groupThirdParty(list).map(([name, items]) => {
        const d = h('details', { class: 'family', ...(openThird.has(name) ? { open: true } : {}) },
          h('summary', {}, name + ' (' + items.length + ')'), h('div', { class: 'swatches' }, items.map(i => swatch(i)))) as HTMLDetailsElement;
        d.addEventListener('toggle', () => { if (!d.isConnected) return; if (d.open) openThird.add(name); else openThird.delete(name); });
        return d;
      }));
      if (title !== 'Terrain') return h('div', { class: 'swatches' }, list.map(i => swatch(i)));
      // terrain: one section per family; the solid brushes stay open, the piece families fold away
      const fams = new Map<string, CatalogueItem[]>();
      for (const i of list) { const f = i.family ?? 'Solid ground'; (fams.get(f) ?? fams.set(f, []).get(f)!).push(i); }
      return h('div', {}, [...fams].map(([f, items]) => {
        const hasSel = items.some(i => store.brush?.id === i.id);
        const open = f === 'Solid ground' || f === 'Custom textures' || f.startsWith('Pack: ') || hasSel || openFamilies.has(f);
        const d = h('details', { class: 'family', ...(open ? { open: true } : {}) },
          h('summary', {}, f + ' (' + items.length + ')'), h('div', { class: 'swatches' }, items.map(i => swatch(i)))) as HTMLDetailsElement;
        d.addEventListener('toggle', () => { if (d.open) openFamilies.add(f); else openFamilies.delete(f); });
        return d;
      }));
    };
    const section = (title: string, list: CatalogueItem[]): HTMLElement => {
      if (title !== THIRD_PARTY) return h('section', { class: 'palette-group' }, h('h3', {}, title), body(title, list));
      const d = h('details', { class: 'fold', ...(thirdOpen ? { open: true } : {}) }, h('summary', {}, h('h3', {}, title + ' (' + list.length + ')')), body(title, list)) as HTMLDetailsElement;
      d.addEventListener('toggle', () => { if (d.isConnected) thirdOpen = d.open; });
      return h('section', { class: 'palette-group' }, d);
    };
    // emptying the list would send the sidebar back to its top (Chrome): keep its place
    const bar = paletteList.parentElement, top = bar?.scrollTop ?? 0;
    replace(paletteList, groups.map(([title, list]) => section(title, list)),
      ports.catalogue.items().some(i => i.placeholder) ? h('p', { class: 'muted small' }, 'Placeholder brushes: real terrain and objects appear here once the game data readers are connected.') : null);
    if (bar && bar.scrollTop !== top) bar.scrollTop = top;
  }
  function swatch(i: CatalogueItem): HTMLElement {
    const selected = i.group === 'terrain' ? store.brush?.id === i.id : store.objectBrush?.id === i.id;
    const thumb = i.thumbnail?.();
    const icon = h('span', { class: 'sw-icon', style: { background: i.color ?? '#666' } });
    if (thumb) { const c = h('canvas', { width: 32, height: 32 }) as HTMLCanvasElement; const g = c.getContext('2d')!; if (i.thirdParty && thumb instanceof HTMLCanvasElement) { const s = 32 / Math.max(thumb.width, thumb.height, 32); g.drawImage(thumb, (32 - thumb.width * s) / 2, 32 - thumb.height * s, thumb.width * s, thumb.height * s); } else g.drawImage(thumb, 0, 0, 32, 32); replace(icon, c); }
    return h('button', { type: 'button', class: 'swatch' + (selected ? ' on' : ''), 'aria-pressed': String(selected), title: i.name,
      'data-surface': i.group === 'terrain' && (i.family ?? 'Solid ground') === 'Solid ground' && i.surface !== undefined && i.source !== 'custom' && i.source !== 'pack' ? String(i.surface) : undefined, 'data-special': i.special, 'data-tree': i.group === 'object' && !i.thirdParty && i.objectType !== undefined && [0xa, 5, 4, 0xc].includes(i.objectType) ? '' : undefined,
      onclick: () => {
        if (i.group === 'terrain') { store.brush = i; if (!['paint', 'rect', 'fill'].includes(store.tool)) store.setTool('paint'); }
        else { store.objectBrush = i; store.setTool('object'); }
        renderPalette(); announce(i.name + ' selected.');
      } }, icon, h('span', { class: 'sw-name' }, i.name));
  }

  // ---------------------------------------------------------------- centre: map
  const mapHost = h('div', { class: 'map-host', 'data-tut': 'map' });
  const minimap = h('canvas', { class: 'minimap', 'data-tut': 'minimap', width: 180, height: 240, 'aria-label': 'Minimap: click to move the view' }) as HTMLCanvasElement;
  const groundBox = h('input', { type: 'checkbox', checked: true, 'data-testid': 'ground-colours', onchange: () => { if (ports.ground) ports.ground.enabled = groundBox.checked; refreshMap(); } }) as HTMLInputElement;
  const groundToggle = h('label', { class: 'check', hidden: true, title: 'Show the ground of this hole\'s theme as the game does; off = the normal green' }, groundBox, ' Ground colours');
  const zoomBar = h('div', { class: 'zoombar', 'data-tut': 'zoom' },
    h('button', { type: 'button', 'aria-label': 'Zoom in', title: 'Zoom in (+)', onclick: () => viewport.zoomBy(1.25) }, '+'),
    h('button', { type: 'button', 'aria-label': 'Zoom out', title: 'Zoom out (-)', onclick: () => viewport.zoomBy(0.8) }, '−'),
    h('button', { type: 'button', 'aria-label': 'Fit hole', title: 'Fit hole (0)', onclick: () => viewport.fit() }, '⤢'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: true, onchange: (e: Event) => { store.grid = (e.target as HTMLInputElement).checked; viewport.request(); } }), ' Grid'), groundToggle);
  // playtest mode: the shot-physics preview (src/preview) replaces the map for the current hole
  const playHost = h('div', { class: 'play-host', hidden: true });
  const editTab = h('button', { type: 'button', role: 'tab', 'aria-selected': 'true', class: 'on', onclick: () => setPlaytest(false) }, 'Edit');
  const playTab = h('button', { type: 'button', role: 'tab', 'aria-selected': 'false', disabled: !opts.rom, title: opts.rom ? 'Play this hole with the game\'s shot physics (arrows aim/club, Q/E curve, Space swing, R restart)' : 'Load your turfmast.zip to playtest',
    onclick: () => setPlaytest(true) }, 'Playtest ⛳');
  const modeTabs = h('div', { class: 'mode-tabs', role: 'tablist', 'aria-label': 'Mode', 'data-tut': 'mode' }, editTab, playTab);
  const statusBar = h('footer', { class: 'statusbar' }, hoverText, live);
  const centre = h('section', { class: 'centre', 'aria-label': 'Map' }, modeTabs, mapHost, playHost, zoomBar, statusBar);
  let playtest: PreviewHandle | undefined;
  let previewPorts: PreviewPorts | undefined;
  /** plain fill word per surface (the catalogue's fill brushes) for custom-texture cells */
  function surfaceFill(s: number): number | undefined {
    return ports.catalogue.items().find(i => i.id.startsWith('game:terrain/fill/') && i.surface === s && i.terrainWord !== undefined)?.terrainWord;
  }
  function playtestOptions(): { slotCourse?: number } {
    const c = store.course; const s = c?.meta.preferredSlot;
    return s !== undefined ? { slotCourse: s } : {};
  }
  function setPlaytest(on: boolean): void {
    if (on && !opts.rom) return;
    const hole = store.course?.holes[store.holeIndex];
    if (on && !hole) return;
    playtest?.destroy(); playtest = undefined;
    replace(playHost);
    editTab.classList.toggle('on', !on); playTab.classList.toggle('on', on);
    editTab.setAttribute('aria-selected', String(!on)); playTab.setAttribute('aria-selected', String(on));
    mapHost.hidden = on; zoomBar.hidden = on; playHost.hidden = !on;
    document.body.classList.toggle('playtesting', on);
    if (on) {
      try {
        previewPorts ??= { ...previewPortsFromRom(opts.rom!), ...playtestPorts(opts.rom!, () => store.course, () => playtestOptions().slotCourse,
          opts.library ? (ref: string) => opts.library!.resolve(ref) : undefined, surfaceFill),
          ...(ports.ground ? { mapTiles: (theme: string) => ports.ground!.tiles(theme) } : {}) };
        playtest = mountPreview(playHost, previewPorts, hole!, playtestOptions());
        (playHost.querySelector('.ntm-pv') as HTMLElement | null)?.focus();
        announce('Playtest: hole ' + (store.holeIndex + 1) + '. Arrows aim and pick the club, Q/E curve, Space swings, R restarts.');
      } catch (e) {
        replace(playHost, h('p', { class: 'error' }, 'Could not start the playtest: ' + (e as Error).message));
      }
    } else viewport.request();
    tutorial.playtestChanged(on);
  }

  // ---------------------------------------------------------------- right: minimap, inspector, checks
  const holePanel = h('div', { class: 'panel' });
  const selPanel = h('div', { class: 'panel' });
  const issuesPanel = h('div', { class: 'panel issues', 'aria-label': 'Course checks', 'data-tut': 'checks' });
  const right = h('aside', { class: 'right', 'aria-label': 'Inspector', 'data-tut-anchor': '' }, minimap, holePanel, selPanel, issuesPanel);

  // ---------------------------------------------------------------- bottom: hole strip
  const strip = h('nav', { class: 'strip', 'aria-label': 'Holes', 'data-tut': 'strip' });
  const thumbs: HTMLCanvasElement[] = [];

  const shell = h('div', { class: 'editor' }, top, left, centre, right, strip);
  replace(root, shell);
  const viewport = new Viewport(store, ports, mapHost, minimap);
  viewport.onHover = t => { hoverText.textContent = t; };
  viewport.onViewChange = () => tutorial.viewChanged();
  store.cellToClient = (x, y) => viewport.cellToClient(x, y);
  const tutorial: TutorialHost = createTutorialHost({
    store, ports, hasRom: !!opts.rom,
    view: { zoomBy: f => viewport.zoomBy(f), fit: () => viewport.fit() },
    setPlaytest: on => setPlaytest(on), isPlaytesting: () => !!playtest,
    save: () => saveCourseAsync(), resize: (w, hh) => resizeHole(w, hh),
    validate: c => validateCourse(c, ports.validator, ports.catalogue.eraseWord, objectCounter ? { objectCount: objectCounter } : {}),
    openExport: () => { if (opts.rom) void openExportDialog({ store, rom: opts.rom, goto: (tab, hole) => { store.activate(tab); store.setHole(hole); } }); },
    openEmulator: () => openEmu(),
    dialog: (title, body, buttons) => dialog(title, body, buttons),
  });
  const pendingThumbs = new Set<number>();
  let thumbFrame = 0;
  viewport.onBitmapChange = hi => {
    pendingThumbs.add(hi);
    if (!thumbFrame) thumbFrame = requestAnimationFrame(() => { thumbFrame = 0; for (const i of pendingThumbs) drawThumb(i); pendingThumbs.clear(); });
  };
  /** redraw every hole picture (ground colours or library assets changed) */
  function refreshMap(): void {
    viewport.invalidateAll();
    updateGroundToggle();
    store.course?.holes.forEach((_, i) => viewport.onBitmapChange(i));
  }
  function updateGroundToggle(): void {
    const theme = store.course?.holes[store.holeIndex]?.theme;
    groundToggle.hidden = !(theme && ports.ground?.kindOf(theme));
  }
  dropZone(document.body, f => void openCourseFile(f));

  // ---------------------------------------------------------------- render functions
  function renderTabs(): void {
    replace(tabs, store.courses.map((oc, i) => {
      const sel = i === store.active;
      return h('div', { class: 'tab' + (sel ? ' on' : '') },
        h('button', { type: 'button', role: 'tab', 'aria-selected': String(sel), onclick: () => store.activate(i) }, (oc.dirty ? '● ' : '') + oc.course.meta.name),
        // closing the only course opens a new one, so on an untouched new course the button would do nothing
        store.courses.length === 1 && oc.blank && !oc.dirty && !oc.undo.length ? null
          : h('button', { type: 'button', class: 'close', 'aria-label': 'Close ' + oc.course.meta.name, onclick: () => closeTab(i) }, '×'));
    }));
    undoBtn.disabled = !store.canUndo(); redoBtn.disabled = !store.canRedo();
  }

  function renderStrip(): void {
    const c = store.course; clear(strip); thumbs.length = 0;
    if (!c) return;
    c.holes.forEach((hole, i) => {
      const cv = h('canvas', { width: 28, height: 64, 'aria-hidden': 'true' }) as HTMLCanvasElement;
      thumbs[i] = cv;
      strip.appendChild(h('button', { type: 'button', class: 'hole-card' + (i === store.holeIndex ? ' on' : ''), 'aria-current': i === store.holeIndex ? 'true' : 'false',
        'aria-label': 'Hole ' + (i + 1) + ', par ' + hole.par, onclick: () => store.setHole(i) }, cv, h('span', { class: 'num' }, String(i + 1)), h('span', { class: 'par' }, 'Par ' + hole.par)));
      drawThumb(i);
    });
  }
  function drawThumb(i: number): void {
    const cv = thumbs[i]; const bm = viewport.bitmap(i); if (!cv || !bm) return;
    const g = cv.getContext('2d')!; g.fillStyle = '#0b0d0e'; g.fillRect(0, 0, cv.width, cv.height);
    const s = Math.min(cv.width / bm.width, cv.height / bm.height);
    g.drawImage(bm, (cv.width - bm.width * s) / 2, (cv.height - bm.height * s) / 2, bm.width * s, bm.height * s);
  }

  function field(label: string, input: HTMLElement, hint?: HTMLElement | string): HTMLElement {
    const id = 'f-' + Math.random().toString(36).slice(2, 8);
    input.id = id;
    return h('div', { class: 'field' }, h('label', { for: id }, label), input, hint ? (typeof hint === 'string' ? h('small', {}, hint) : hint) : null);
  }

  function renderHolePanel(): void {
    const c = store.course; const hole = c?.holes[store.holeIndex];
    if (!c || !hole) { clear(holePanel); return; }
    const hi = store.holeIndex;
    const name = h('input', { type: 'text', value: hole.name, maxlength: '40', oninput: () => store.exec(new HolePatch('Rename hole', hi, c, { name: name.value }, 'name' + hi)) }) as HTMLInputElement;
    const par = h('select', { onchange: () => store.exec(new HolePatch('Change par', hi, c, { par: Number(par.value) })) },
      [3, 4, 5].map(p => h('option', { value: String(p), selected: hole.par === p }, String(p)))) as HTMLSelectElement;
    const wind = h('input', { type: 'checkbox', checked: hole.wind.enabled, onchange: () => store.exec(new HolePatch('Wind', hi, c, { wind: { enabled: wind.checked } })) }) as HTMLInputElement;
    const themes = ports.catalogue.items().filter(i => i.group === 'theme');
    const theme = h('select', { onchange: () => store.exec(new HolePatch('Theme', hi, c, { theme: theme.value })) },
      themes.filter(t => !t.thirdParty).map(t => h('option', { value: t.id, selected: hole.theme === t.id }, t.name)),
      themes.some(t => t.thirdParty) ? h('optgroup', { label: 'Third Party Content' }, themes.filter(t => t.thirdParty).map(t => h('option', { value: t.id, selected: hole.theme === t.id }, t.name))) : null,
      // a custom theme that is not in the library (deleted, or a course from someone else without it embedded)
      themes.some(t => t.id === hole.theme) ? null : h('option', { value: hole.theme, selected: true }, 'Missing theme: ' + hole.theme)) as HTMLSelectElement;
    const themesBtn = h('button', { type: 'button', class: 'small', 'data-testid': 'open-themes', title: 'Make your own sky and horizon, import or export themes', onclick: () => void openThemes() }, 'Themes…');
    const autoYards = Math.round(estimateYardage(hole));
    const yards = h('input', { type: 'number', min: '1', max: '999', value: hole.yardage !== undefined ? String(hole.yardage) : '', placeholder: String(autoYards),
      oninput: () => { const n = Math.round(Number(yards.value)); store.exec(new HolePatch('Yardage', hi, c, { yardage: yards.value === '' || !Number.isFinite(n) ? undefined : Math.min(999, Math.max(1, n)) }, 'yards' + hi)); } }) as HTMLInputElement;
    const perHole = c.themes?.music === 'custom';
    const holeMusic = h('select', { 'data-testid': 'hole-music', onchange: () => { const v = holeMusic.value;
      store.exec(new HolePatch('Hole music', hi, c, v.startsWith('song:') ? { song: v.slice(5) } : { song: undefined, ...(perHole ? { music: v === '' ? undefined : Number(v) as 0 | 1 | 2 | 3 } : {}) })); } },
      h('option', { value: '', selected: hole.music === undefined && !hole.song }, perHole && !c.themes?.song ? 'Same as the scenery theme' : 'As set for the course'),
      perHole ? ['USA', 'Germany', 'Japan', 'Australia'].map((n, i) => h('option', { value: String(i), selected: hole.music === i && !hole.song }, n)) : null,
      songOptions(opts.library, hole.song)) as HTMLSelectElement;
    const notes = h('textarea', { rows: '2', oninput: () => store.exec(new HolePatch('Notes', hi, c, { notes: notes.value }, 'notes' + hi)) }, hole.notes) as HTMLTextAreaElement;
    const w = h('input', { type: 'number', min: '4', max: '1024', value: String(hole.width) }) as HTMLInputElement;
    const ht = h('input', { type: 'number', min: '4', max: '1024', value: String(hole.height) }) as HTMLInputElement;
    replace(holePanel, h('h2', {}, 'Hole ' + (hi + 1)),
      tut(field('Name', name), 'hole-name'), tut(field('Par', par), 'hole-par'), field('Theme (backdrop, sky and colours)', theme, themesBtn),
      field('Music', holeMusic, h('button', { type: 'button', class: 'small', 'data-testid': 'open-music', title: 'Listen to songs, import your own', onclick: () => musicDialog() }, 'Music…')),
      field('Yardage shown in the game', yards, 'Empty = automatic (' + autoYards + ' y, straight line from the tee to the middle of the pins).'),
      h('label', { class: 'check', 'data-tut': 'hole-wind' }, wind, ' Wind on this hole'),
      h('div', { class: 'row', 'data-tut': 'size' }, field('Width (cells)', w), field('Height (cells)', ht),
        h('button', { type: 'button', class: 'small', onclick: () => resizeHole(Number(w.value), Number(ht.value)) }, 'Resize')),
      field('Notes', notes),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'small', disabled: !ports.holes.list().length, title: ports.holes.list().length ? '' : 'Available once the course data reader is connected', onclick: () => importHoleDialog() }, 'Import original…'),
        h('button', { type: 'button', class: 'small', disabled: !opts.rom || !ports.surfacePainter, title: opts.rom ? 'Replace this hole with a new generated one' : 'Load your turfmast.zip first', onclick: () => randomizeDialog() }, 'Randomize hole…'),
        h('button', { type: 'button', class: 'small danger', onclick: () => { if (confirm('Clear everything on hole ' + (hi + 1) + '?')) store.exec(new ReplaceHole('Clear hole', hi, c, store.freshHole(hi + 1, hole.width, hole.height))); } }, 'Clear hole')));
  }

  function tut(el: HTMLElement, key: string): HTMLElement { el.dataset.tut = key; return el; }

  function numInput(v: number, on: (n: number) => void): HTMLInputElement {
    const i = h('input', { type: 'number', value: String(v), oninput: () => { const n = Number(i.value); if (Number.isFinite(n)) on(Math.round(n)); } }) as HTMLInputElement;
    return i;
  }

  function renderSelPanel(): void {
    const c = store.course; const hole = c?.holes[store.holeIndex]; const s = store.selection; const hi = store.holeIndex;
    if (!c || !hole || !s) { replace(selPanel, h('h2', {}, 'Selection'), h('p', { class: 'muted small' }, 'Use the select tool (V) to pick an object, pin, tee or an area.')); return; }
    if (s.kind === 'object') {
      const o = hole.objects[s.index]; if (!o) { clear(selPanel); return; }
      const item = ports.catalogue.byId(o.asset);
      const upd = (f: Partial<typeof o>, key: string) => { const objects = hole.objects.map(x => ({ ...x })); objects[s.index] = { ...objects[s.index]!, ...f }; store.exec(new HolePatch('Edit object', hi, c, { objects }, key + hi + ':' + s.index)); };
      replace(selPanel, h('h2', {}, item?.name ?? 'Object'), h('p', { class: 'muted small' }, o.asset + (o.type !== undefined ? ' · type ' + o.type : '')),
        h('div', { class: 'row' }, field('X', numInput(o.x, n => upd({ x: n }, 'ox'))), field('Y', numInput(o.y, n => upd({ y: n }, 'oy'))), field('Flags', numInput(o.flags, n => upd({ flags: n & 0xffff }, 'of')))),
        h('button', { type: 'button', class: 'small danger', onclick: () => deleteSelection() }, 'Delete object'));
    } else if (s.kind === 'pin' || s.kind === 'mound' || s.kind === 'tee') {
      const p = s.kind === 'tee' ? hole.tee : s.kind === 'pin' ? hole.pins[s.index] : hole.mounds[s.index];
      if (!p) { clear(selPanel); return; }
      const set = (q: { x: number; y: number }, key: string) => {
        if (s.kind === 'tee') store.exec(new HolePatch('Move tee', hi, c, { tee: q }, key + hi));
        else if (s.kind === 'pin') { const pins = hole.pins.map(x => ({ ...x })); pins[s.index] = q; store.exec(new HolePatch('Move pin', hi, c, { pins }, key + hi + ':' + s.index)); }
        else { const mounds = hole.mounds.map(x => ({ ...x })); mounds[s.index] = q; store.exec(new HolePatch('Move mound', hi, c, { mounds }, key + hi + ':' + s.index)); }
      };
      replace(selPanel, h('h2', {}, s.kind === 'tee' ? 'Tee' : s.kind === 'pin' ? 'Pin ' + (s.index + 1) : 'Mound ' + (s.index + 1)),
        h('div', { class: 'row' }, field('X', numInput(p.x, n => set({ x: n, y: p.y }, 'px'))), field('Y', numInput(p.y, n => set({ x: p.x, y: n }, 'py')))),
        s.kind !== 'tee' ? h('button', { type: 'button', class: 'small danger', onclick: () => deleteSelection() }, 'Delete') : null);
    } else if (s.kind === 'region') {
      replace(selPanel, h('h2', {}, 'Area ' + (s.x1 - s.x0) + ' x ' + (s.y1 - s.y0)),
        h('div', { class: 'row wrap' },
          h('button', { type: 'button', class: 'small', onclick: () => viewport.copySelection() }, 'Copy'),
          h('button', { type: 'button', class: 'small', disabled: !store.clipboard, onclick: () => viewport.startPaste() }, 'Paste'),
          h('button', { type: 'button', class: 'small', onclick: () => fillSelection(store.brush?.terrainWord) }, 'Fill with brush'),
          h('button', { type: 'button', class: 'small danger', onclick: () => fillSelection(ports.catalogue.eraseWord) }, 'Clear')));
    }
  }

  function renderIssues(issues: Issue[]): void {
    const errors = issues.filter(i => i.severity === 'error').length, warns = issues.length - errors;
    issuesBtn.textContent = errors ? errors + ' problem' + (errors === 1 ? '' : 's') : warns ? warns + ' warning' + (warns === 1 ? '' : 's') : 'All checks pass';
    issuesBtn.className = 'issues-btn ' + (errors ? 'bad' : warns ? 'warn' : 'good');
    // grouped by hole; each group folds, the current hole's group starts open
    const groups = new Map<number, Issue[]>();
    for (const i of issues) { const k = i.hole ?? 0; (groups.get(k) ?? groups.set(k, []).get(k)!).push(i); }
    const keys = [...groups.keys()].sort((a, b) => a - b);
    replace(issuesPanel, h('h2', {}, 'Checks'),
      issues.length ? keys.map(k => {
        const list = groups.get(k)!; const e = list.filter(i => i.severity === 'error').length;
        const open = k === 0 || k === store.holeIndex + 1 || keys.length <= 2;
        return h('details', { class: 'issue-hole', ...(open ? { open: true } : {}) },
          h('summary', {}, (k ? 'Hole ' + k : 'Course') + ' — ' + (e ? e + ' problem' + (e === 1 ? '' : 's') : '') + (e && list.length > e ? ', ' : '') + (list.length > e ? (list.length - e) + ' warning' + (list.length - e === 1 ? '' : 's') : '')),
          h('ul', { class: 'issue-list' }, list.slice(0, 50).map(i => h('li', { class: i.severity },
            h('button', { type: 'button', onclick: () => { if (i.hole) store.setHole(i.hole - 1); if (i.at) viewport.centreOn(i.at); } },
              (i.severity === 'error' ? '✘ ' : '⚠ ') + i.message)))));
      }) : h('p', { class: 'muted small' }, 'No problems found.'));
  }

  // ---------------------------------------------------------------- actions
  function doUndo(): void { const l = store.undo(); announce(l ? 'Undid ' + l : 'Nothing to undo'); }
  function doRedo(): void { const l = store.redo(); announce(l ? 'Redid ' + l : 'Nothing to redo'); }
  function newCourse(): void { store.newCourse(); announce('New course created.'); }

  function closeTab(i: number): void {
    const oc = store.courses[i]; if (!oc) return;
    if (oc.dirty && !confirm('"' + oc.course.meta.name + '" has changes that are not saved to a file. Close it anyway? (It stays in the autosave list.)')) return;
    store.close(i);
    if (!store.courses.length) newCourse();
  }

  function saveCourse(): void { void saveCourseAsync(); }
  async function saveCourseAsync(): Promise<void> {
    const oc = store.current; if (!oc) return;
    const name = safeFileName(oc.course.meta.name, '.ntmcourse.xml');
    let course = oc.course; let note = '';
    if (embedAssetsOption()) {
      const lib = opts.library;
      const r = await embedUsedAssets(oc.course, lib ? ref => lib.resolve(ref) : undefined);
      course = r.course;
      // keep the open course's embeds in step (artwork overrides live there too)
      if (!sameEmbeds(course.embeddedAssets, oc.course.embeddedAssets)) oc.course.embeddedAssets = course.embeddedAssets;
      if (course.embeddedAssets.length) note = ' with ' + course.embeddedAssets.length + ' custom asset(s)';
      if (r.missing.length) note += '; missing: ' + r.missing.join(', ');
    }
    download(name, courseToXml(course), 'application/xml');
    store.markSaved(name);
    announce('Saved ' + name + note + '.');
  }

  function saveSet(): void {
    void openSaveSet({ store, dialog, embed: async c => embedAssetsOption() ? embedUsedAssets(c, opts.library ? ref => opts.library!.resolve(ref) : undefined) : { course: c, missing: [] } });
  }
  async function openSet(set: CourseSet): Promise<void> {
    let note = '';
    for (const { course } of set.courses) note += await importAssetsOf(course);
    openSetTabs(store, set);
    announce('Opened "' + set.name + '": ' + set.courses.length + ' course' + (set.courses.length === 1 ? '' : 's') + '.' + note);
  }

  function openXmlText(text: string, fileName?: string): void { void openXmlTextAsync(text, fileName); }
  async function openXmlTextAsync(text: string, fileName?: string): Promise<void> {
    let c: Course;
    if (isCourseSetXml(text)) {
      let set: CourseSet;
      try { set = courseSetFromXml(text); } catch (e) { messageDialog('Could not open this course set', (e as Error).message); return; }
      await openSet(set); return;
    }
    try { c = courseFromXml(text); }
    catch (e) { messageDialog('Could not open this course', (e as Error).message); return; }
    const note = await importAssetsOf(c);
    store.open(c, fileName); announce('Opened ' + c.meta.name + '.' + note);
  }
  /** Put a course's embedded assets into the library; returns what to tell the user. */
  async function importAssetsOf(c: Course): Promise<string> {
    let note = '';
    if (opts.library && c.embeddedAssets.length) {
      try {
        const r = await importEmbeddedAssets(c, opts.library);
        if (r.added) note = ' ' + r.added + ' custom asset(s) from the file were added to your library' + (Object.keys(r.remapped).length ? ' (some renamed because you already had different assets with the same name)' : '') + '.';
        if (r.refused.length) note += ' Replacement pictures left out: ' + r.refused.join('; ') + '.';
      } catch (e) { note = ' Its custom assets could not be added to your library: ' + (e as Error).message; }
    }
    return note;
  }

  async function openThemes(): Promise<void> {
    const { openThemeManager } = await import('../themes-ui');
    const gameThemes = ports.catalogue.items().filter(i => i.group === 'theme' && i.id.startsWith('game:')).map(i => ({ ref: i.id, name: i.name, ...(i.thumbnail ? { thumbnail: i.thumbnail } : {}) }));
    const cur = store.course?.holes[store.holeIndex]?.theme;
    await openThemeManager({
      ...(opts.library ? { library: opts.library } : {}), ...(opts.rom ? { p1: opts.rom.originalP1() } : {}), gameThemes,
      ...(cur ? { current: cur } : {}),
      usage: ref => store.course?.holes.filter(x => x.theme === ref).length ?? 0,
      onApply: (ref, scope) => {
        const c = store.course; if (!c) return;
        if (scope === 'hole') store.exec(new HolePatch('Theme', store.holeIndex, c, { theme: ref }));
        else store.exec(new CompositeCommand('Theme on all holes', c.holes.map((_, i) => new HolePatch('Theme', i, c, { theme: ref }))));
      },
    });
    renderHolePanel();
  }
  async function openLibrary(): Promise<void> {
    const { openAssetLibrary } = await import('../assets-ui');
    await openAssetLibrary({ library: opts.library!, ...(opts.rom ? { p1: opts.rom.originalP1() } : {}) });
    viewport.invalidateAll();
  }
  async function newAsset(kind: 'object' | 'terrain'): Promise<void> {
    const { openAssetEditor } = await import('../assets-ui');
    const ground = ports.ground?.kindOf(store.course?.holes[store.holeIndex]?.theme ?? '');
    const saved = await openAssetEditor({ library: opts.library!, kind, ...(ground ? { ground } : {}), ...(opts.rom ? { p1: opts.rom.originalP1() } : {}) });
    if (!saved) return;
    const item = ports.catalogue.byId('user:' + saved.id);
    store.filter = 'custom'; renderFilters(); renderPalette();
    if (item?.group === 'terrain') { store.brush = item; store.setTool('paint'); renderPalette(); announce('Texture "' + item.name + '" is ready: paint with it on the map.'); }
    else if (item?.group === 'object') { store.objectBrush = item; store.setTool('object'); announce('Object "' + item.name + '" is ready: click the map to place it.'); }
  }
  async function openCourseFile(f: File): Promise<void> {
    if (f.size > MAX_SET_XML_BYTES) { messageDialog('Could not open this course', 'The file is too large.'); return; }
    openXmlText(await f.text(), f.name);
  }
  async function openFile(): Promise<void> { const f = await pickFile('.xml,.ntmcourse.xml,application/xml,text/xml'); if (f) await openCourseFile(f); }

  function deleteSelection(): void {
    const c = store.course; const hole = c?.holes[store.holeIndex]; const s = store.selection; const hi = store.holeIndex;
    if (!c || !hole || !s) return;
    if (s.kind === 'object') store.exec(new HolePatch('Delete object', hi, c, { objects: hole.objects.filter((_, i) => i !== s.index) }));
    else if (s.kind === 'pin') store.exec(new HolePatch('Delete pin', hi, c, { pins: hole.pins.filter((_, i) => i !== s.index) }));
    else if (s.kind === 'mound') store.exec(new HolePatch('Delete mound', hi, c, { mounds: hole.mounds.filter((_, i) => i !== s.index) }));
    else if (s.kind === 'region') { fillSelection(ports.catalogue.eraseWord); return; }
    else return;
    store.setSelection(null);
  }

  function fillSelection(value: number | undefined): void {
    const c = store.course; const hole = c?.holes[store.holeIndex]; const s = store.selection;
    if (!c || !hole || !s || s.kind !== 'region') return;
    if (value === undefined) { announce('Choose a terrain brush first.'); return; }
    const b = new TerrainBatch(store.holeIndex, hole); fillRect(b, hole, s.x0, s.y0, s.x1, s.y1, value);
    const cmd = b.finish('Fill area'); if (cmd) store.pushApplied(cmd, cmd.apply(c));
  }

  function resizeHole(w: number, hh: number): void {
    const c = store.course; const hole = c?.holes[store.holeIndex]; if (!c || !hole) return;
    if (!(w >= 4 && hh >= 4 && w <= 1024 && hh <= 1024)) { announce('Width and height must be 4 to 1024 cells.'); return; }
    const next: Hole = structuredClone(hole);
    next.width = w; next.height = hh; next.terrain = new Uint16Array(w * hh).fill(ports.catalogue.eraseWord);
    for (let y = 0; y < Math.min(hh, hole.height); y++) for (let x = 0; x < Math.min(w, hole.width); x++) next.terrain[cellIndex(next, x, y)] = hole.terrain[cellIndex(hole, x, y)]!;
    store.exec(new ReplaceHole('Resize hole', store.holeIndex, c, next));
    viewport.fit();
  }

  // ---------------------------------------------------------------- dialogs
  function dialog(title: string, body: HTMLElement[], buttons: [string, () => boolean | void, string?][]): HTMLDialogElement {
    const d = h('dialog', { class: 'dlg', 'aria-labelledby': 'dlg-title' }) as HTMLDialogElement;
    const close = () => { d.close(); d.remove(); };
    d.append(h('h2', { id: 'dlg-title' }, title), ...body,
      h('div', { class: 'dlg-buttons' }, buttons.map(([label, run, cls]) => h('button', { type: 'button', class: cls ?? '', onclick: () => { if (run() !== false) close(); } }, label))));
    d.addEventListener('cancel', () => d.remove());
    document.body.appendChild(d); d.showModal();
    return d;
  }
  function messageDialog(title: string, msg: string): void { dialog(title, [h('p', {}, msg)], [['OK', () => {}, 'primary']]); }

  function openArtwork(): void {
    if (!opts.rom) { messageDialog('Course artwork', 'Load your turfmast.zip to preview the generated artwork.'); return; }
    void openArtworkPanel({ store, rom: opts.rom, ...(opts.library ? { library: opts.library } : {}) });
  }
  function openThumbnail(): void {
    if (!opts.rom) { messageDialog('Course thumbnail', 'Load your turfmast.zip to choose a thumbnail.'); return; }
    void openThumbnailDialog({ store, rom: opts.rom, ...(opts.library ? { library: opts.library } : {}) });
  }

  function openEmu(): void {
    if (!opts.rom) { messageDialog('Test in emulator', 'Load your turfmast.zip first.'); return; }
    void openEmulatorPanel({ store, rom: opts.rom });
  }

  function pasteDialog(): void {
    const ta = h('textarea', { rows: '12', class: 'mono', 'aria-label': 'Course XML', placeholder: '<?xml version="1.0"?>\n<course …>' }) as HTMLTextAreaElement;
    dialog('Paste course XML', [h('p', { class: 'small' }, 'Paste the contents of a .ntmcourse.xml or .ntmset.xml file shared by someone.'), ta],
      [['Cancel', () => {}], ['Open', () => { openXmlText(ta.value); }, 'primary']]);
    ta.focus();
  }

  function settingsDialog(): void {
    const c = store.course; if (!c) return;
    const nameField = (key: 'shortName' | 'label') => {
      const rule = NAME_RULES[key];
      const counter = h('small', { class: 'counter' });
      const errs = h('small', { class: 'error', role: 'alert' });
      const input = h('input', { type: 'text', value: c.meta[key], autocomplete: 'off', spellcheck: 'false', 'aria-describedby': '' }) as HTMLInputElement;
      const update = () => {
        const pos = input.selectionStart ?? input.value.length;
        const v = normaliseName(input.value, key);
        if (v !== input.value) { input.value = v; input.setSelectionRange(Math.min(pos, v.length), Math.min(pos, v.length)); }
        const chk = checkName(v, key);
        counter.textContent = chk.length + ' / ' + chk.max;
        counter.className = 'counter' + (chk.length > chk.max ? ' over' : '');
        errs.textContent = chk.errors.join(' ');
        input.setAttribute('aria-invalid', String(!chk.ok));
        if (c.meta[key] !== v) store.exec(new MetaPatch('Rename', c, { meta: { [key]: v } }, 'meta-' + key));
      };
      input.addEventListener('input', update);
      setTimeout(update, 0);
      return field(rule.label, input, h('span', { class: 'hintrow' }, counter, errs));
    };
    const text = (key: 'name' | 'author' | 'licence', label: string) => {
      const i = h('input', { type: 'text', value: c.meta[key], oninput: () => store.exec(new MetaPatch('Edit ' + label, c, { meta: { [key]: i.value } }, 'meta-' + key)) }) as HTMLInputElement;
      return field(label, i);
    };
    const desc = h('textarea', { rows: '3', oninput: () => store.exec(new MetaPatch('Edit description', c, { meta: { description: desc.value } }, 'meta-desc')) }, c.meta.description) as HTMLTextAreaElement;
    const titleField = (key: 'strokeTitle' | 'matchTitle', label: string, def: () => string) => {
      const errs = h('small', { class: 'error', role: 'alert' }); const counter = h('small', { class: 'counter' });
      const input = h('input', { type: 'text', value: c.meta[key] ?? '', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
      const update = () => {
        input.placeholder = def();
        const v = normaliseName(input.value, 'title'); if (v !== input.value) input.value = v;
        const chk = v ? checkName(v, 'title') : { ok: true, length: 0, max: NAME_RULES.title.max, errors: [] as string[] };
        counter.textContent = chk.length + ' / ' + chk.max; errs.textContent = chk.errors.join(' ');
        input.setAttribute('aria-invalid', String(!chk.ok));
        const next = v ? v : undefined;
        if (c.meta[key] !== next) store.exec(new MetaPatch('Edit title', c, { meta: { [key]: next } }, 'meta-' + key));
      };
      input.addEventListener('input', update); setTimeout(update, 0);
      return field(label, input, h('span', { class: 'hintrow' }, counter, errs));
    };
    const COURSES = ['USA', 'Germany', 'Japan', 'Australia'];
    const themeSel = (key: 'voice' | 'clubhouse' | 'scorecard', label: string) => {
      const s = h('select', { onchange: () => {
        const t = { ...(c.themes ?? {}) }; if (s.value === '') delete t[key]; else if (s.value === 'slot') t.scorecard = 'slot'; else t[key] = Number(s.value) as 0 | 1 | 2 | 3;
        store.exec(new MetaPatch('Theme: ' + label, c, { themes: Object.keys(t).length ? t : undefined }));
      } }, h('option', { value: '', selected: c.themes?.[key] === undefined }, key === 'scorecard' ? 'Match this course (its own pictures, sky or scenery)' : 'Keep the export slot\'s own'),
        key === 'scorecard' ? h('option', { value: 'slot', selected: c.themes?.scorecard === 'slot' }, 'Keep the export slot\'s own') : null,
        COURSES.map((n, i) => h('option', { value: String(i), selected: c.themes?.[key] === i }, n))) as HTMLSelectElement;
      return field(label, s);
    };
    const music = h('select', { onchange: () => {
      const t = { ...(c.themes ?? {}) }; const v = music.value;
      if (v.startsWith('song:')) t.song = v.slice(5);
      else { delete t.song; if (v === '') delete t.music; else t.music = v === 'holes' || v === 'custom' ? v : Number(v) as 0 | 1 | 2 | 3; }
      store.exec(new MetaPatch('Theme: music', c, { themes: Object.keys(t).length ? t : undefined }));
    } }, h('option', { value: '', selected: c.themes?.music === undefined && !c.themes?.song }, 'Keep the export slot\'s own'),
      COURSES.map((n, i) => h('option', { value: String(i), selected: c.themes?.music === i && !c.themes?.song }, n + ' music on every hole')),
      h('option', { value: 'holes', selected: c.themes?.music === 'holes' && !c.themes?.song }, 'Match each hole\'s scenery theme'),
      h('option', { value: 'custom', selected: c.themes?.music === 'custom' && !c.themes?.song }, 'Choose per hole (hole inspector)'),
      songOptions(opts.library, c.themes?.song)) as HTMLSelectElement;
    dialog('Course settings', [
      text('name', 'Course name (editor and file)'),
      h('fieldset', {}, h('legend', {}, 'In-game names'),
        h('p', { class: 'small muted' }, 'Shown in the game instead of the original course name and country (e.g. "USA"). Allowed: ' + NAME_ALLOWED_TEXT + '.'),
        nameField('shortName'), nameField('label'),
        titleField('strokeTitle', 'Stroke-play tournament title', () => (c.meta.label || 'LABEL') + ' OPEN'),
        titleField('matchTitle', 'Match-play tournament title', () => (c.meta.label || 'LABEL') + ' MATCH PLAY'),
        h('p', { class: 'small muted' }, 'Titles appear only in the generated banner art; leave empty for the default shown in grey.')),
      h('fieldset', {}, h('legend', {}, 'Themes from the original courses'),
        h('p', { class: 'small muted' }, 'The scenery (backdrop, sky, horizon) is chosen per hole in the hole inspector. These choices apply to the whole course.'),
        field('Music', music), themeSel('voice', 'Course voice line'), themeSel('clubhouse', 'Clubhouse and ranking scenery'), themeSel('scorecard', 'Scorecard background'),
        h('p', { class: 'small muted' }, 'A picture of your own for the scorecard can be chosen under Course artwork; it goes before this choice.')),
      h('div', { class: 'row' },
        h('button', { type: 'button', 'data-testid': 'settings-thumbnail', onclick: () => openThumbnail() }, 'Course thumbnail…'),
        h('button', { type: 'button', onclick: () => openArtwork() }, 'Course artwork…')),
      text('author', 'Author'), text('licence', 'Licence for sharing'), field('Description', desc),
    ], [['Done', () => { renderTabs(); }, 'primary']]);
  }

  async function restoreDialog(auto = false): Promise<void> {
    const list = await listProjects();
    if (!list.length) { if (!auto) messageDialog('Restore', 'There are no autosaved courses on this device.'); return; }
    const ul = h('ul', { class: 'restore-list' }, list.map(p => h('li', {},
      h('button', { type: 'button', class: 'link', onclick: () => { try { const already = store.courses.findIndex(o => o.id === p.id); if (already >= 0) store.activate(already); else { const blank = store.courses.length === 1 && !store.courses[0]!.dirty && store.courses[0]!.undo.length === 0 ? 0 : -1; store.open(courseFromXml(p.xml), p.fileName, p.id); if (blank === 0) store.close(0); } } catch (e) { messageDialog('Could not restore', (e as Error).message); } d.close(); d.remove(); } },
        p.name), h('small', { class: 'muted' }, ' ' + new Date(p.modified).toLocaleString()),
      h('button', { type: 'button', class: 'small danger', 'aria-label': 'Delete autosave ' + p.name, onclick: async (e: Event) => { await deleteProject(p.id); (e.target as HTMLElement).closest('li')?.remove(); } }, 'Delete'))));
    const d = dialog(auto ? 'Welcome back' : 'Restore autosaved course', [h('p', { class: 'small' }, 'Courses are saved automatically in this browser while you work.'), ul],
      auto ? [['Start tutorial', () => { tutorial.start(); }], ['Close', () => {}]] : [['Close', () => {}]]);
  }

  function importHoleDialog(): void {
    const list = ports.holes.list();
    if (!list.length) { messageDialog('Import an original hole', 'Original holes become available once the course data reader is connected.'); return; }
    const sel = h('select', { size: '12' }, list.map((r, i) => h('option', { value: String(i), selected: i === 0 }, r.label))) as HTMLSelectElement;
    dialog('Import an original hole into hole ' + (store.holeIndex + 1), [field('Original hole (read from your ROM)', sel)],
      [['Cancel', () => {}], ['Import', () => {
        const r = list[Number(sel.value)]; const c = store.course; if (!r || !c) return;
        try { store.exec(new ReplaceHole('Import ' + r.label, store.holeIndex, c, ports.holes.load(r.course, r.hole))); viewport.fit(); }
        catch (e) { messageDialog('Import failed', (e as Error).message); }
      }, 'primary']]);
  }

  function musicDeps(): MusicDeps { return { store, dialog, rom: opts.rom, ...(opts.library ? { library: opts.library } : {}), changed: () => renderHolePanel() }; }
  function musicDialog(): void { openMusic(musicDeps()); }

  function thirdPartyDialog(): void {
    openThirdParty({ store, ports, dialog, music: musicDeps(), ...(opts.library ? { library: opts.library } : {}), ...(opts.rom ? { p1: opts.rom.originalP1() } : {}), ...(templateWords ? { words: templateWords } : {}),
      picked: () => { store.filter = 'packs'; renderFilters(); renderPalette(); }, replaced: () => viewport.fit() });
  }

  function randomizeDialog(): void {
    if (!opts.rom || !ports.surfacePainter) { messageDialog('Randomize hole', 'The randomizer needs your turfmast.zip: club distances and terrain pieces are read from it.'); return; }
    if (!ports.surfacePainter.get()) {
      announce('The automatic edges data is still loading…');
      void ports.surfacePainter.ready.then(p => { if (p) randomizeDialog(); else messageDialog('Randomize hole', 'The automatic edges data could not be loaded, so holes cannot be generated.'); });
      return;
    }
    openRandomizer({ store, ports, p1: opts.rom.originalP1(), dialog, field, done: () => viewport.fit(), ...(objectCounter ? { objectCount: objectCounter } : {}) });
  }

  const shortcuts: Shortcut[] = [
    ...TOOLS.map(t => ({ keys: t.keys, label: t.label, run: () => store.setTool(t.id) })),
    { keys: 'ctrl+z', label: 'Undo', run: doUndo },
    { keys: 'ctrl+shift+z, ctrl+y', label: 'Redo', run: doRedo },
    { keys: 'ctrl+s', label: 'Save course XML', run: saveCourse },
    { keys: 'ctrl+o', label: 'Open course XML', run: () => void openFile() },
    { keys: 'ctrl+alt+n', label: 'New course', run: newCourse },
    { keys: 'ctrl+c', label: 'Copy selected area', run: () => { viewport.copySelection(); } },
    { keys: 'ctrl+v', label: 'Paste', run: () => viewport.startPaste() },
    { keys: 'm', label: 'Mirror clipboard left/right', run: () => { if (store.clipboard) { store.clipboard = mirrorClipboard(store.clipboard, 'x'); announce('Clipboard mirrored left/right.'); viewport.request(); } } },
    { keys: 'shift+m', label: 'Mirror clipboard top/bottom', run: () => { if (store.clipboard) { store.clipboard = mirrorClipboard(store.clipboard, 'y'); announce('Clipboard mirrored top/bottom.'); viewport.request(); } } },
    { keys: 'delete, backspace', label: 'Delete selection', run: deleteSelection },
    { keys: 'escape', label: 'Cancel / deselect', run: () => { viewport.cancelTransient(); store.setSelection(null); } },
    { keys: 'g', label: 'Toggle grid', run: () => { store.grid = !store.grid; (zoomBar.querySelector('input') as HTMLInputElement).checked = store.grid; viewport.request(); } },
    { keys: '[', label: 'Smaller brush', run: () => setBrush(store.brushSize - 1) },
    { keys: ']', label: 'Bigger brush', run: () => setBrush(store.brushSize + 1) },
    { keys: '+, =', label: 'Zoom in', run: () => viewport.zoomBy(1.25) },
    { keys: '-', label: 'Zoom out', run: () => viewport.zoomBy(0.8) },
    { keys: '0', label: 'Fit hole', run: () => viewport.fit() },
    { keys: 'pagedown, .', label: 'Next hole', run: () => store.setHole(store.holeIndex + 1) },
    { keys: 'pageup, ,', label: 'Previous hole', run: () => store.setHole(store.holeIndex - 1) },
    { keys: '?', label: 'Show shortcuts', run: () => helpDialog() },
  ];
  function setBrush(n: number): void { store.brushSize = Math.max(1, Math.min(16, n)); sizeInput.value = String(store.brushSize); sizeOut.textContent = sizeInput.value; viewport.request(); }
  function helpDialog(): void {
    dialog('Keyboard shortcuts', [h('table', { class: 'keys' }, h('tbody', {},
      shortcuts.map(s => h('tr', {}, h('td', {}, h('kbd', {}, prettyKeys(s.keys))), h('td', {}, s.label))),
      h('tr', {}, h('td', {}, h('kbd', {}, 'Space'), ' + drag'), h('td', {}, 'Pan (also middle/right mouse button)')),
      h('tr', {}, h('td', {}, h('kbd', {}, 'Wheel')), h('td', {}, 'Zoom (Shift+wheel pans)')),
      h('tr', {}, h('td', {}, h('kbd', {}, 'Arrows')), h('td', {}, 'Pan when the map has focus'))))],
      [['Tutorial: build your first hole', () => { tutorial.start(); }], ['Close', () => {}, 'primary']]);
  }
  bindShortcuts(shortcuts);

  // ---------------------------------------------------------------- store wiring
  let issueTimer = 0;
  // object limit including the 3D-view stamps the export adds (needs the ROM's surface data)
  const objectCounter = opts.rom ? romObjectCounter(opts.rom.originalP1()) : undefined;
  const scheduleIssues = () => { clearTimeout(issueTimer); issueTimer = window.setTimeout(() => { const c = store.course; renderIssues(c ? validateCourse(c, ports.validator, ports.catalogue.eraseWord, objectCounter ? { objectCount: objectCounter } : {}) : []); }, 250); };
  let saveTimer = 0;
  const scheduleAutosave = () => { clearTimeout(saveTimer); saveTimer = window.setTimeout(() => void autosave(), AUTOSAVE_MS); };
  async function autosave(): Promise<void> {
    for (const oc of store.courses) if (oc.unsynced) {
      try { await saveProject({ id: oc.id, name: oc.course.meta.name, xml: courseToXml(oc.course), modified: new Date().toISOString(), ...(oc.fileName ? { fileName: oc.fileName } : {}) }); oc.unsynced = false; }
      catch { /* storage unavailable: keep unsynced */ }
    }
  }

  store.subscribe(e => {
    if (e.kind === 'all' || e.kind === 'tabs' || e.kind === 'hole' || e.kind === 'activeHole') updateGroundToggle();
    switch (e.kind) {
      case 'tabs': if (playtest) setPlaytest(false); renderTabs(); renderStrip(); renderHolePanel(); renderSelPanel(); scheduleIssues(); break;
      case 'all': renderTabs(); renderStrip(); renderHolePanel(); renderSelPanel(); scheduleIssues(); scheduleAutosave(); break;
      case 'activeHole': renderStrip(); renderHolePanel(); renderSelPanel(); if (playtest) setPlaytest(true); break;
      case 'hole': if (e.hole === store.holeIndex && !(document.activeElement && holePanel.contains(document.activeElement)) ) renderHolePanel();
        if (!(document.activeElement && selPanel.contains(document.activeElement))) renderSelPanel();
        updateStripCard(e.hole); scheduleIssues(); scheduleAutosave(); break;
      case 'terrain': scheduleIssues(); scheduleAutosave(); break;
      case 'meta': scheduleIssues(); scheduleAutosave(); if (!document.querySelector('dialog[open]')) renderTabs();
        if (!(document.activeElement && holePanel.contains(document.activeElement))) renderHolePanel(); break;
      case 'selection': renderSelPanel(); viewport.request(); break;
      case 'tool': for (const [id, b] of toolBtns) { b.setAttribute('aria-pressed', String(id === store.tool)); b.classList.toggle('on', id === store.tool); } mapHost.dataset.tool = store.tool; slopeOpts.hidden = store.tool !== 'slope'; break;
      case 'history': renderTabs(); break;
    }
  });
  function updateStripCard(hi: number): void {
    const card = strip.children[hi] as HTMLElement | undefined; const hole = store.course?.holes[hi];
    if (card && hole) { const p = card.querySelector('.par'); if (p) p.textContent = 'Par ' + hole.par; card.setAttribute('aria-label', 'Hole ' + (hi + 1) + ', par ' + hole.par); }
  }
  window.addEventListener('beforeunload', e => { void autosave(); if (store.anyDirty()) { e.preventDefault(); } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void autosave(); });

  renderFilters();
  const firstTerrain = ports.catalogue.items().find(i => i.group === 'terrain');
  if (firstTerrain) store.brush = firstTerrain;
  // default object brush: a tree if the catalogue has one (markers are rarely what people want first)
  const objs = ports.catalogue.items().filter(i => i.group === 'object');
  store.objectBrush = objs.find(i => i.objectType !== undefined && [0xa, 5, 4, 0xc].includes(i.objectType)) ?? objs[0] ?? null;
  renderPalette();
  // library edits (a texture redrawn, an asset removed) show on the map at once
  ports.catalogue.onChange?.(() => { renderPalette(); refreshMap(); });
  store.emit({ kind: 'tool' });
  store.blankWord = ports.catalogue.eraseWord;
  {
    const fill = (s: number) => ports.catalogue.items().find(i => i.group === 'terrain' && i.surface === s)?.terrainWord;
    const fw = fill(0), rough = fill(1), green = fill(3);
    if (fw !== undefined && rough !== undefined && green !== undefined && store.blankWord) {
      const words: TemplateWords = { out: store.blankWord, rough, fairway: fw, green };
      templateWords = words;
      store.starter = h => starterHole(h, words, store.autotile ? ports.surfacePainter?.get() : undefined);
      // the auto-tiler loads after the first paint: re-make an untouched first course with proper edges
      void ports.surfacePainter?.ready.then(p => {
        const oc = store.current;
        if (!p || !oc || oc.undo.length || oc.dirty || store.courses.length !== 1 || oc.fileName) return;
        const fresh = emptyCourse();
        oc.course.holes = fresh.holes.map(x => store.starter!(store.freshHole(x.number, x.width, x.height)));
        store.emit({ kind: 'all' });
      });
    }
  }
  if (opts.initialCourse) store.open(opts.initialCourse); else store.newCourse();
  // first-run offer: a banner under the map (until started or dismissed for good)
  const offer = opts.initialCourse ? null : tutorial.offerBanner();
  if (offer) centre.insertBefore(offer, statusBar);
  void offerRestore();
  return store;

  /** If autosaves exist, offer them; restoring replaces the untouched blank tab. */
  async function offerRestore(): Promise<void> {
    if (opts.initialCourse) return;
    const list = await listProjects();
    if (list.length) void restoreDialog(true);
  }
}

export type { OpenCourse, Course, Command };
