/** Standard MIDI file reader (formats 0 and 1): notes per track and channel, tempo, metre and loop markers. No DOM. */
export interface MidiNote { /** start and length in quarter notes */ t: number; d: number; pitch: number; vel: number; program: number }
export interface MidiPart {
  track: number; channel: number; name: string; drums: boolean;
  notes: MidiNote[];
  /** first channel volume / pan seen (0-127) */
  volume?: number; pan?: number;
}
export interface MidiSong {
  parts: MidiPart[];
  /** tempo changes: quarter-note position and beats per minute; the first is at 0 */
  tempos: { t: number; bpm: number }[];
  /** quarter notes per bar */
  bar: number;
  loopStart?: number; loopEnd?: number;
}
export class MidiError extends Error {}
export const MAX_MIDI_BYTES = 512 * 1024;
const MAX_NOTES = 60000;

export function parseMidi(b: Uint8Array): MidiSong {
  if (b.length > MAX_MIDI_BYTES) throw new MidiError('the MIDI file is larger than ' + MAX_MIDI_BYTES / 1024 + ' KB');
  const tag = (p: number) => String.fromCharCode(b[p] ?? 0, b[p + 1] ?? 0, b[p + 2] ?? 0, b[p + 3] ?? 0);
  const u16 = (p: number) => ((b[p] ?? 0) << 8) | (b[p + 1] ?? 0), u32 = (p: number) => u16(p) * 65536 + u16(p + 2);
  if (tag(0) !== 'MThd' || u32(4) < 6) throw new MidiError('this is not a standard MIDI file (.mid)');
  const format = u16(8), div = u16(12);
  if (format > 1) throw new MidiError('MIDI format 2 (independent patterns) is not supported; save it as format 0 or 1');
  if (div & 0x8000 || !div) throw new MidiError('SMPTE-timed MIDI files are not supported; save it with ticks per quarter note');
  const parts = new Map<string, MidiPart>(), tempos: MidiSong['tempos'] = [], program = new Array<number>(16).fill(0);
  let bar = 0, loopStart: number | undefined, loopEnd: number | undefined, count = 0, track = 0;
  for (let p = 8 + u32(4); p + 8 <= b.length;) {
    const len = u32(p + 4), end = p + 8 + len, isTrack = tag(p) === 'MTrk';
    if (end > b.length) throw new MidiError('the MIDI file is cut off');
    if (!isTrack) { p = end; continue; }
    let q = p + 8, t = 0, status = 0, name = '';
    const open = new Map<number, MidiNote[]>();
    const need = (n: number) => { if (q + n > end) throw new MidiError('damaged MIDI track ' + (track + 1)); };
    const vlq = () => { let v = 0; for (let i = 0; i < 4; i++) { need(1); const c = b[q++]!; v = v * 128 + (c & 127); if (c < 128) return v; } throw new MidiError('damaged MIDI track ' + (track + 1)); };
    const part = (ch: number): MidiPart => {
      const k = track + '/' + ch; let x = parts.get(k);
      if (!x) parts.set(k, x = { track, channel: ch, name, drums: ch === 9, notes: [] });
      return x;
    };
    const off = (key: number, now: number) => { const n = open.get(key)?.shift(); if (n) n.d = now - n.t; };
    while (q < end) {
      t += vlq(); need(1);
      const now = t / div;
      if (b[q]! >= 0x80) status = b[q++]!;
      if (status === 0xff) {
        need(1); const type = b[q++]!, n = vlq(); need(n);
        const text = () => { let s = ''; for (let i = 0; i < Math.min(n, 60); i++) { const c = b[q + i]!; s += c >= 32 && c < 127 ? String.fromCharCode(c) : ''; } return s.trim(); };
        if (type === 3) { name = text(); for (const x of parts.values()) if (x.track === track && !x.name) x.name = name; }
        else if (type === 6 || type === 7) { const s = text().toLowerCase(); if (s === 'loopstart') loopStart = now; else if (s === 'loopend') loopEnd = now; }
        else if (type === 0x51 && n === 3) { const us = (b[q]! << 16) | (b[q + 1]! << 8) | b[q + 2]!; if (us) tempos.push({ t: now, bpm: 60e6 / us }); }
        else if (type === 0x58 && n >= 2 && !bar && b[q]! && b[q + 1]! < 7) bar = b[q]! * 4 / (1 << b[q + 1]!);
        q += n; status = 0;
        if (type === 0x2f) break;
        continue;
      }
      if (status === 0xf0 || status === 0xf7) { const n = vlq(); need(n); q += n; status = 0; continue; }
      const cmd = status >> 4, ch = status & 15;
      if (cmd < 8 || cmd === 15) throw new MidiError('damaged MIDI track ' + (track + 1));
      const two = cmd !== 12 && cmd !== 13; need(two ? 2 : 1);
      const x = b[q++]! & 127, y = two ? b[q++]! & 127 : 0, key = ch * 128 + x;
      if (cmd === 9 && y) {
        if (++count > MAX_NOTES) throw new MidiError('the MIDI file has more than ' + MAX_NOTES + ' notes');
        const n: MidiNote = { t: now, d: 0, pitch: x, vel: y, program: program[ch]! };
        part(ch).notes.push(n); const l = open.get(key); if (l) l.push(n); else open.set(key, [n]);
      } else if (cmd === 8 || cmd === 9) off(key, now);
      else if (cmd === 12) program[ch] = x;
      else if (cmd === 11 && x === 7) part(ch).volume ??= y;
      else if (cmd === 11 && x === 10) part(ch).pan ??= y;
    }
    for (const l of open.values()) for (const n of l) n.d = Math.max(0, t / div - n.t);
    p = end; track++;
  }
  // format 0/1 files may change the program on another track after the notes were read; that is rare and harmless
  const list = [...parts.values()].filter(x => x.notes.length);
  if (!list.length) throw new MidiError('the MIDI file has no notes');
  tempos.sort((x, y) => x.t - y.t);
  if (!tempos.length || tempos[0]!.t > 0) tempos.unshift({ t: 0, bpm: 120 });
  return { parts: list, tempos, bar: bar || 4, ...(loopStart !== undefined ? { loopStart } : {}), ...(loopEnd !== undefined ? { loopEnd } : {}) };
}

