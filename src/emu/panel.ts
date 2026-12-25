/**
 * "Test in emulator" panel: builds the export in memory with the chosen slot assignments and
 * boots it in MAME compiled to WebAssembly (GPL-2.0-or-later, separate files in emu/ next to
 * index.html, loaded only when this panel boots). The emulator runs in an iframe (emu/player.html)
 * with its own CSP; game and BIOS bytes go to it by postMessage and never leave the browser.
 */
import { h, replace, announce, append } from '../ui/dom';
import type { Store } from '../ui/store';
import type { RomSet } from '../core/rom/romset';
import type { SlotChoice } from '../ui/export-build';
import { runExport } from '../ui/export-run';
import { pickFile } from '../ui/files';
import { rememberBios, loadRememberedBios, forgetBios } from '../ui/persist';
import { readZip } from '../core/zip/zip';
import { quickStartLua, GOLFER_COUNT } from './quickstart';
import { emuSource, type EmuSource } from './source';

const SLOTS = ['USA', 'Germany', 'Japan', 'Australia'];
const READY_TIMEOUT_MS = 6000;

export const MAME_SOURCE_TAG = 'mame0285';
export const GPL_NOTICE = 'Emulation by MAME: this is a custom build based on MAME (' + MAME_SOURCE_TAG + '), not an official MAME release. MAME is free software under the GNU General Public License v2 or later, '
  + 'built from unmodified MAME source with tools/emu/build-mame-wasm.sh (source: https://github.com/mamedev/mame/tree/' + MAME_SOURCE_TAG + ' and https://github.com/kuzearcade/turfmaker; licence texts in emu/COPYING.txt and emu/legal/, or Help > Legal). '
  + 'It is a separate program loaded only for testing; the course editor itself is MIT-licensed. MAME is a registered trademark of Gregory Ember.';

export const KEY_HELP: [string, string][] = [
  ['Insert coin', '5'], ['Start', '1'], ['Move / aim', 'Arrow keys'], ['A (shot / confirm)', 'Left Ctrl'],
  ['B (cancel / club)', 'Left Alt'], ['C', 'Space'], ['D', 'Left Shift'], ['MAME menu', 'Tab'], ['Pause (MAME)', 'P'],
  ['Gamepad', 'Any standard gamepad (press a button once so the browser exposes it)'],
];

export const DESKTOP_FALLBACK = [
  'Export the ROM set (Export ROM…) and save the zip as turfmast.zip in a folder with your neogeo.zip.',
  'Run desktop MAME: mame turfmast -rompath <that folder>',
  'If MAME complains about checksums, that is expected for a modified set: it still runs. The export dialog has more notes.',
];

interface BootRequest { choices: SlotChoice[]; course: number; hole: number; golfer: number; jump: boolean; stopAtSelect?: boolean }

export function defaultChoices(store: Store): (string | null)[] {
  const choice: (string | null)[] = [null, null, null, null];
  const cur = store.current;
  if (cur) choice[cur.course.meta.preferredSlot ?? 0] = cur.id;
  for (const oc of store.courses) {
    const s = oc.course.meta.preferredSlot;
    if (oc !== cur && s !== undefined && choice[s] === null) choice[s] = oc.id;
  }
  return choice;
}

async function looksLikeBios(bytes: Uint8Array): Promise<string | undefined> {
  try {
    const z = await readZip(bytes);
    const names = new Set(z.entries.map(e => e.name.toLowerCase()));
    if (!names.has('000-lo.lo') || !names.has('sfix.sfix')) return 'This does not look like MAME\'s neogeo.zip (000-lo.lo / sfix.sfix missing).';
    return undefined;
  } catch (e) { return 'Not a zip file: ' + (e as Error).message; }
}

