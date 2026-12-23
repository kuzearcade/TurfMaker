/**
 * Procedural sample panoramas (our own, generated in code) for tests, the e2e suite and as a
 * starting point in the theme manager: a sunset over rolling hills and a starry night.
 * Both wrap seamlessly (every feature is a periodic function of the column).
 */
import { createImage, type RgbaImage } from '../gfx/image';
import { BAND_WIDTH, BAND_HEIGHT } from './model';

const TAU = Math.PI * 2;
function lerp(a: readonly number[], b: readonly number[], t: number): [number, number, number] {
  return [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t, a[2]! + (b[2]! - a[2]!) * t];
}
function put(img: RgbaImage, x: number, y: number, c: readonly number[]) {
  const o = (y * img.width + x) * 4; img.data[o] = c[0]!; img.data[o + 1] = c[1]!; img.data[o + 2] = c[2]!; img.data[o + 3] = 255;
}
/** Periodic ridge height (0..1) at column x: a sum of sines whose periods divide the band width. */
function ridge(x: number, seed: number, harmonics: number[]): number {
  let v = 0, n = 0;
  harmonics.forEach((k, i) => { const a = 1 / (i + 1); v += a * Math.sin(TAU * k * x / BAND_WIDTH + seed * (i + 1.7)); n += a; });
  return 0.5 + 0.5 * v / n;
}

/** Orange-to-violet sunset sky, a low sun, two hill ridges and a lake strip at the bottom. */
export function sunsetPanorama(): RgbaImage {
  const img = createImage(BAND_WIDTH, BAND_HEIGHT);
  const top = [70, 40, 120], mid = [230, 110, 80], low = [255, 200, 120];
  for (let y = 0; y < BAND_HEIGHT; y++) for (let x = 0; x < BAND_WIDTH; x++) {
    const t = y / (BAND_HEIGHT * 0.75);
    let c = t < 0.6 ? lerp(top, mid, t / 0.6) : lerp(mid, low, Math.min(1, (t - 0.6) / 0.4));
    const dx = Math.min(Math.abs(x - 384), BAND_WIDTH - Math.abs(x - 384)), dy = y - 62;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < 10) c = [255, 240, 190]; else if (d < 22) c = lerp([255, 220, 150], c, (d - 10) / 12);
    put(img, x, y, c);
  }
  for (let x = 0; x < BAND_WIDTH; x++) {
    const far = Math.round(48 + 18 * ridge(x, 1.3, [2, 5, 9]));
    const near = Math.round(62 + 14 * ridge(x, 4.1, [3, 7, 13]));
    for (let y = far; y < BAND_HEIGHT; y++) put(img, x, y, lerp([120, 70, 120], [90, 60, 110], (y - far) / 30));
    for (let y = near; y < BAND_HEIGHT; y++) put(img, x, y, lerp([50, 80, 60], [30, 60, 40], (y - near) / 30));
    for (let y = 86; y < BAND_HEIGHT; y++) put(img, x, y, ((x + y * 3) % 11) < 2 ? [255, 190, 130] : [70, 90, 140]);
  }
  return img;
}

/** Night sky: deep blue gradient, stars, a moon and a dark tree line. */
export function nightPanorama(): RgbaImage {
  const img = createImage(BAND_WIDTH, BAND_HEIGHT);
  for (let y = 0; y < BAND_HEIGHT; y++) for (let x = 0; x < BAND_WIDTH; x++) {
    let c = lerp([8, 10, 40], [40, 60, 120], y / BAND_HEIGHT);
    const h = (x * 73 + y * 151) % 997;
    if (h < 4 && y < 60) c = [240, 240, 255];
    const dx = Math.min(Math.abs(x - 120), BAND_WIDTH - Math.abs(x - 120)), dy = y - 24;
    if (dx * dx + dy * dy < 64) c = [250, 250, 220];
    put(img, x, y, c);
  }
  for (let x = 0; x < BAND_WIDTH; x++) {
    const top = Math.round(66 + 10 * ridge(x, 2.2, [4, 16, 32]));
    for (let y = top; y < BAND_HEIGHT; y++) put(img, x, y, [10, 30, 20]);
  }
  return img;
}