/** Minimal writer (format 1), used by our own arrangements and the tests. */
export function writeMidi(o: { bpm: number; bar?: [number, number]; loopStart?: number; loopEnd?: number; tracks: { name: string; channel: number; program?: number; volume?: number; pan?: number; notes: { t: number; d: number; pitch: number; vel: number }[] }[] }, div = 96): Uint8Array {
  const vlq = (n: number) => { const r = [n & 127]; while ((n >>= 7)) r.unshift((n & 127) | 128); return r; };
  const text = (s: string) => [...s].map(c => c.charCodeAt(0) & 127);
  const chunk = (id: string, d: number[]) => [...text(id), d.length >>> 24, (d.length >> 16) & 255, (d.length >> 8) & 255, d.length & 255, ...d];
  const track = (ev: { t: number; o: number; b: number[] }[]) => {
    ev.sort((x, y) => x.t - y.t || x.o - y.o); let at = 0; const out: number[] = [];
    for (const e of ev) { const t = Math.round(e.t * div); out.push(...vlq(t - at), ...e.b); at = t; }
    out.push(0, 0xff, 0x2f, 0); return chunk('MTrk', out);
  };
  const us = Math.round(60e6 / o.bpm), sig = o.bar ?? [4, 4], marker = (t: number, s: string) => ({ t, o: 0, b: [0xff, 6, s.length, ...text(s)] });
  const out = [...chunk('MThd', [0, 1, 0, o.tracks.length + 1, div >> 8, div & 255]),
    ...track([{ t: 0, o: 0, b: [0xff, 0x51, 3, us >> 16, (us >> 8) & 255, us & 255] }, { t: 0, o: 0, b: [0xff, 0x58, 4, sig[0], Math.log2(sig[1]), 24, 8] },
      ...(o.loopStart !== undefined ? [marker(o.loopStart, 'loopStart')] : []), ...(o.loopEnd !== undefined ? [marker(o.loopEnd, 'loopEnd')] : [])])];
  for (const t of o.tracks) out.push(...track([{ t: 0, o: 0, b: [0xff, 3, t.name.length, ...text(t.name)] },
    ...(t.program !== undefined ? [{ t: 0, o: 1, b: [0xc0 | t.channel, t.program] }] : []), ...(t.volume !== undefined ? [{ t: 0, o: 1, b: [0xb0 | t.channel, 7, t.volume] }] : []),
    ...(t.pan !== undefined ? [{ t: 0, o: 1, b: [0xb0 | t.channel, 10, t.pan] }] : []),
    ...t.notes.flatMap(n => [{ t: n.t, o: 3, b: [0x90 | t.channel, n.pitch, n.vel] }, { t: n.t + n.d, o: 2, b: [0x80 | t.channel, n.pitch, 0] }])]));
  return new Uint8Array(out);
}
