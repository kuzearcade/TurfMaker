/** MIDI song + settings -> what the sound chip can play: up to 14 channels, 4 FM, 3 square-wave and 6 drum voices. */
import type { MidiSong } from './midi';
import { PATCHES, patchForProgram, isPatchId, type FmPatch, type PatchId } from './voices';

export interface PartSetting { /** index in MidiSong.parts */ part: number; patch?: PatchId | 'off'; /** percent, default 100 */ volume?: number; /** octave shift */ octave?: number }
export interface MusicSettings { /** default true */ loop?: boolean; /** percent of the file's tempo, default 100 */ tempo?: number; parts?: PartSetting[] }

export interface SongNote { t: number; len: number; pitch: number; vel: number; patch: PatchId }
export interface SongChannel { notes: SongNote[]; level: number; pan: number; /** 0 = most important, 255 = first to be cut */ priority: number; label: string }
export interface Arrangement {
  /** driver ticks per second and per quarter note */
  rate: number; ppq: number;
  length: number; loopStart: number; loop: boolean;
  channels: SongChannel[];
  warnings: string[];
}
/** the driver's timer: at most one tick per interrupt */
export const MAX_RATE = 166.8;
export const VOICES = { fm: 4, ssg: 3, drums: 6 } as const;
export const MAX_CHANNELS = 14;
type Kind = keyof typeof VOICES;
export const voiceKind = (p: PatchId): Kind => { const t = PATCHES[p].type; return t === 'fm' ? 'fm' : t === 'ssg' ? 'ssg' : 'drums'; };
/** General MIDI drum notes played with our sleigh bells */
const SLEIGH_NOTES = new Set([54, 83]);
/** note the sleigh bell definition answers to */
export const SLEIGH_PITCH = 64;

