/**
 * Renders an arrangement to audio for the "Listen" button: a small model of the YM2610's FM and square-wave voices
 * driven by our instrument settings. Close to the chip, not a cycle-exact emulation. Drums come from the user's own
 * ROM set (GameDrums), read at runtime.
 */
import type { Arrangement } from './arrange';
import { PATCHES, type FmPatch, type SsgPatch } from './voices';
import { decodeAdpcmA, sleighSample, ADPCM_A_RATE } from './sleigh';

/** sample for a General MIDI drum note */
export type GameDrums = (pitch: number) => Float32Array | undefined;

/** The game's drum kit, read from the user's ROM files (sound program + the four sample ROMs). */
export function romDrums(m1: Uint8Array, v: Uint8Array[]): GameDrums {
  const u16 = (p: number) => m1[p]! | m1[p + 1]! << 8, rec = (p: number) => (m1[p + 2]! & 1) * 0x10000 + u16(p);
  const def = rec(0x57a1 + 512 + 118 * 4), rows = rec(def + 12), base = m1[def + 16]!, cache = new Map<number, Float32Array | undefined>();
  return pitch => {
    if (pitch < base) return undefined;
    const row = m1[def + 17 + pitch - base]!;
    if (!cache.has(row)) {
      const from = u16(rows + 5 * row + 1) << 8, to = (u16(rows + 5 * row + 3) + 1) << 8, rom = v[from >> 21], at = from & 0x1fffff;
      cache.set(row, rom && to > from && to - from < 0x40000 ? decodeAdpcmA(rom.subarray(at, at + to - from)) : undefined);
    }
    return cache.get(row);
  };
}

const loud = (x: number) => (x / 127) ** 2;
const DT = [0, 0.8, 1.6, 2.4, 0, -0.8, -1.6, -2.4];   // detune, about this many cents at middle C

/** decibels per second for an envelope rate 0-31 with key scaling */
function dbPerSecond(rate: number, ks: number, block: number): number {
  if (!rate) return 0;
  const r = Math.min(63, 2 * rate + (block >> (3 - ks)));
  return 18518 / 2 ** (11 - (r >> 2)) * (4 + (r & 3)) / 8 * 0.09375;
}

function fmNote(out: Float32Array, at: number, len: number, sr: number, p: FmPatch, pitch: number, gain: number, pan: [number, number], outR: Float32Array): void {
  const f = 440 * 2 ** ((pitch - 69) / 12 + (p.oct ?? 0)), block = Math.max(0, Math.min(31, Math.round((pitch - 12) / 12 * 4)));
  const ops = p.ops.map(o => {
    const ks = o.ks ?? 0;
    return { inc: f * (o.mul || 0.5) * 2 ** (DT[o.dt ?? 0]! / 1200) / sr, tl: 10 ** (-0.75 * o.tl / 20), ph: 0, db: 96, stage: 0,
      ar: o.ar >= 31 ? 1e9 : dbPerSecond(o.ar, ks, block), dr: dbPerSecond(o.dr, ks, block), sr: dbPerSecond(o.sr, ks, block), sl: o.sl === 15 ? 93 : o.sl * 3, rr: dbPerSecond(o.rr * 2 + 1, ks, block), amp: 0 };
  });
  const step = 32, dt = step / sr, fb = p.fb ? 2 ** (p.fb - 7) * 2 : 0;   // cycles
  const [a, b, c, d] = ops as [typeof ops[0], typeof ops[0], typeof ops[0], typeof ops[0]];
  let y1 = 0, y2 = 0, n = 0; const S = (x: number) => Math.sin(2 * Math.PI * x), M = 4, vibDepth = p.vib ? 2 * p.vib[1] / 256 : 0;
  for (let i = 0; at + i < out.length; i++, n++) {
    if (n % step === 0) {
      let quiet = true;
      const rel = i >= len, vt = i / sr - (p.vib?.[0] ?? 0) * 0.006;
      const bend = vibDepth && vt > 0 ? 2 ** (vibDepth * Math.min(1, vt * 3) * (2 * Math.abs(2 * ((vt * 5.2) % 1) - 1) - 1)) : 1;
      for (const o of ops) {
        if (rel) o.db += o.rr * dt;
        else if (o.stage === 0) { if (o.ar >= 1e9) { o.db = 0; o.stage = 1; } else { o.db *= Math.exp(-o.ar * dt / 1.5); if (o.db < 0.3) { o.db = 0; o.stage = 1; } } }
        else if (o.stage === 1) { o.db += o.dr * dt; if (o.db >= o.sl) o.stage = 2; }
        else o.db += o.sr * dt;
        o.db = Math.min(96, o.db); if (o.db < 90) quiet = false;
        o.amp = 10 ** (-o.db / 20) * o.tl; (o as { step?: number }).step = o.inc * bend;
      }
      if (quiet && rel) return;
    }
    for (const o of ops) o.ph += (o as unknown as { step: number }).step;
    const x1 = a.amp * S(a.ph + fb * (y1 + y2) / 2); y2 = y1; y1 = x1;
    let s: number;
    switch (p.alg) {
      case 0: s = d.amp * S(d.ph + M * c.amp * S(c.ph + M * b.amp * S(b.ph + M * x1))); break;
      case 1: s = d.amp * S(d.ph + M * c.amp * S(c.ph + M * (x1 + b.amp * S(b.ph)))); break;
      case 2: s = d.amp * S(d.ph + M * (x1 + c.amp * S(c.ph + M * b.amp * S(b.ph)))); break;
      case 3: s = d.amp * S(d.ph + M * (b.amp * S(b.ph + M * x1) + c.amp * S(c.ph))); break;
      case 4: s = b.amp * S(b.ph + M * x1) + d.amp * S(d.ph + M * c.amp * S(c.ph)); break;
      case 5: s = b.amp * S(b.ph + M * x1) + c.amp * S(c.ph + M * x1) + d.amp * S(d.ph + M * x1); break;
      case 6: s = b.amp * S(b.ph + M * x1) + c.amp * S(c.ph) + d.amp * S(d.ph); break;
      default: s = x1 + b.amp * S(b.ph) + c.amp * S(c.ph) + d.amp * S(d.ph);
    }
    out[at + i]! += s * gain * pan[0]; outR[at + i]! += s * gain * pan[1];
  }
}

