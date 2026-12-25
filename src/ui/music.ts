/**
 * Music: the songs a course can use (bundled ones and the user's own), listening to them, and importing a MIDI file.
 * The conversion to the game's sound driver is in src/core/music; what files are supported is in docs/music.md.
 */
import { h, replace, announce } from './dom';
import type { Store } from './store';
import type { AssetLibrary, ResolvedAsset } from '../core/library';
import { slugId } from '../core/library/library';
import type { RomSet } from '../core/rom/romset';
import { parseMidi, type MidiSong } from '../core/music/midi';
import { arrange, type Arrangement, type MusicSettings, type PartSetting } from '../core/music/arrange';
import { encodeSong } from '../core/music/sequence';
import { encodeMusic, isMusicAsset, musicArrangement, newMusicAsset, type MusicAsset } from '../core/music/model';
import { PATCHES, PATCH_IDS, patchForProgram, type PatchId } from '../core/music/voices';
import { MUSIC_SPACE } from '../core/music/install';
import { renderSteps, romDrums, type GameDrums } from '../core/music/preview';
import { base64ToBytes } from '../core/artgen/png';
import { bytesToBase64 } from '../core/customassets/png-encode';
import { HolePatch, MetaPatch } from './commands';
import { download, pickFile, safeFileName } from './files';
import { creditLine } from './third-party';

export const MUSIC_DOCS = 'https://github.com/kuzearcade/TurfMaker/blob/main/docs/music.md';
type Dialog = (title: string, body: HTMLElement[], buttons: [string, () => boolean | void, string?][]) => HTMLDialogElement;
export interface MusicDeps { store: Store; dialog: Dialog; library?: AssetLibrary; rom?: RomSet | null; /** something was chosen or saved */ changed: () => void }

// ---------------------------------------------------------------- listening

let playing: { stop: () => void } | undefined;
export function stopMusic(): void { playing?.stop(); }
let drumKit: { rom: RomSet; get: GameDrums } | undefined;
function drumsOf(rom: RomSet | null | undefined): GameDrums | undefined {
  if (!rom) return undefined;
  if (drumKit?.rom !== rom) try {
    drumKit = { rom, get: romDrums(rom.original('200-m1.m1'), (['200-v1.v1', '200-v2.v2', '200-v3.v3', '200-v4.v4'] as const).map(f => rom.original(f))) };
  } catch { return undefined; }
  return drumKit.get;
}

/** A Listen / Stop button for whatever 'get' returns at the time it is pressed. */
export function listenButton(rom: RomSet | null | undefined, get: () => Arrangement): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'small listen', onclick: () => void toggle() }, 'Listen') as HTMLButtonElement;
  let mine: { stop: () => void } | undefined;
  const toggle = async () => {
    if (mine) { mine.stop(); return; }
    stopMusic();
    let ctx: AudioContext | undefined, off = false;
    const me = mine = playing = { stop: () => { off = true; void ctx?.close().catch(() => {}); b.textContent = 'Listen'; mine = undefined; if (playing === me) playing = undefined; } };
    try {
      const a = get(), sr = 32000;
      ctx = new AudioContext();                       // made in the click, so that browsers allow it to play
      const steps = renderSteps(a, sr, drumsOf(rom)); let until = performance.now() + 25, r = steps.next();
      while (!r.done) {
        if (performance.now() > until) { b.textContent = 'Preparing ' + Math.round(r.value * 100) + ' % (stop)'; await new Promise(x => setTimeout(x, 0)); if (off) return; until = performance.now() + 25; }
        r = steps.next();
      }
      const buf = ctx.createBuffer(2, r.value.left.length, sr); buf.getChannelData(0).set(r.value.left); buf.getChannelData(1).set(r.value.right);
      const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.onended = () => me.stop();
      b.textContent = 'Stop'; b.dataset.seconds = String(Math.round(buf.duration)); ctx.resume().catch(() => {}); src.start();   // rejects when stopped at once

    } catch (e) { me.stop(); announce('This music cannot be played: ' + (e as Error).message); }
  };
  return b;
}

// ---------------------------------------------------------------- choosing

export function musicItems(lib: AssetLibrary | undefined): (ResolvedAsset & { asset: MusicAsset })[] {
  return (lib?.enabledAssets() ?? []).filter((r): r is ResolvedAsset & { asset: MusicAsset } => isMusicAsset(r.asset));
}
/** <optgroup> with every song, for the music selects; values are 'song:' + ref. */
export function songOptions(lib: AssetLibrary | undefined, current: string | undefined): HTMLElement[] {
  const items = musicItems(lib);
  const out: HTMLElement[] = items.length ? [h('optgroup', { label: 'Songs' }, items.map(r => h('option', { value: 'song:' + r.ref, selected: r.ref === current }, r.asset.name || r.asset.id)))] : [];
  if (current && !items.some(r => r.ref === current)) out.push(h('option', { value: 'song:' + current, selected: true }, 'Missing song: ' + current));
  return out;
}

