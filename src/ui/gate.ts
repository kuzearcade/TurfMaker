/**
 * ROM gate: nothing from the game is usable until the user supplies their own,
 * unmodified MAME turfmast.zip and it passes validation.
 */
import { h, replace, announce } from './dom';
import { dropZone, pickFile } from './files';
import { RomSet } from '../core/rom/romset';
import type { ValidationReport, FileStatus } from '../core/rom/validate';
import { rememberRom, loadRememberedRom, forgetRom } from './persist';
import { schemeToggle } from './color-scheme';
import { openAbout } from './about';
import { linkedSet, readySets, romMaker } from './quick-rom';

const STATUS_TEXT: Record<FileStatus, string> = { ok: 'OK', missing: 'Missing', mismatch: 'Different contents', 'wrong-size': 'Wrong size' };

export interface GateOptions {
  onReady(rom: RomSet, info: { remembered: boolean }): void;
  /** development builds only: open the editor without a ROM (schematic view, no game assets) */
  allowSkip?: boolean;
  onSkip?(): void;
}

export function mountGate(root: HTMLElement, opts: GateOptions): void {
  const status = h('div', { class: 'gate-status', role: 'status', 'aria-live': 'polite' });
  const report = h('div', { class: 'gate-report' });
  const actions = h('div', { class: 'gate-actions' });
  const chooseBtn = h('button', { class: 'primary', type: 'button', onclick: () => void choose() }, 'Choose turfmast.zip…');
  const drop = h('div', { class: 'dropzone', tabindex: '0', role: 'button', 'aria-label': 'Drop turfmast.zip here or press Enter to choose it',
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void choose(); } } },
    h('p', {}, 'Drop your ', h('code', {}, 'turfmast.zip'), ' here'), h('p', { class: 'muted' }, 'or'), chooseBtn);
  dropZone(drop, f => void load(f));
  // a link such as #christmas: go for the finished ROM instead of the editor
  const wanted = linkedSet(location.hash);

  const page = h('main', { class: 'gate', 'aria-labelledby': 'gate-title' },
    h('div', { class: 'gate-top' }, schemeToggle()),
    h('h1', { id: 'gate-title' }, 'Turf Maker'),
    h('p', { class: 'lead' }, 'Build your own golf courses for Neo Turf Masters, then play them in an emulator or on real hardware.'),
    h('section', { class: 'gate-card gate-sets' }, readySets().map(s => h('div', {}, h('h2', {}, s.name === 'Christmas' ? '🎄 Play the Christmas courses' : 'Play ' + s.name),
      h('p', {}, s.description),
      h('p', { class: 'small' }, h('strong', {}, 'Two steps: '), '1. choose your own turfmast.zip below, 2. press "Make the ' + s.name + ' ROM". You get a new turfmast.zip with all ' + s.courses.length + ' courses, ready to play.')))),
    h('section', { class: 'gate-card' },
      h('h2', {}, 'Bring your own ROM'),
      h('p', {}, 'This editor contains no game graphics, data or code. It needs your own MAME ', h('code', {}, 'turfmast.zip'),
        ' (the nine 200- files). Every picture you see in the editor is read from that file, in this browser.'),
      h('ul', { class: 'facts' },
        h('li', {}, 'Your ROM never leaves this computer: the page makes no network requests.'),
        h('li', {}, 'You can keep it on this device so you do not have to pick it every time (optional, you can forget it later).'),
        h('li', {}, 'Use a ROM set you own. Courses you save as XML contain no game data and can be shared freely.')),
      drop, status, report, actions),
    h('p', { class: 'muted small' }, 'Neo Turf Masters is a trademark of its owners. This is an unofficial fan tool, not affiliated with or endorsed by them.'),
    h('nav', { class: 'gate-footer small', 'aria-label': 'About Turf Maker' },
      h('button', { type: 'button', class: 'link', onclick: () => openAbout('about') }, 'About'), ' · ',
      h('button', { type: 'button', class: 'link', onclick: () => openAbout('credits') }, 'Credits'), ' · ',
      h('button', { type: 'button', class: 'link', onclick: () => openAbout('legal') }, 'Legal'), ' · ',
      h('a', { href: 'https://github.com/kuzearcade/turfmaker', target: '_blank', rel: 'noopener noreferrer' }, 'Source'), ' · ',
      h('a', { href: 'https://github.com/kuzearcade/turfmaker/issues', target: '_blank', rel: 'noopener noreferrer' }, 'Issues')));
  replace(root, page);

  void (async () => {
    const saved = await loadRememberedRom();
    if (!saved) return;
    status.textContent = 'Checking the ROM remembered on this device…';
    try {
      const rom = await RomSet.fromZip(saved);
      if (rom.validation.ok) {
        if (wanted) { status.textContent = 'Your remembered ROM is ready to use.'; offer(rom, true); } else opts.onReady(rom, { remembered: true });
        return;
      }
      status.textContent = 'The remembered ROM no longer validates; please choose your turfmast.zip again.';
      await forgetRom();
    } catch { status.textContent = 'The remembered ROM could not be read; please choose your turfmast.zip again.'; await forgetRom(); }
  })();

  if (opts.allowSkip && opts.onSkip) {
    actions.appendChild(h('button', { type: 'button', class: 'link', onclick: opts.onSkip }, 'Developer: open editor without a ROM (schematic only)'));
  }

  async function choose(): Promise<void> {
    const f = await pickFile('.zip,application/zip');
    if (f) await load(f);
  }

  async function load(file: File): Promise<void> {
    status.textContent = 'Reading ' + file.name + '…';
    replace(report); replace(actions);
    let bytes: Uint8Array, rom: RomSet;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
      rom = await RomSet.fromZip(bytes);
    } catch (e) {
      status.textContent = 'That file could not be opened as a zip: ' + (e as Error).message;
      announce(status.textContent);
      return;
    }
    showReport(rom.validation, file.name);
    if (!rom.validation.ok) return;
    offer(rom, false, bytes);
  }

  /** The ROM is good: make a ready-made ROM right away, or open the editor. */
  function offer(rom: RomSet, remembered: boolean, bytes?: Uint8Array): void {
    const remember = h('input', { type: 'checkbox', id: 'remember-rom' }) as HTMLInputElement;
    const open = h('button', { class: wanted ? '' : 'primary', type: 'button', onclick: async () => {
      if (bytes && remember.checked) { try { await rememberRom(bytes); } catch { /* storage refused: continue without */ } }
      opts.onReady(rom, { remembered: remembered || remember.checked });
    } }, 'Open the editor');
    replace(actions,
      bytes ? h('label', { class: 'check', for: 'remember-rom' }, remember, ' Remember this ROM on this device') : null, open,
      readySets().map(s => romMaker(rom, s, wanted?.name === s.name)));
    (wanted ? actions.querySelector<HTMLButtonElement>('.rom-maker button') : open)?.focus();
  }

  function showReport(v: ValidationReport, name: string): void {
    const rows = v.files.map(f => h('tr', { class: f.status === 'ok' ? 'ok' : 'bad' },
      h('td', {}, h('code', {}, f.name)), h('td', {}, (f.status === 'ok' ? '✔ ' : '✘ ') + STATUS_TEXT[f.status])));
    let msg: string;
    if (v.ok) msg = name + ' is a valid, unmodified turfmast set.';
    else if (v.modified) msg = name + ' has all nine files, but ' + v.changedFiles.join(', ') + (v.changedFiles.length === 1 ? ' has' : ' have')
      + ' been changed. It looks like an exported or patched set. Please choose your original, unmodified turfmast.zip: the editor needs the original files to read the game\'s assets and to build clean exports.';
    else if (v.missingFiles.length === v.files.length) msg = name + ' does not contain the turfmast files. Make sure you picked turfmast.zip, not the BIOS (neogeo.zip) or another game.';
    else msg = name + ' is not a complete, unmodified turfmast set (MAME "200-" version). See the list below.';
    status.textContent = msg;
    announce(msg);
    replace(report, h('table', { class: 'files' }, h('caption', { class: 'sr-only' }, 'ROM file check'),
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'File'), h('th', { scope: 'col' }, 'Result'))), h('tbody', {}, rows)),
      v.extra.length ? h('p', { class: 'muted small' }, 'Ignored extra entries: ' + v.extra.join(', ')) : null);
  }
}