/** Quarter-note position -> position at the main tempo, so that tempo changes become note positions. */
function timeMap(m: MidiSong): { bpm: number; at: (t: number) => number } {
  // main tempo = the one in force for the longest stretch
  const end = Math.max(...m.parts.flatMap(p => p.notes.map(n => n.t + n.d)));
  const share = new Map<number, number>();
  m.tempos.forEach((x, i) => { const to = Math.min(end, m.tempos[i + 1]?.t ?? end); if (to > x.t) share.set(x.bpm, (share.get(x.bpm) ?? 0) + to - x.t); });
  const bpm = [...share.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? m.tempos[0]!.bpm;
  return { bpm, at: t => {
    let out = 0;
    for (let i = 0; i < m.tempos.length; i++) {
      const a = m.tempos[i]!, to = m.tempos[i + 1]?.t ?? Infinity;
      if (t <= a.t) break;
      out += (Math.min(t, to) - a.t) * bpm / a.bpm;
    }
    return out;
  } };
}

export function arrange(m: MidiSong, s: MusicSettings = {}): Arrangement {
  const warnings: string[] = [], tm = timeMap(m);
  const bpm = Math.min(400, Math.max(20, tm.bpm * (s.tempo ?? 100) / 100));
  const ppq = bpm / 60 * 48 <= MAX_RATE ? 48 : bpm / 60 * 24 <= MAX_RATE ? 24 : 12;
  const all = m.parts.flatMap(p => p.notes);
  const first = Math.min(...all.map(n => n.t)), last = Math.max(...all.map(n => n.t + n.d));
  const from = Math.min(first, m.loopStart ?? Infinity) >= m.bar ? Math.floor(Math.min(first, m.loopStart ?? Infinity) / m.bar + 1e-6) * m.bar : 0;
  const to = m.loopEnd !== undefined && m.loopEnd > first ? m.loopEnd : from + Math.max(1, Math.ceil((last - from) / m.bar - 0.1)) * m.bar;
  const tick = (t: number) => Math.round((tm.at(t) - tm.at(from)) * ppq);
  const length = Math.max(1, tick(to));
  let loopStart = m.loopStart !== undefined && m.loopStart > from && m.loopStart < to ? tick(m.loopStart) : 0;
  // files differ a lot in how hard their notes are struck: bring the loud ones to the same level
  const strong = all.map(n => n.vel).sort((a, b) => a - b)[Math.floor(all.length * 0.95)]!, push = Math.min(2, 118 / strong);
  const set = new Map((s.parts ?? []).map(x => [x.part, x]));

  let chans: (SongChannel & { kind: Kind; auto: boolean; mean: number })[] = [];
  m.parts.forEach((p, i) => {
    const o = set.get(i);
    if (o?.patch === 'off') return;
    const groups = new Map<string, SongNote[]>();
    for (const n of p.notes) {
      if (n.t >= to - 1e-6) continue;
      let patch: PatchId = o?.patch && isPatchId(o.patch) ? o.patch : p.drums ? SLEIGH_NOTES.has(n.pitch) ? 'sleigh' : 'drums' : patchForProgram(n.program);
      const t = tick(n.t), drum = voiceKind(patch) === 'drums';
      let pitch = n.pitch;
      if (patch === 'sleigh') pitch = SLEIGH_PITCH;
      else if (patch === 'drums') pitch = Math.min(81, Math.max(27, pitch));
      else { pitch += 12 * (o?.octave ?? 0); while (pitch > 108) pitch -= 12; while (pitch < 24) pitch += 12; }
      const len = drum ? Math.max(6, Math.round(ppq / 2)) : Math.max(2, Math.min(256, Math.min(tick(n.t + n.d), length) - t) - 1);
      const g = voiceKind(patch); let l = groups.get(g); if (!l) groups.set(g, l = []);
      l.push({ t, len, pitch, vel: Math.min(127, Math.max(1, Math.round(n.vel * push))), patch });
    }
    for (const [g, notes] of groups) {
      if (!notes.length) continue;
      notes.sort((a, b) => a.t - b.t || b.pitch - a.pitch);
      const uniq = notes.filter((n, k) => { const q = notes[k - 1]; return !q || q.t !== n.t || q.pitch !== n.pitch || q.patch !== n.patch; });
      const base = PATCHES[uniq[0]!.patch].level;
      chans.push({ kind: g as Kind, auto: !o?.patch, notes: uniq, mean: uniq.reduce((a, n) => a + n.pitch, 0) / uniq.length,
        level: Math.min(127, Math.max(1, Math.round(base * Math.min(1, (p.volume ?? 100) / 100) * (o?.volume ?? 100) / 100))),
        pan: p.pan === undefined || Math.abs(p.pan - 64) < 24 ? 64 : p.pan < 64 ? 0 : 127, priority: 0, label: p.name || 'Track ' + (p.track + 1) });
    }
  });
  if (!chans.length) throw new Error('every part of the music is switched off');
  if (chans.length > MAX_CHANNELS) {
    const drop = [...chans].sort((a, b) => a.notes.length - b.notes.length).slice(0, chans.length - MAX_CHANNELS);
    warnings.push('the music has ' + chans.length + ' parts and the game plays ' + MAX_CHANNELS + ': the shortest are left out (' + drop.map(c => c.label).join(', ') + ')');
    chans = chans.filter(c => !drop.includes(c));
  }
  // importance: the lowest part (bass), then loud, high, single-note parts (melody) before quiet chords
  const chord = (c: typeof chans[0]) => c.notes.filter((n, i) => c.notes[i - 1]?.t === n.t).length / c.notes.length;
  const score = (c: typeof chans[0]) => c.mean + 80 * c.level / 127 * c.notes.reduce((a, n) => a + n.vel, 0) / c.notes.length / 127 - 25 * chord(c);
  const tuned = chans.filter(c => c.kind !== 'drums').sort((a, b) => score(b) - score(a));
  const low = tuned.length > 2 ? tuned.reduce((a, c) => c.mean < a.mean ? c : a) : undefined;
  const order = low ? [low, ...tuned.filter(c => c !== low)] : tuned;
  order.forEach((c, i) => { c.priority = i < 3 ? 0 : Math.min(252, 247 + i); });
  for (const c of chans) if (c.kind === 'drums') c.priority = 253;

  // move spare parts to the square-wave voices while more than four FM notes sound at once
  const peak = (list: typeof chans) => { const ev = list.flatMap(c => c.notes.flatMap(n => [[n.t, 1], [n.t + n.len, -1]] as [number, number][])).sort((a, b) => a[0] - b[0] || a[1] - b[1]); let n = 0, hi = 0; for (const e of ev) { n += e[1]; hi = Math.max(hi, n); } return hi; };
  for (const c of [...order].reverse()) {
    if (peak(chans.filter(x => x.kind === 'fm')) <= VOICES.fm) break;
    if (!c.auto || c.kind !== 'fm' || c === order[0] || c === order[1]) continue;
    if (peak([...chans.filter(x => x.kind === 'ssg'), c]) > VOICES.ssg) continue;
    // instruments that die away (piano, guitar, bells) become plucked, the others held
    const was = PATCHES[c.notes[0]!.patch] as FmPatch;
    for (const n of c.notes) n.patch = (PATCHES[n.patch] as FmPatch).ops[1].sl >= 3 ? 'pluck' : 'square';
    c.kind = 'ssg'; c.level = Math.max(1, Math.round(c.level / was.level * PATCHES[c.notes[0]!.patch].level));
  }
  // still too many at once: keep the important parts, then the outer notes of a chord
  let cut = 0;
  for (const kind of ['fm', 'ssg', 'drums'] as Kind[]) {
    const list = chans.filter(c => c.kind === kind).flatMap(c => c.notes.map(n => ({ c, n }))).sort((a, b) => a.n.t - b.n.t || a.c.priority - b.c.priority || b.n.pitch - a.n.pitch);
    let on: typeof list = [];
    const gone = new Set<SongNote>();
    for (const x of list) {
      on = on.filter(y => y.n.t + y.n.len > x.n.t);
      if (on.length < VOICES[kind]) { on.push(x); continue; }
      const old = on.filter(y => y.n.t < x.n.t && y.c.priority >= x.c.priority).sort((a, b) => b.c.priority - a.c.priority || a.n.t - b.n.t)[0];
      if (old) { old.n.len = x.n.t - old.n.t; on = on.filter(y => y !== old); on.push(x); if (kind !== 'drums') cut++; }
      else { gone.add(x.n); cut++; }
    }
    if (gone.size) for (const c of chans) c.notes = c.notes.filter(n => !gone.has(n));
  }
  if (cut) warnings.push(cut + ' notes are cut short or left out because more notes sound at once than the chip has voices (' + VOICES.fm + ' FM, ' + VOICES.ssg + ' square wave, ' + VOICES.drums + ' drums)');
  if (s.loop === false) loopStart = 0;
  return { rate: bpm / 60 * ppq, ppq, length, loopStart, loop: s.loop !== false, warnings,
    channels: chans.filter(c => c.notes.length).map(({ notes, level, pan, priority, label }) => ({ notes, level, pan, priority, label })) };
}