function ssgNote(out: Float32Array, outR: Float32Array, at: number, len: number, sr: number, p: SsgPatch, pitch: number, gain: number, pan: [number, number]): void {
  const inc = 440 * 2 ** ((pitch - 69) / 12) / sr, rate = (r: number) => r * r / 256 * 166.8 / sr;
  let level = 0, ph = 0, stage = 0;
  for (let i = 0; at + i < out.length; i++) {
    if (i >= len) { level -= rate(p.release); if (level <= 0) return; }
    else if (stage === 0) { level += rate(p.attack); if (level >= 255) { level = 255; stage = 1; } }
    else if (stage === 1) { level -= rate(p.decay); if (level <= p.sustain) stage = 2; }
    else level = Math.max(0, level - rate(p.fade));
    const db = Math.round(6.6438 * Math.log2(Math.max(1e-3, level / 255)) * 3.01 / 3) * 2;  // the chip has 15 loudness steps
    ph += inc; const s = (ph % 1 < 0.5 ? 1 : -1) * 10 ** (db / 20) * gain;
    out[at + i]! += s * pan[0]; outR[at + i]! += s * pan[1];
  }
}

/** Relative loudness of the chip's three sections, measured against an emulator's output. */
export const MIX = { fm: 0.107, ssg: 0.15, drums: 0.5 };

export interface Rendered { left: Float32Array; right: Float32Array }
export function renderPreview(a: Arrangement, sr: number, drums?: GameDrums, seconds = 90): Rendered {
  const g = renderSteps(a, sr, drums, seconds);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}
/** The same in small steps (yields the share done), so that a page can stay responsive. */
export function* renderSteps(a: Arrangement, sr: number, drums?: GameDrums, seconds = 90): Generator<number, Rendered> {
  const n = Math.ceil(Math.min(seconds, a.length / a.rate + 1.5) * sr), left = new Float32Array(n), right = new Float32Array(n);
  const total = a.channels.reduce((s, c) => s + c.notes.length, 0); let done = 0;
  for (const c of a.channels) {
    const pan: [number, number] = c.pan === 64 ? [1, 1] : c.pan < 64 ? [1, 0] : [0, 1];
    for (const x of c.notes) {
      if (++done % 4 === 0) yield done / total;
      const at = Math.round(x.t / a.rate * sr), len = Math.round(x.len / a.rate * sr), g = loud(c.level) * loud(x.vel), p = PATCHES[x.patch];
      if (at >= n) continue;
      if (p.type === 'fm') fmNote(left, at, len, sr, p, x.pitch, g * MIX.fm, pan, right);
      else if (p.type === 'ssg') ssgNote(left, right, at, len, sr, p, x.pitch, g * MIX.ssg, pan);
      else {
        const s = p.type === 'sleigh' ? decodeAdpcmA(sleighSample()) : drums?.(x.pitch); if (!s) continue;
        for (let i = 0; at + i < n; i++) { const q = i * ADPCM_A_RATE / sr, k = q | 0; if (k + 1 >= s.length) break; const v = (s[k]! + (s[k + 1]! - s[k]!) * (q - k)) * g * MIX.drums; left[at + i]! += v * pan[0]; right[at + i]! += v * pan[1]; }
      }
    }
  }
  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(left[i]!), Math.abs(right[i]!));
  if (peak) for (let i = 0; i < n; i++) { left[i]! *= 0.8 / peak; right[i]! *= 0.8 / peak; }
  return { left, right };
}
