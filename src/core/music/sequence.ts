/**
 * Arrangement -> sequences for the game's sound driver (docs/format/music.md): one stream per channel, repeated
 * passages stored once and called. All jumps are relative, so a song can be placed anywhere inside one 16 KiB page.
 */
import type { Arrangement, SongNote } from './arrange';
import type { PatchId } from './voices';

export interface EncodedSong { bytes: Uint8Array; /** start of each channel in bytes */ entries: { at: number; priority: number }[]; patches: PatchId[]; /** where a voice number goes, to fill in on install */ fix: { at: number; patch: PatchId }[]; rate: number }

type Ev = { k: string; b: (s: State) => (number | PatchId)[] };
interface State { pitch: number; delay: number; gate: number; vel: number }
const fresh = (): State => ({ pitch: 0x40, delay: 0xc0, gate: 0xc0, vel: 0x7f });
const wait = (n: number): Ev => ({ k: 'w' + n, b: () => [0xcb, n] });
const voice = (p: PatchId): Ev => ({ k: 'v' + p, b: () => [0xc1, p, 0] });
const note = (pitch: number, delay: number, gate: number, vel: number): Ev => ({ k: [pitch, delay, gate, vel].join(), b: s => {
  const step = pitch - s.pitch, rel = step >= -11 && step <= 11;
  const out = [(rel ? (step + 11) << 3 : 0xb8) | (delay === s.delay ? 1 : 0) | (gate === s.gate ? 2 : 0) | (vel === s.vel ? 4 : 0)];
  if (!rel) out.push(pitch);
  if (delay !== s.delay) out.push(delay);
  if (gate !== s.gate) out.push(gate);
  if (vel !== s.vel) out.push(vel);
  s.pitch = pitch; s.delay = delay; s.gate = gate; s.vel = vel;
  return out;
} });

function events(notes: SongNote[], from: number, to: number): Ev[] {
  const out: Ev[] = []; let now = from, patch: PatchId | undefined;
  const rest = (n: number) => { while (n > 0) { const k = Math.min(255, n); out.push(wait(k)); n -= k; } };
  notes.forEach((n, i) => {
    if (n.t > now) { rest(n.t - now); now = n.t; }
    if (n.patch !== patch) { out.push(voice(n.patch)); patch = n.patch; }
    const next = notes[i + 1]?.t ?? to, gap = next - n.t, d = Math.min(255, gap);
    // four velocity steps keep the data small and are finer than the ear needs here
    out.push(note(n.pitch, d, n.len, Math.min(127, Math.max(4, Math.round(n.vel / 4) * 4))));
    now = n.t + d;
  });
  rest(to - now);
  return out;
}

const size = (ev: Ev[]) => { const s = fresh(); return ev.reduce((n, e) => n + e.b(s).length, 0); };
type Item = Ev | { call: number };

/** Longest passages first: every passage that occurs again (same length, not overlapping) becomes a subroutine. */
function share(streams: Ev[][]): { streams: Item[][]; subs: Ev[][] } {
  let work: Item[][] = streams; const subs: Ev[][] = [];
  const longest = Math.max(1, ...streams.map(s => s.length));
  for (let len = Math.min(400, longest); len >= 3; len = Math.min(len - 1, Math.floor(len * 0.85))) {
    const seen = new Map<string, { s: number; i: number }[]>();
    work.forEach((st, s) => {
      let run = 0;
      for (let i = 0; i < st.length; i++) {
        run = 'call' in st[i]! ? 0 : run + 1;
        if (run < len) continue;
        const a = i - len + 1, key = st.slice(a, i + 1).map(e => (e as Ev).k).join(' ');
        const l = seen.get(key); if (!l) seen.set(key, [{ s, i: a }]); else if (l[l.length - 1]!.s !== s || l[l.length - 1]!.i + len <= a) l.push({ s, i: a });
      }
    });
    const taken = work.map(st => new Uint8Array(st.length));
    const cuts = work.map(() => new Map<number, number>());
    for (const l of [...seen.values()].filter(x => x.length > 1).sort((a, b) => b.length - a.length)) {
      const free = l.filter(o => { for (let i = 0; i < len; i++) if (taken[o.s]![o.i + i]) return false; return true; });
      if (free.length < 2) continue;
      const body = work[free[0]!.s]!.slice(free[0]!.i, free[0]!.i + len) as Ev[], n = size(body);
      // a call costs 3 bytes, the return 1, and the note after it may have to repeat its settings
      if (n * free.length <= n + 1 + free.length * 6) continue;
      const id = subs.push(body) - 1;
      for (const o of free) { cuts[o.s]!.set(o.i, id); taken[o.s]!.fill(1, o.i, o.i + len); }
    }
    work = work.map((st, s) => {
      if (!cuts[s]!.size) return st;
      const out: Item[] = [];
      for (let i = 0; i < st.length;) { const id = cuts[s]!.get(i); if (id === undefined) out.push(st[i++]!); else { out.push({ call: id }); i += len; } }
      return out;
    });
  }
  return { streams: work, subs };
}

