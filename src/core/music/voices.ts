/**
 * Our own instruments for the YM2610 (FM and SSG), written for Turf Maker; none is taken from the game. Drums use
 * the drum kit of the game itself, by reference (voice definition 118 of group 1, General MIDI note numbers).
 * The definition formats are described in docs/format/music.md.
 */
export interface FmOp { /** frequency multiple (0 = half) */ mul: number; /** 0 loud - 127 silent, 0.75 dB steps */ tl: number; ar: number; dr: number; sr: number; sl: number; rr: number; dt?: number; ks?: number }
export interface FmPatch { type: 'fm'; name: string; alg: number; fb: number; /** octaves added to the played note */ oct?: number; /** vibrato: [delay steps, depth] */ vib?: [number, number]; /** default level 1-127 */ level: number; ops: [FmOp, FmOp, FmOp, FmOp] }
/** attack/decay/sustain rates: 0 none - 255 at once (level steps per driver tick = rate²/256); sustain 0-255 */
export interface SsgPatch { type: 'ssg'; name: string; attack: number; decay: number; sustain: number; fade: number; release: number; vib?: [number, number]; level: number }
export interface DrumPatch { type: 'drums' | 'sleigh'; name: string; level: number }
export type Patch = FmPatch | SsgPatch | DrumPatch;

const o = (mul: number, tl: number, ar: number, dr: number, sr: number, sl: number, rr: number, dt = 0, ks = 0): FmOp => ({ mul, tl, ar, dr, sr, sl, rr, dt, ks });
const fm = (name: string, level: number, alg: number, fb: number, ops: FmPatch['ops'], x: { oct?: number; vib?: [number, number] } = {}): FmPatch => ({ type: 'fm', name, level, alg, fb, ops, ...x });

