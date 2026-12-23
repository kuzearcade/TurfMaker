/**
 * Procedural sample art (our own, generated in code) used by tests and as editor examples:
 * a cactus (obstacle), a flower bed (decoration) and a mowed-diamond fairway texture (terrain).
 */
import { createImage, type RgbaImage } from '../gfx/image';

function put(img: RgbaImage, x: number, y: number, c: [number, number, number]) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const o = (y * img.width + x) * 4; img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
}
function ellipse(img: RgbaImage, cx: number, cy: number, rx: number, ry: number, c: [number, number, number], shade?: [number, number, number]) {
  for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
    const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
    if (d <= 1) put(img, x, y, shade && x > cx + rx * 0.35 ? shade : c);
  }
}

/** 32x48 saguaro-style cactus; anchor (16, 46) at the foot. */
export function cactusArt(): RgbaImage {
  const img = createImage(32, 48);
  const g: [number, number, number] = [40, 150, 60], d: [number, number, number] = [20, 90, 35], hl: [number, number, number] = [120, 210, 110];
  ellipse(img, 16, 42, 9, 3, [30, 50, 30]);              // shadow
  for (let y = 6; y <= 42; y++) for (let x = 12; x <= 20; x++) put(img, x, y, x >= 18 ? d : x <= 13 ? hl : g);
  ellipse(img, 16, 6, 4, 4, g, d);
  for (let y = 16; y <= 28; y++) for (let x = 4; x <= 8; x++) put(img, x, y, x >= 7 ? d : g);
  for (let x = 4; x <= 12; x++) for (let y = 26; y <= 29; y++) put(img, x, y, g);
  ellipse(img, 6, 16, 2.5, 2.5, g);
  for (let y = 12; y <= 24; y++) for (let x = 24; x <= 28; x++) put(img, x, y, x >= 27 ? d : g);
  for (let x = 20; x <= 28; x++) for (let y = 22; y <= 25; y++) put(img, x, y, g);
  ellipse(img, 26, 12, 2.5, 2.5, g, d);
  for (let y = 10; y < 40; y += 5) put(img, 15, y, [230, 230, 180]);
  return img;
}

/** 32x16 flower bed; anchor (16, 8) in the middle. */
export function flowerBedArt(): RgbaImage {
  const img = createImage(32, 16);
  ellipse(img, 16, 8, 15, 7, [110, 70, 40]);
  const cols: [number, number, number][] = [[230, 60, 80], [250, 220, 60], [240, 240, 240], [170, 90, 220]];
  let k = 0;
  for (let y = 3; y < 14; y += 3) for (let x = 4 + (y % 2) * 2; x < 29; x += 4) {
    const dx = (x - 16) / 15, dy = (y - 8) / 7; if (dx * dx + dy * dy > 0.8) continue;
    const c = cols[k++ % cols.length]!;
    put(img, x, y, c); put(img, x + 1, y, c); put(img, x, y - 1, [60, 160, 60]);
  }
  return img;
}

/**
 * 32x32 seamless fairway texture: a diamond mowing pattern (light and dark bands crossing at 45
 * degrees) with a faint speckle. Two cells wide and high, so it uses 4 terrain tiles.
 */
export function diamondFairwayArt(): RgbaImage {
  const img = createImage(32, 32);
  const light: [number, number, number] = [96, 200, 72], dark: [number, number, number] = [40, 128, 40], mid: [number, number, number] = [64, 164, 56];
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const a = ((x + y) >> 3) & 1, b = ((x - y + 32) >> 3) & 1;
    let c = a === b ? (a ? light : dark) : mid;
    if (((x * 7 + y * 13) % 29) === 0) c = a === b && a ? mid : light;
    put(img, x, y, c);
  }
  return img;
}