export function useSong(store: Store, ref: string, hole?: number): void {
  const c = store.course; if (!c) return;
  if (hole !== undefined) store.exec(new HolePatch('Hole song', hole, c, { song: ref }));
  else store.exec(new MetaPatch('Song', c, { themes: { ...(c.themes ?? {}), song: ref } }));
}

const time = (a: Arrangement) => { const s = Math.round(a.length / a.rate); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

/** One song with its credit, Listen and Use buttons. */
export function musicCard(d: MusicDeps, r: ResolvedAsset & { asset: MusicAsset }, extra: HTMLElement[] = []): HTMLElement {
  const { store } = d, hi = store.holeIndex, c = store.course;
  let info = '';
  try { const e = encodeMusic(r.asset); info = time(e.arrangement) + ' · ' + e.song.bytes.length.toLocaleString() + ' bytes'; } catch (e) { info = 'cannot be used: ' + (e as Error).message; }
  const inUse = c?.themes?.song === r.ref;
  return h('div', { class: 'tp-card tp-music', 'data-ref': r.ref }, h('strong', {}, r.asset.name || r.asset.id), r.asset.author || r.asset.licence || r.asset.source ? creditLine(r.asset) : null,
    h('div', { class: 'small muted' }, info), inUse ? h('div', { class: 'small' }, '✔ plays on this course') : null,
    h('div', { class: 'row' }, listenButton(d.rom, () => musicArrangement(r.asset)),
      h('button', { type: 'button', class: 'small', onclick: () => { useSong(store, r.ref); announce('"' + r.asset.name + '" now plays on every hole of this course.'); d.changed(); } }, 'Use on this course'),
      h('button', { type: 'button', class: 'small', onclick: () => { useSong(store, r.ref, hi); announce('"' + r.asset.name + '" now plays on hole ' + (hi + 1) + '.'); d.changed(); } }, 'Only hole ' + (hi + 1)), extra));
}

export function openMusic(d: MusicDeps): void {
  const { store, library } = d;
  const list = h('div'), current = h('p', { class: 'small', role: 'status' });
  const render = () => {
    stopMusic();
    const again: MusicDeps = { ...d, changed: () => { render(); d.changed(); } };
    const items = musicItems(library), own = items.filter(r => !r.bundled), bundled = items.filter(r => r.bundled), c = store.course;
    const nameOf = (ref: string) => items.find(r => r.ref === ref)?.asset.name ?? ref, holes = c?.holes.filter(x => x.song).length ?? 0;
    replace(current, c?.themes?.song ? 'This course plays "' + nameOf(c.themes.song) + '".' : 'This course plays the game\'s original music.', holes ? ' ' + holes + (holes === 1 ? ' hole has' : ' holes have') + ' a song of their own.' : '',
      c && (c.themes?.song || holes) ? [' ', h('button', { type: 'button', class: 'small', onclick: () => {
        const t = { ...(c.themes ?? {}) }; delete t.song;
        store.exec(new MetaPatch('Original music', c, { themes: Object.keys(t).length ? t : undefined }));
        c.holes.forEach((x, i) => { if (x.song) store.exec(new HolePatch('Original music', i, c, { song: undefined })); });
        render(); d.changed(); announce('Back to the original music.');
      } }, 'Back to the original music')] : null);
    replace(list, h('h3', {}, 'My songs'),
      own.length ? h('div', { class: 'tp-grid wide' }, own.map(r => musicCard(again, r, [
        h('button', { type: 'button', class: 'small', onclick: () => openMusicEditor(again, { edit: r.asset }) }, 'Edit…'),
        h('button', { type: 'button', class: 'small', onclick: () => download(safeFileName(r.asset.name || r.asset.id, '.ntmassets.xml'), library!.exportAssetsXml([r.asset.id]), 'application/xml') }, 'Export'),
        h('button', { type: 'button', class: 'small danger', onclick: () => { if (confirm('Delete "' + r.asset.name + '"? Courses that use it can no longer be exported with it.')) void library!.remove(r.asset.id).then(() => { render(); d.changed(); }); } }, 'Delete')])))
        : h('p', { class: 'small muted' }, 'None yet. Import a MIDI file (.mid) to make one.'),
      h('h3', {}, 'Songs that come with the editor'), h('div', { class: 'tp-grid wide' }, bundled.map(r => musicCard(again, r))));
  };
  const dlg = d.dialog('Music', [
    h('p', { class: 'small' }, 'Give a course its own music. A song replaces the original tune while a hole is played; it is converted into data for the game\'s own sound chip, so it plays in emulators and on real hardware. ',
      h('a', { href: MUSIC_DOCS, target: '_blank', rel: 'noopener noreferrer' }, 'What files work and how to prepare them')),
    current,
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', disabled: !library, onclick: () => void importMidi() }, 'Import MIDI file…')),
    h('div', { class: 'tp-body' }, list)], [['Close', () => {}]]);
  dlg.classList.add('third-party', 'music');
  dlg.addEventListener('close', stopMusic);
  render();

  async function importMidi(): Promise<void> {
    const f = await pickFile('.mid,.midi,.kar,audio/midi,audio/x-midi'); if (!f) return;
    const again: MusicDeps = { ...d, changed: () => { render(); d.changed(); } };
    try {
      const bytes = new Uint8Array(await f.arrayBuffer()); parseMidi(bytes);
      openMusicEditor(again, { midi: bytes, name: f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() });
    } catch (e) {
      const audio = /\.(mp3|ogg|wav|flac|m4a|mod|xm|it|s3m|vgm|vgz)$/i.test(f.name);
      d.dialog('This file cannot be used', [h('p', {}, f.name + ': ' + (e as Error).message + '.'),
        audio ? h('p', {}, 'Recordings and tracker modules cannot be converted: the game plays notes, not recordings. Look for a MIDI version, or save the song as a standard MIDI file from your music program.') : h('p', {}, 'Save the song as a standard MIDI file (format 0 or 1) and try again.')], [['Close', () => {}]]);
    }
  }
}

// ---------------------------------------------------------------- import / edit

export function openMusicEditor(d: MusicDeps, o: { edit: MusicAsset } | { midi: Uint8Array; name: string }): void {
  const old = 'edit' in o ? o.edit : undefined, midi = old ? base64ToBytes(old.midi) : (o as { midi: Uint8Array }).midi;
  const song: MidiSong = parseMidi(midi);
  const parts = new Map<number, PartSetting>((old?.behaviour.parts ?? []).map(p => [p.part, { ...p }]));
  const text = (v: string, id: string, ph = '') => h('input', { type: 'text', value: v, maxlength: '120', placeholder: ph, 'data-testid': id }) as HTMLInputElement;
  const name = text(old?.name ?? (o as { name: string }).name, 'music-name'), author = text(old?.author ?? '', 'music-author', 'Composer and who made the MIDI file');
  const licence = text(old?.licence ?? '', 'music-licence', 'e.g. CC0-1.0, CC-BY-4.0, public domain'), source = text(old?.source ?? '', 'music-source', 'https://…');
  const tempo = h('input', { type: 'number', min: '25', max: '400', value: String(old?.behaviour.tempo ?? 100), oninput: () => refresh() }) as HTMLInputElement;
  const loop = h('input', { type: 'checkbox', checked: old?.behaviour.loop !== false, onchange: () => refresh() }) as HTMLInputElement;
  const status = h('div', { class: 'small', role: 'status', 'data-testid': 'music-status' }), problem = h('p', { class: 'error small', role: 'alert' });
  const field = (label: string, el: HTMLElement, hint = '') => h('label', { class: 'field' }, label, el, hint ? h('small', { class: 'muted' }, hint) : null);

  const settings = (): MusicSettings => {
    const t = Math.round(Number(tempo.value));
    const list = [...parts.values()].filter(p => p.patch || p.octave || (p.volume !== undefined && p.volume !== 100)).sort((a, b) => a.part - b.part);
    return { ...(loop.checked ? {} : { loop: false }), ...(t >= 25 && t <= 400 && t !== 100 ? { tempo: t } : {}), ...(list.length ? { parts: list } : {}) };
  };
  const now = () => arrange(song, settings());
  let timer = 0;
  const refresh = () => { clearTimeout(timer); timer = window.setTimeout(() => {
    try {
      const a = now(), n = encodeSong(a).bytes.length;
      replace(status, 'Length ' + time(a) + ' · ' + a.channels.length + ' of 14 channels · ' + n.toLocaleString() + ' bytes (all songs of an export share about ' + (MUSIC_SPACE / 1024).toFixed(0) + ' KB)',
        n > MUSIC_SPACE * 0.8 ? h('div', { class: 'warning' }, '⚠ This song is too long to fit safely. Shorten it or switch parts off.') : null, a.warnings.map(w => h('div', { class: 'warning' }, '⚠ ' + w[0]!.toUpperCase() + w.slice(1) + '.')));
      problem.textContent = '';
    } catch (e) { replace(status); problem.textContent = (e as Error).message; }
  }, 120); };
  const patch = (i: number, p: Partial<PartSetting>) => { const n = { ...(parts.get(i) ?? { part: i }), ...p }; if (n.patch === undefined) delete n.patch; parts.set(i, n); refresh(); };
  const rows = song.parts.map((p, i) => {
    const s = parts.get(i), auto: PatchId = p.drums ? 'drums' : patchForProgram(p.notes[0]!.program), label = p.name || 'Track ' + (p.track + 1);
    const inst = h('select', { 'aria-label': 'Instrument for ' + label, onchange: () => patch(i, { patch: (inst.value || undefined) as PatchId | 'off' | undefined }) },
      h('option', { value: '', selected: !s?.patch }, 'Automatic: ' + PATCHES[auto].name), PATCH_IDS.map(id => h('option', { value: id, selected: s?.patch === id }, PATCHES[id].name)),
      h('option', { value: 'off', selected: s?.patch === 'off' }, 'Off (leave out)')) as HTMLSelectElement;
    const vol = h('input', { type: 'number', min: '0', max: '200', step: '10', value: String(s?.volume ?? 100), 'aria-label': 'Volume of ' + label + ' in percent', oninput: () => patch(i, { volume: Math.min(200, Math.max(0, Math.round(Number(vol.value)) || 0)) }) }) as HTMLInputElement;
    const oct = h('select', { 'aria-label': 'Octave of ' + label, disabled: p.drums, onchange: () => patch(i, { octave: Number(oct.value) }) }, [-2, -1, 0, 1, 2].map(n => h('option', { value: String(n), selected: (s?.octave ?? 0) === n }, n > 0 ? '+' + n : String(n)))) as HTMLSelectElement;
    return h('tr', {}, h('td', {}, label, h('div', { class: 'small muted' }, 'channel ' + (p.channel + 1))), h('td', {}, p.notes.length.toLocaleString()), h('td', {}, inst), h('td', {}, vol), h('td', {}, oct));
  });
  const save = async (use: boolean): Promise<void> => {
    try {
      const src = source.value.trim();
      if (!name.value.trim()) { problem.textContent = 'Give the song a name.'; return; }
      if (src && !/^https:\/\/[^\s"'<>]{1,300}$/.test(src)) { problem.textContent = 'The source must be a web address starting with https://, or empty.'; return; }
      const lib = d.library!, id = old?.id ?? lib.freeId(slugId(name.value));
      const a = newMusicAsset({ id, name: name.value.trim(), midi: old?.midi ?? bytesToBase64(midi), settings: settings(), author: author.value.trim(), licence: licence.value.trim(), ...(src ? { source: src } : {}) });
      encodeMusic(a);
      await lib.save(a);
      if (use) useSong(d.store, 'user:' + id);
      stopMusic(); dlg.close(); dlg.remove(); d.changed();
      announce('Saved "' + a.name + '"' + (use ? '; it now plays on every hole of this course.' : '.'));
    } catch (e) { problem.textContent = 'The song could not be saved: ' + (e as Error).message; }
  };
  const dlg = d.dialog(old ? 'Edit song' : 'Import music', [
    h('div', { class: 'tp-body' }, field('Name', name),
      h('div', { class: 'row' }, field('Author', author), field('Licence', licence)), field('Source (optional)', source),
      h('p', { class: 'small muted' }, 'Only import music you are allowed to use. The song travels inside the course files you share, together with these details; most songs you know are protected, and so are many MIDI files of old tunes.'),
      h('div', { class: 'row' }, field('Tempo in percent', tempo), h('label', { class: 'check' }, loop, ' Repeat for ever')),
      h('table', { class: 'music-parts' }, h('thead', {}, h('tr', {}, h('th', {}, 'Part'), h('th', {}, 'Notes'), h('th', {}, 'Instrument'), h('th', {}, 'Volume %'), h('th', {}, 'Octave'))), h('tbody', {}, rows))),
    h('div', { class: 'row' }, listenButton(d.rom, now), h('small', { class: 'muted' }, 'A close imitation of the sound chip.')), status, problem,
  ], [['Cancel', () => { stopMusic(); }], ['Save', () => { void save(false); return false; }], ['Save and use on this course', () => { void save(true); return false; }, 'primary']]);
  dlg.classList.add('third-party', 'music-editor');
  dlg.addEventListener('close', stopMusic);
  refresh();
}