export const PATCHES = {
  piano: fm('Piano', 114, 4, 4, [o(1, 34, 31, 10, 5, 4, 5, 0, 1), o(1, 4, 31, 9, 5, 3, 7, 0, 1), o(5, 46, 31, 13, 7, 6, 6, 3, 1), o(1, 10, 31, 9, 6, 3, 7, 7, 1)]),
  epiano: fm('Electric piano', 112, 4, 3, [o(1, 40, 31, 8, 4, 3, 5, 0, 1), o(1, 4, 31, 8, 5, 3, 7, 0, 1), o(14, 52, 31, 15, 8, 8, 6, 0, 1), o(1, 8, 31, 9, 5, 3, 7, 3, 1)]),
  celesta: fm('Celesta / music box', 124, 4, 0, [o(4, 44, 31, 14, 8, 6, 6, 0, 1), o(1, 0, 31, 11, 7, 4, 5, 0, 1), o(11, 54, 31, 17, 10, 8, 6, 0, 1), o(2, 18, 31, 13, 8, 5, 5, 3, 1)]),
  glockenspiel: fm('Glockenspiel', 124, 4, 0, [o(7, 46, 31, 15, 8, 7, 5, 0, 1), o(2, 1, 31, 11, 7, 4, 4, 0, 1), o(5, 50, 31, 15, 8, 7, 5, 0, 1), o(1, 16, 31, 11, 7, 4, 4, 3, 1)]),
  bells: fm('Church bells', 120, 4, 2, [o(7, 34, 31, 9, 5, 6, 3, 0, 0), o(2, 6, 31, 8, 5, 3, 3, 0, 0), o(5, 42, 31, 10, 5, 7, 3, 3, 0), o(1, 12, 31, 7, 4, 3, 3, 7, 0)]),
  marimba: fm('Marimba / xylophone', 122, 4, 0, [o(4, 40, 31, 17, 12, 9, 8, 0, 1), o(1, 3, 31, 13, 10, 5, 8, 0, 1), o(10, 52, 31, 19, 14, 9, 8, 0, 1), o(1, 14, 31, 14, 10, 6, 8, 0, 1)]),
  organ: fm('Organ', 112, 7, 2, [o(1, 10, 26, 0, 0, 0, 9), o(2, 14, 26, 0, 0, 0, 9), o(4, 24, 28, 0, 0, 0, 9), o(0, 18, 26, 0, 0, 0, 9)], { vib: [40, 1] }),
  accordion: fm('Accordion', 114, 5, 5, [o(1, 30, 22, 2, 0, 1, 8), o(1, 10, 18, 0, 0, 0, 8, 3), o(2, 20, 18, 0, 0, 0, 8, 7), o(1, 12, 18, 0, 0, 0, 8, 7)], { vib: [30, 1] }),
  guitar: fm('Nylon guitar', 118, 4, 5, [o(1, 36, 31, 13, 7, 5, 6, 0, 1), o(1, 3, 31, 10, 6, 4, 7, 0, 1), o(3, 44, 31, 15, 8, 7, 6, 3, 1), o(1, 12, 31, 11, 6, 4, 7, 7, 1)]),
  steel: fm('Steel guitar', 122, 4, 6, [o(1, 30, 31, 11, 6, 4, 6, 3, 1), o(1, 4, 31, 9, 6, 3, 7, 0, 1), o(4, 40, 31, 13, 7, 5, 6, 7, 1), o(2, 14, 31, 11, 7, 4, 7, 3, 1)]),
  harp: fm('Harp', 114, 4, 1, [o(2, 42, 31, 13, 7, 6, 5, 0, 1), o(1, 3, 31, 10, 6, 4, 5, 0, 1), o(1, 44, 31, 12, 7, 5, 5, 0, 1), o(1, 12, 31, 10, 6, 4, 5, 3, 1)]),
  bass: fm('Bass', 124, 0, 3, [o(1, 38, 31, 12, 4, 5, 8, 0, 1), o(0, 44, 31, 11, 4, 5, 8), o(1, 32, 31, 12, 5, 4, 8), o(1, 2, 31, 9, 5, 3, 9)]),
  tuba: fm('Tuba', 116, 3, 4, [o(1, 36, 20, 7, 0, 3, 8), o(1, 44, 20, 5, 0, 2, 8), o(2, 46, 20, 6, 0, 2, 8), o(1, 2, 22, 8, 1, 2, 9)]),
  strings: fm('Strings', 116, 4, 5, [o(1, 33, 17, 4, 0, 2, 5), o(1, 8, 14, 2, 0, 1, 6, 3), o(2, 38, 17, 4, 0, 2, 5, 7), o(1, 10, 13, 2, 0, 1, 6, 7)], { vib: [45, 1] }),
  choir: fm('Choir', 116, 4, 2, [o(1, 42, 15, 3, 0, 1, 5), o(1, 7, 13, 2, 0, 1, 6, 3), o(3, 48, 15, 4, 0, 2, 5), o(1, 9, 12, 2, 0, 1, 6, 7)], { vib: [40, 1] }),
  brass: fm('Brass', 118, 4, 6, [o(1, 28, 18, 7, 0, 2, 8), o(1, 6, 20, 5, 0, 1, 9), o(1, 34, 17, 7, 0, 2, 8, 3), o(1, 9, 19, 5, 0, 1, 9, 7)], { vib: [50, 1] }),
  horn: fm('French horn', 114, 4, 3, [o(1, 38, 17, 6, 0, 2, 7), o(1, 6, 17, 4, 0, 1, 8), o(1, 42, 16, 6, 0, 2, 7, 3), o(1, 9, 16, 4, 0, 1, 8, 7)], { vib: [50, 1] }),
  reed: fm('Saxophone / oboe', 122, 2, 5, [o(1, 32, 21, 6, 0, 2, 8), o(3, 48, 21, 6, 0, 3, 8), o(2, 38, 21, 7, 0, 2, 8), o(1, 0, 20, 5, 0, 1, 9)], { vib: [36, 2] }),
  clarinet: fm('Clarinet', 114, 4, 0, [o(2, 36, 20, 5, 0, 1, 8), o(1, 5, 19, 3, 0, 1, 9), o(2, 46, 20, 5, 0, 1, 8), o(3, 30, 19, 4, 0, 1, 9)], { vib: [45, 1] }),
  flute: fm('Flute', 116, 4, 1, [o(2, 50, 20, 6, 0, 2, 8), o(1, 4, 18, 4, 0, 1, 8), o(1, 52, 20, 5, 0, 2, 8), o(2, 28, 17, 4, 0, 1, 8)], { vib: [30, 2] }),
  lead: fm('Synth lead', 120, 4, 7, [o(1, 26, 31, 5, 0, 1, 8), o(1, 1, 28, 5, 0, 1, 9), o(2, 30, 31, 5, 0, 1, 8, 3), o(1, 4, 28, 5, 0, 1, 9, 7)], { vib: [40, 2] }),
  square: { type: 'ssg', name: 'Square (soft, held)', attack: 160, decay: 14, sustain: 170, fade: 5, release: 36, vib: [40, 1], level: 60 } as SsgPatch,
  pluck: { type: 'ssg', name: 'Square (plucked)', attack: 255, decay: 24, sustain: 60, fade: 10, release: 30, level: 66 } as SsgPatch,
  drums: { type: 'drums', name: 'Drums (the game\'s own kit)', level: 96 } as DrumPatch,
  sleigh: { type: 'sleigh', name: 'Sleigh bells', level: 92 } as DrumPatch,
} satisfies Record<string, Patch>;
export type PatchId = keyof typeof PATCHES;
export const PATCH_IDS = Object.keys(PATCHES) as PatchId[];
export const patchOf = (id: PatchId): Patch => PATCHES[id];
export const isPatchId = (s: string): s is PatchId => Object.prototype.hasOwnProperty.call(PATCHES, s);