export async function openEmulatorPanel(o: { store: Store; rom: RomSet; title?: string; /** start as soon as there is a BIOS */ autoStart?: boolean }): Promise<void> {
  const { store, rom } = o;
  const e2e = new URLSearchParams(location.search).has('e2e');
  const src: EmuSource = emuSource();
  let bios: Uint8Array | undefined = await loadRememberedBios();
  const choice = defaultChoices(store);
  let iframe: HTMLIFrameElement | undefined;
  let running = false, paused = false, muted = e2e || localStorage.getItem('ntm-emu-muted') === '1';
  const d = h('dialog', { class: 'dlg emu', 'aria-labelledby': 'emu-title' }) as HTMLDialogElement;
  const stage = h('div', { class: 'emu-stage' }, h('p', { class: 'muted' }, 'The game appears here.'));
  const statusLine = h('p', { class: 'small', role: 'status', 'aria-live': 'polite' });
  const logBox = h('pre', { class: 'emu-log mono small', hidden: true });
  const fallback = h('div', { class: 'emu-fallback', hidden: true });
  const biosStatus = h('span', { class: 'small' });
  const remember = h('input', { type: 'checkbox', checked: !!bios }) as HTMLInputElement;
  const slotRows = h('div', { class: 'emu-slots' });
  const holeSel = h('select', { 'aria-label': 'Hole to jump to' }, Array.from({ length: 18 }, (_, i) => h('option', { value: String(i + 1), selected: i === store.holeIndex }, 'Hole ' + (i + 1)))) as HTMLSelectElement;
  const courseSel = h('select', { 'aria-label': 'Course to jump to' }) as HTMLSelectElement;
  const savedGolfer = Number(localStorage.getItem('ntm-emu-golfer') ?? '0');
  const golferSel = h('select', { 'aria-label': 'Golfer', onchange: () => localStorage.setItem('ntm-emu-golfer', golferSel.value) },
    Array.from({ length: GOLFER_COUNT }, (_, i) => h('option', { value: String(i), selected: i === savedGolfer }, 'Golfer ' + (i + 1) + (i === 0 ? ' (leftmost)' : i === GOLFER_COUNT - 1 ? ' (rightmost)' : '')))) as HTMLSelectElement;
  const jumpBox = h('input', { type: 'checkbox', checked: localStorage.getItem('ntm-emu-jump') !== '0',
    onchange: () => { localStorage.setItem('ntm-emu-jump', jumpBox.checked ? '1' : '0'); renderJump(); } }) as HTMLInputElement;
  const jumpNote = h('p', { class: 'small muted' });
  function renderJump(): void {
    jumpNote.textContent = jumpBox.checked
      ? 'Starts a 1-player stroke game with this golfer, picks the course and loads the hole in a few seconds (skips the BIOS logo, title, select screens and the hole preview). "Replay this hole" puts the ball back on the tee.'
      : 'Full boot: the BIOS, title and select screens run as on the real machine. Insert a coin (5) and press Start (1).';
    golferSel.disabled = !jumpBox.checked;
  }
  const bootBtn = h('button', { type: 'button', class: 'primary', onclick: () => void boot(false) }, 'Build and play') as HTMLButtonElement;
  const selectBtn = h('button', { type: 'button', onclick: () => void boot(true), title: 'Stop at the course select screen' }, 'Boot to course select') as HTMLButtonElement;
  const pauseBtn = h('button', { type: 'button', disabled: true, onclick: () => { paused = !paused; send({ type: 'cmd', cmd: paused ? 'pause' : 'resume' }); pauseBtn.textContent = paused ? 'Resume' : 'Pause'; } }, 'Pause') as HTMLButtonElement;
  const resetBtn = h('button', { type: 'button', disabled: true, onclick: () => { replayBtn.disabled = true; send({ type: 'cmd', cmd: 'reset' }); } }, 'Reset') as HTMLButtonElement;
  const replayBtn = h('button', { type: 'button', disabled: true, title: 'Back to the tee of this hole (instant)', onclick: () => {
    paused = false; pauseBtn.textContent = 'Pause'; send({ type: 'cmd', cmd: 'replay' }); } }, 'Replay this hole') as HTMLButtonElement;
  const muteBtn = h('button', { type: 'button', 'aria-pressed': String(muted), onclick: () => {
    if (e2e) return;
    muted = !muted; localStorage.setItem('ntm-emu-muted', muted ? '1' : '0'); muteBtn.setAttribute('aria-pressed', String(muted)); muteBtn.textContent = muted ? '🔇 Sound off' : '🔊 Sound on';
    if (running) send({ type: 'cmd', cmd: muted ? 'mute' : 'unmute' });
  } }, muted ? '🔇 Sound off' : '🔊 Sound on') as HTMLButtonElement;
  const close = () => { teardown(); d.close(); d.remove(); window.removeEventListener('message', onMessage); };

  function status(s: string): void { statusLine.textContent = s; }
  function log(s: string): void { logBox.textContent = (logBox.textContent + s + '\n').slice(-20000); }
  function send(m: Record<string, unknown>, transfer: Transferable[] = []): void {
    // file:// pages have an opaque origin (Chrome reports "file://"), so no origin can be named there;
    // the frame is one this panel created and the data is the user's own files
    const target = location.protocol === 'http:' || location.protocol === 'https:' ? location.origin : '*';
    iframe?.contentWindow?.postMessage({ ntmEmu: 1, ...m }, target, transfer);
  }
  function teardown(): void { iframe?.remove(); iframe = undefined; running = false; [pauseBtn, resetBtn, replayBtn].forEach(b => { b.disabled = true; }); }

  function renderBios(): void { biosStatus.textContent = bios ? 'neogeo.zip loaded (' + Math.round(bios.length / 1024) + ' KiB)' : 'No BIOS yet.'; }
  async function chooseBios(): Promise<void> {
    const f = await pickFile('.zip,application/zip'); if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    const bad = await looksLikeBios(bytes);
    if (bad) { biosStatus.textContent = bad; return; }
    bios = bytes; renderBios();
    if (remember.checked) await rememberBios(bytes).catch(() => announce('Could not store the BIOS on this device.'));
    if (o.autoStart && !running) void boot(false);
  }
  remember.addEventListener('change', () => { if (!remember.checked) void forgetBios(); else if (bios) void rememberBios(bios).catch(() => {}); });

  function renderSlots(): void {
    replace(slotRows, SLOTS.map((name, slot) => {
      const sel = h('select', { 'aria-label': 'Course in the ' + name + ' slot', onchange: () => { choice[slot] = sel.value || null; renderSlots(); } },
        h('option', { value: '' }, 'Original ' + name),
        store.courses.map(oc => h('option', { value: oc.id, selected: choice[slot] === oc.id, disabled: choice.some((c, i) => i !== slot && c === oc.id) }, oc.course.meta.name || 'Untitled'))) as HTMLSelectElement;
      return h('label', { class: 'emu-slot' }, name + ' ', sel);
    }));
    const prev = courseSel.value;
    replace(courseSel, SLOTS.map((name, slot) => {
      const oc = store.courses.find(c => c.id === choice[slot]);
      return h('option', { value: String(slot) }, name + ': ' + (oc ? oc.course.meta.name || 'Untitled' : 'original'));
    }));
    const active = choice.findIndex(c => c === store.current?.id);
    courseSel.value = prev && !choice.every(c => c === null) ? prev : String(active >= 0 ? active : 0);
    if (!prev) courseSel.value = String(active >= 0 ? active : 0);
  }

  function showFallback(why: string): void {
    fallback.hidden = false;
    replace(fallback, h('h3', {}, 'The emulator files are not available'),
      h('p', {}, why),
      h('p', { class: 'small' }, 'Whoever hosts this page can add them: run "npm run build:emu" and upload the dist/emu folder next to index.html (see docs/emulator.md). Until then you can test in desktop MAME:'),
      h('ol', { class: 'small' }, DESKTOP_FALLBACK.map(s => h('li', {}, s))));
  }

  let readyWait: { resolve: (v: { engine: boolean; detail: string }) => void } | undefined;
  function onMessage(ev: MessageEvent): void {
    if (!iframe || ev.source !== iframe.contentWindow) return;
    const m = ev.data as { ntmEmu?: number; type: string; engine?: boolean; detail?: string; event?: string; args?: string[]; text?: string; message?: string };
    if (!m || m.ntmEmu !== 1) return;
    if (m.type === 'ready') readyWait?.resolve({ engine: !!m.engine, detail: m.detail ?? '' });
    else if (m.type === 'log') log(m.text ?? '');
    else if (m.type === 'error') { status('Emulator error: ' + m.message); log('ERROR ' + m.message); }
    else if (m.type === 'status') {
      const a = m.args ?? [];
      d.dataset.emuState = m.event ?? '';
      switch (m.event) {
        case 'started': status(lastReq?.jump || lastReq?.stopAtSelect ? 'MAME started.' : 'MAME started. Booting the Neo Geo BIOS… (insert a coin with 5, start with 1)'); d.dataset.emuStarted = String(Math.round(performance.now() - bootT0)); break;
        case 'fast': if (a[0] === '1') status('Jumping to ' + SLOTS[lastReq?.course ?? 0] + ' slot, hole ' + (lastReq?.hole ?? 1) + '…'); break;
        case 'game': if (lastReq?.jump || lastReq?.stopAtSelect) status('The game is running. Starting a round…'); break;
        case 'mode-select': status('Choosing stroke play…'); break;
        case 'course-select': status(lastReq?.stopAtSelect ? 'At the course select screen. Use the arrow keys and A (Left Ctrl).' : 'Picking the course…'); break;
        case 'hole':
          d.dataset.emuHole = a[0] + ':' + a[1]; d.dataset.emuTeeMs = String(Math.round(performance.now() - bootT0));
          status('Playing ' + SLOTS[Number(a[0])] + ' slot, hole ' + a[1] + '. Click the game to give it the keyboard.');
          if (lastReq?.jump) replayBtn.disabled = false;
          iframe?.focus(); send({ type: 'cmd', cmd: 'focus' }); break;
        case 'replay': d.dataset.emuReplays = String(Number(d.dataset.emuReplays ?? '0') + 1); status('Back on the tee. Click the game to give it the keyboard.'); iframe?.focus(); break;
        case 'trap': status('The game stopped with an error (' + a.join(' ') + '). Please report the course file.'); break;
        case 'error': status('Quick start problem: ' + a.join(' ')); break;
        case 'exit': status('MAME exited. Press "Build and play" to start again.'); running = false; break;
      }
    }
  }
  window.addEventListener('message', onMessage);

  let lastReq: BootRequest | undefined;
  let bootT0 = 0;
  async function boot(stopAtSelect: boolean): Promise<void> {
    if (!bios) { status('Choose your neogeo.zip first (MAME\'s Neo Geo BIOS set).'); return; }
    const choices: SlotChoice[] = [];
    choice.forEach((id, slot) => { const oc = store.courses.find(c => c.id === id); if (oc) choices.push({ slot, course: oc.course }); });
    const req: BootRequest = { choices, course: Number(courseSel.value), hole: Number(holeSel.value), golfer: Number(golferSel.value), jump: jumpBox.checked && !stopAtSelect, stopAtSelect };
    lastReq = req;
    teardown(); fallback.hidden = true;
    bootBtn.disabled = selectBtn.disabled = true;
    try {
      let zip: Uint8Array;
      if (choices.length) {
        status('Building the ROM set…');
        const res = await runExport(rom, choices, (step, f) => status('Building the ROM set: ' + step + ' (' + Math.round(f * 100) + '%)'), 1);
        if (!res.ok) { status('The export has problems; open Export ROM… to see them. ' + res.issues.filter(i => i.level === 'error').map(i => i.message).slice(0, 3).join(' · ')); return; }
        zip = res.zip;
      } else { rom.reset(); zip = rom.exportZip({ level: 1 }); }
      status('Loading the emulator…');
      const engine = await src.load();
      iframe = h('iframe', { class: 'emu-frame', title: 'Neo Geo emulator (MAME)', src: engine.url, allow: 'gamepad *; autoplay *; fullscreen *' }) as HTMLIFrameElement;
      const ready = new Promise<{ engine: boolean; detail: string } | undefined>(resolve => {
        readyWait = { resolve }; setTimeout(() => resolve(undefined), READY_TIMEOUT_MS);
      });
      replace(stage, iframe);
      const r = await ready; readyWait = undefined;
      if (!r) { teardown(); replace(stage); showFallback('The player page emu/player.html did not answer (missing or blocked).'); status(''); return; }
      if (!r.engine && !engine.payload) { teardown(); replace(stage); showFallback(r.detail || 'ntmneo.js / ntmneo.wasm are missing.'); status(''); return; }
      const lua = quickStartLua({ course: req.jump || stopAtSelect ? req.course : undefined, hole: req.hole, golfer: req.golfer, jump: req.jump || stopAtSelect, stopAtSelect, muted });
      bootT0 = performance.now(); delete d.dataset.emuHole; delete d.dataset.emuTeeMs; delete d.dataset.emuReplays;
      const game = zip.slice().buffer, biosBuf = bios.slice().buffer;
      send({ type: 'boot', game, bios_zip: biosBuf, lua, hardMute: e2e, engine: engine.payload }, [game, biosBuf]);
      running = true; pauseBtn.disabled = resetBtn.disabled = false; paused = false; pauseBtn.textContent = 'Pause';
      status('Starting MAME…');
    } catch (e) {
      status('Could not start the emulator: ' + (e as Error).message);
    } finally { bootBtn.disabled = selectBtn.disabled = false; }
  }

  append(d, [
    h('h2', { id: 'emu-title' }, o.title ?? 'Test in emulator'),
    src.devNote ? h('p', { class: 'warning' }, src.devNote) : null,
    h('div', { class: 'emu-layout' },
      h('div', { class: 'emu-main' }, stage, statusLine, fallback),
      h('div', { class: 'emu-side' },
        h('fieldset', {}, h('legend', {}, 'Neo Geo BIOS'),
          h('p', { class: 'small' }, 'MAME needs your neogeo.zip (the Neo Geo BIOS set) as well as the game. It stays in this browser.'),
          h('div', { class: 'row wrap' }, h('button', { type: 'button', onclick: () => void chooseBios() }, 'Choose neogeo.zip…'), biosStatus),
          h('label', { class: 'check small' }, remember, ' Remember it on this device')),
        h('fieldset', {}, h('legend', {}, 'Courses in the ROM'), slotRows),
        h('fieldset', {}, h('legend', {}, 'Jump to'), h('div', { class: 'row wrap' }, courseSel, holeSel),
          h('label', { class: 'check small' }, jumpBox, ' Jump straight to this hole'),
          h('div', { class: 'row wrap' }, golferSel),
          jumpNote),
        h('div', { class: 'row wrap' }, bootBtn, replayBtn),
        h('div', { class: 'row wrap' }, selectBtn, pauseBtn, resetBtn, muteBtn),
        h('details', {}, h('summary', {}, 'Keyboard and gamepad'),
          h('table', { class: 'small keys' }, h('tbody', {}, KEY_HELP.map(([a, k]) => h('tr', {}, h('td', {}, a), h('td', {}, h('kbd', {}, k)))))),
          h('p', { class: 'small muted' }, 'Click the game first so it gets the keyboard. Esc quits MAME; press "Build and play" to start again.')),
        h('details', {}, h('summary', {}, 'Emulator log'), logBox),
        h('p', { class: 'small muted gpl' }, GPL_NOTICE))),
    h('div', { class: 'dlg-buttons' }, h('button', { type: 'button', onclick: close }, 'Close'))]);
  logBox.hidden = false;
  d.addEventListener('cancel', ev => { ev.preventDefault(); close(); });
  document.body.appendChild(d); d.showModal();
  renderBios(); renderSlots(); renderJump();
  if (o.autoStart) { if (bios) void boot(false); else status('One more file: choose your neogeo.zip (MAME\'s Neo Geo BIOS set) and the game starts by itself.'); }
}