export function encodeSong(a: Arrangement): EncodedSong {
  const chans = a.channels.map(c => {
    const intro = c.notes.filter(n => n.t < a.loopStart), body = c.notes.filter(n => n.t >= a.loopStart);
    return { c, parts: [...(a.loopStart ? [events(intro, 0, a.loopStart)] : []), events(body, a.loopStart, a.length)] };
  });
  const flat = chans.flatMap(x => x.parts), shared = share(flat);
  const out: number[] = [], fix: EncodedSong['fix'] = [], calls: { at: number; sub: number }[] = [], entries: EncodedSong['entries'] = [];
  const emit = (items: Item[]) => {
    let s = fresh();
    for (const e of items) {
      if ('call' in e) { out.push(0xc4, 0, 0); calls.push({ at: out.length - 2, sub: e.call }); s = fresh(); continue; }
      for (const b of e.b(s)) { if (typeof b === 'string') { fix.push({ at: out.length, patch: b }); out.push(0); } else out.push(b); }
    }
  };
  const rel = (at: number, target: number) => { const d = (target - (at + 2)) & 0xffff; out[at] = d & 255; out[at + 1] = d >> 8; };
  let k = 0;
  for (const { c, parts } of chans) {
    entries.push({ at: out.length, priority: c.priority });
    out.push(0xc3, 0, 0xcc, c.pan, 0xce, c.level);
    if (parts.length > 1) emit(shared.streams[k++]!);
    const loop = out.length;
    emit(shared.streams[k++]!);
    if (a.loop) { out.push(0xc2, 0, 0); rel(out.length - 2, loop); } else out.push(0xc5);
  }
  const at = shared.subs.map(body => { const p = out.length; emit(body); out.push(0xc5); return p; });
  for (const c of calls) rel(c.at, at[c.sub]!);
  const patches = [...new Set(a.channels.flatMap(c => c.notes.map(n => n.patch)))];
  return { bytes: new Uint8Array(out), entries, patches, fix, rate: a.rate };
}

export interface PlayedNote { t: number; len: number; pitch: number; vel: number; voice: number }
/** Run one channel for a number of ticks the way the driver does; used by the export's own check and the tests. */
export function playChannel(b: Uint8Array, start: number, ticks: number): { notes: PlayedNote[]; end?: number } {
  const notes: PlayedNote[] = [], stack: number[] = [];
  let p = start, t = 0, voice = -1, s = fresh();
  const word = () => { const w = b[p]! | b[p + 1]! << 8; p += 2; return p + (w > 0x7fff ? w - 0x10000 : w); };
  for (let guard = 0; t < ticks; guard++) {
    if (guard > 2_000_000 || p < 0 || p >= b.length) throw new Error('sequence runs away at ' + p);
    const c = b[p++]!;
    if (c < 0xc0) {
      s.pitch = (c & 0xf8) === 0xb8 ? b[p++]! : s.pitch + (c >> 3) - 11;
      if (!(c & 1)) s.delay = b[p++]!;
      if (!(c & 2)) s.gate = b[p++]!;
      if (!(c & 4)) s.vel = b[p++]!;
      if (s.gate) notes.push({ t, len: s.gate, pitch: s.pitch, vel: s.vel, voice });
      t += s.delay;
    } else if (c === 0xc1) { voice = b[p]! | b[p + 1]! << 8; p += 2; }
    else if (c === 0xc2) { p = word(); s = fresh(); }
    else if (c === 0xc4) { const to = word(); if (stack.length === 3) throw new Error('call stack full'); stack.push(p); p = to; s = fresh(); }
    else if (c === 0xc5) { const r = stack.pop(); if (r === undefined) return { notes, end: t }; p = r; s = fresh(); }
    else if (c === 0xcb) t += b[p++]!;
    else if (c === 0xc3 || c === 0xcc || c === 0xce) p++;
    else throw new Error('unexpected command ' + c.toString(16));
  }
  return { notes };
}