/** General MIDI program (0-127) -> instrument, by family with a few exceptions. */
export function patchForProgram(p: number): PatchId {
  const one: Record<number, PatchId> = { 4: 'epiano', 5: 'epiano', 6: 'steel', 7: 'steel', 8: 'celesta', 9: 'glockenspiel', 10: 'celesta', 11: 'glockenspiel', 12: 'marimba', 13: 'marimba', 14: 'bells', 15: 'steel',
    21: 'accordion', 22: 'accordion', 23: 'accordion', 24: 'guitar', 45: 'harp', 46: 'harp', 47: 'bass', 52: 'choir', 53: 'choir', 54: 'choir', 58: 'tuba', 60: 'horn', 71: 'clarinet', 98: 'celesta', 108: 'marimba', 112: 'glockenspiel', 114: 'marimba' };
  if (one[p]) return one[p]!;
  const fam: PatchId[] = ['piano', 'celesta', 'organ', 'steel', 'bass', 'strings', 'strings', 'brass', 'reed', 'flute', 'lead', 'strings', 'lead', 'guitar', 'marimba', 'lead'];
  return fam[(p >> 3) & 15]!;
}

const vibrato = (v?: [number, number]) => v ? [0x80, v[0], 15, v[1], 24, 0] : [0, 0, 0, 0, 0, 0];
/** Voice definition bytes in the driver's format. */
export function encodePatch(p: FmPatch | SsgPatch): Uint8Array {
  const out = p.type === 'fm'
    ? [1, 0xf0, (p.fb << 3) | p.alg, 0, 0, (p.oct ?? 0) & 255,
      ...p.ops.flatMap(x => [((x.dt ?? 0) << 4) | x.mul, x.tl, ((x.ks ?? 0) << 6) | x.ar, x.dr, x.sr, (x.sl << 4) | x.rr, 0]),
      0, 0, 0, 0, 0, 0, ...vibrato(p.vib), 0, 0, 0, 0]
    : [0, 0, 0, p.attack, p.decay, 255 - p.sustain, p.fade, p.release, 0, 0, 0, 0, 0, 0, ...vibrato(p.vib), 0, 0, 0, 0];
  return new Uint8Array(out);
}
