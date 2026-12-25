/** Sleigh bells: a short sample we compute ourselves (no recording), in the chip's ADPCM-A format. */
export const ADPCM_A_RATE = 18518.5;

/** ADPCM-A step sizes: 16 * 1.1^n, rounded down (49 steps). */
export const STEPS = Array.from({ length: 49 }, (_, i) => Math.floor(16 * Math.pow(1.1, i)));
const ADJUST = [-1, -1, -1, -1, 2, 5, 7, 9];

/** 12-bit samples -> ADPCM-A, high nibble first, padded to whole 256-byte pages. */
export function encodeAdpcmA(pcm: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(Math.ceil(pcm.length / 512) * 256).fill(0x80);
  let acc = 0, step = 0;
  for (let i = 0; i < out.length * 2; i++) {
    const s = i < pcm.length ? pcm[i]! : 0, size = STEPS[step]!;
    const diff = s - acc, sign = diff < 0 ? 8 : 0;
    let m = Math.min(7, Math.floor(Math.abs(diff) * 8 / size / 2));
    const delta = Math.floor((2 * m + 1) * size / 8);
    acc = Math.max(-2048, Math.min(2047, acc + (sign ? -delta : delta)));
    step = Math.max(0, Math.min(48, step + ADJUST[m]!));
    const n = sign | m, k = i >> 1; out[k] = i & 1 ? (out[k]! & 0xf0) | n : n << 4;
  }
  return out;
}
export function decodeAdpcmA(b: Uint8Array): Float32Array {
  const out = new Float32Array(b.length * 2); let acc = 0, step = 0;
  for (let i = 0; i < out.length; i++) {
    const n = i & 1 ? b[i >> 1]! & 15 : b[i >> 1]! >> 4, m = n & 7, d = Math.floor((2 * m + 1) * STEPS[step]! / 8);
    acc = (acc + (n & 8 ? -d : d)) << 20 >> 20;
    step = Math.max(0, Math.min(48, step + ADJUST[m]!)); out[i] = acc / 2048;
  }
  return out;
}

let cached: Uint8Array | undefined;
export function sleighSample(): Uint8Array {
  if (cached) return cached;
  // a dozen small bells, each struck a moment after the last, over a little noise
  const n = 4608, pcm = new Float64Array(n); let seed = 0x2545f491;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  for (let k = 0; k < 14; k++) {
    const at = Math.floor(rnd() * 260), f = 3300 + 4700 * rnd(), g = 0.5 + 0.5 * rnd(), decay = 520 + 700 * rnd();
    for (let i = at; i < n; i++) { const t = i - at, e = g * Math.exp(-t / decay) * Math.min(1, t / 6); pcm[i] = pcm[i]! + e * (Math.sin(2 * Math.PI * f * t / ADPCM_A_RATE) + 0.4 * Math.sin(2 * Math.PI * f * 1.083 * t / ADPCM_A_RATE)); }
  }
  let last = 0; for (let i = 0; i < n; i++) { const w = rnd() * 2 - 1; pcm[i] = pcm[i]! + (w - last) * 0.9 * Math.exp(-i / 240); last = w; }
  const peak = pcm.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
  return cached = encodeAdpcmA(Array.from(pcm, x => Math.round(x / peak * 1700)));
}
