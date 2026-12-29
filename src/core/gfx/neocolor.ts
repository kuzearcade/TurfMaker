/**
 * Neo Geo colour words and RGB conversion.
 *
 * Hardware colour word (16 bits): bit 15 = "dark" bit, bit 14/13/12 = R/G/B
 * least-significant bit, bits 11-8 = R bits 4..1, 7-4 = G bits 4..1,
 * 3-0 = B bits 4..1. Each channel is therefore 5 bits plus a shared dark bit.
 */
export type RGB = readonly [number, number, number];

/** 5-bit channels (0..31) and the dark flag from a colour word. */
export function neoWordToRgb5(w: number): { r: number; g: number; b: number; dark: boolean } {
  return {
    r: ((w >> 7) & 0x1e) | ((w >> 14) & 1),
    g: ((w >> 3) & 0x1e) | ((w >> 13) & 1),
    b: ((w << 1) & 0x1e) | ((w >> 12) & 1),
    dark: (w & 0x8000) !== 0,
  };
}

/** Build a colour word from 5-bit channels (dark bit optional). */
export function rgb5ToNeoWord(r: number, g: number, b: number, dark = false): number {
  return ((dark ? 1 : 0) << 15) | ((r & 1) << 14) | ((g & 1) << 13) | ((b & 1) << 12)
    | (((r >> 1) & 0xf) << 8) | (((g >> 1) & 0xf) << 4) | ((b >> 1) & 0xf);
}

/**
 * Approximate display colour (8 bits per channel). The dark bit acts as a
 * sixth, inverted, least-significant bit of every channel.
 */
export function neoWordToRgb(w: number): RGB {
  const c = neoWordToRgb5(w);
  const lo = c.dark ? 0 : 1;
  const s = (v: number) => Math.round((((v << 1) | lo) * 255) / 63);
  return [s(c.r), s(c.g), s(c.b)];
}

/**
 * Brightness (0..255) of the 32 levels of a channel on the console's video output. Its converter adds up five
 * resistors (3900, 2200, 1000, 470 and 220 ohms, lowest bit first) whose values are not exact doubles, so the steps
 * are uneven: most are small, the one from level 15 to 16 is about 21. neoWordToRgb leaves this out.
 */
export const OUTPUT_LEVELS: readonly number[] = (() => {
  const w = [3900, 2200, 1000, 470, 220].map(r => 1 / r), all = w.reduce((a, b) => a + b, 0);
  return Array.from({ length: 32 }, (_, v) => Math.round(255 * w.reduce((s, x, i) => s + ((v >> i) & 1 ? x : 0), 0) / all));
})();

/** Packed little-endian RGBA (as Uint32 for an ImageData Uint32Array view), alpha 255. */
export function rgbToRgba32(c: RGB): number {
  return ((255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0]) >>> 0;
}

/** Nearest 5-bit-per-channel value for an 8-bit channel. */
export function to5(v8: number): number { return Math.max(0, Math.min(31, Math.round((v8 * 31) / 255))); }
