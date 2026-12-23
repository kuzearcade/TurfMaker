/**
 * Second-generation identity pictures (A18): a brighter card photo, a map-style panel silhouette
 * and a clean emblem. All colours are our own choices or come from the user's hole art; the
 * pictures are quantised onto ROM palettes afterwards.
 */
import { dsin, dcos, datan2, dhypot } from './detmath';
/** t^1.25 (sky gradient), exact on every engine */
const skyCurve = (t: number) => t * Math.sqrt(Math.sqrt(t));
import type { RGB } from '../gfx/neocolor';
import { createImage, type RgbaImage } from '../gfx/image';
import type { Hole } from '../course/types';
import { type CellColors, teeAndPin, TREE_TYPES } from './hole-colors';
import { setPx, getPx } from './pictures';

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const mix = (a: RGB, b: RGB, t: number): RGB => [clamp(a[0] + (b[0] - a[0]) * t), clamp(a[1] + (b[1] - a[1]) * t), clamp(a[2] + (b[2] - a[2]) * t)];
const lum = (c: RGB) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

/** Colour of map cell (cx, cy) whether or not it is in the course mask (null outside the map). */
function cellAt(cc: CellColors, cx: number, cy: number, textured: boolean, clampToMap = false): RGB | null {
  let x = Math.floor(cx), y = Math.floor(cy);
  if (x < 0 || y < 0 || x >= cc.width || y >= cc.height) {
    if (!clampToMap) return null;
    x = Math.max(0, Math.min(cc.width - 1, x)); y = Math.max(0, Math.min(cc.height - 1, y)); textured = false;
  }
  const i = x * cc.height + y;
  if (textured && cc.texel) return cc.texel(i, Math.min(15, Math.floor((cx - x) * 16)), Math.min(15, Math.floor((cy - y) * 16)));
  return [cc.rgb[i * 3]!, cc.rgb[i * 3 + 1]!, cc.rgb[i * 3 + 2]!];
}

/**
 * Stretch the luminance of the opaque pixels (optionally only those flagged in 'region') so the
 * 3rd..97th percentile spans lo..hi, and scale saturation. Works in place.
 */
export function autoLevel(img: RgbaImage, lo = 28, hi = 236, satBoost = 1.25, region?: Uint8Array): void {
  const ls: number[] = [];
  const n = img.width * img.height;
  for (let i = 0; i < n; i++) {
    if (img.data[4 * i + 3]! < 128 || (region && !region[i])) continue;
    ls.push(lum([img.data[4 * i]!, img.data[4 * i + 1]!, img.data[4 * i + 2]!]));
  }
  if (ls.length < 4) return;
  ls.sort((a, b) => a - b);
  const p0 = ls[Math.floor(ls.length * 0.03)]!, p1 = ls[Math.floor(ls.length * 0.97)]!;
  const span = Math.max(16, p1 - p0);
  for (let i = 0; i < n; i++) {
    if (img.data[4 * i + 3]! < 128 || (region && !region[i])) continue;
    const c: RGB = [img.data[4 * i]!, img.data[4 * i + 1]!, img.data[4 * i + 2]!];
    const l = lum(c), nl = lo + (Math.max(p0, Math.min(p1, l)) - p0) / span * (hi - lo);
    for (let k = 0; k < 3; k++) {
      const v = l + (c[k]! - l) * satBoost; // saturation about the grey of the same luminance
      img.data[4 * i + k] = clamp(v + (nl - l));
    }
  }
}

const SKY_TOP: RGB = [72, 144, 248];
const SKY_LOW: RGB = [200, 232, 255];
const HILL: RGB = [112, 160, 136];
const TREE_D: RGB = [28, 96, 36];
const TREE_L: RGB = [96, 176, 64];
const BEYOND: RGB = [56, 120, 48];
const HAZE: RGB = [120, 176, 112];

/**
 * Card photo: a raised view from behind the tee down the line to the green, sky and distant hills
 * above, the whole hole ground (course and its surroundings) below, contrast stretched.
 * Rendered at 2x and box-filtered for clean edges.
 */
export function cardPhoto(cc: CellColors, h: Hole, W = 80, H = 64, cameraTurn = 0): RgbaImage {
  const S = 2, w = W * S, hh = H * S;
  const { tee, pin } = teeAndPin(h);
  const ang = datan2(pin.y - tee.y, pin.x - tee.x) + cameraTurn * Math.PI / 8;
  const fx = dcos(ang), fy = dsin(ang), rx = -fy, ry = fx;
  const dist = Math.max(8, dhypot(pin.x - tee.x, pin.y - tee.y) / 16);
  const horizon = Math.round(hh * 0.24), yGreen = hh * 0.5, yTee = hh - 2 * S;
  const f = w * 1.0;
  // tee at yTee, green at yGreen: eye*f/back = yTee-horizon, eye*f/(back+dist) = yGreen-horizon
  const a = yTee - horizon, b = yGreen - horizon;
  const back = dist * b / (a - b), eye = a * back / f;
  const cx0 = tee.x / 16 - fx * back, cy0 = tee.y / 16 - fy * back;
  const img = createImage(w, hh);
  const ground = new Uint8Array(w * hh);
  // surroundings (off the course and off the map): the mean colour of the hole's rough
  let sr = 0, sg = 0, sb = 0, sn = 0;
  for (let i = 0; i < cc.width * cc.height; i++) if (cc.mask[i] && (cc.surface[i] === 1 || cc.surface[i] === 2)) { sr += cc.rgb[3 * i]!; sg += cc.rgb[3 * i + 1]!; sb += cc.rgb[3 * i + 2]!; sn++; }
  const around: RGB = sn ? [sr / sn * 0.85, sg / sn * 0.85, sb / sn * 0.85].map(Math.round) as unknown as RGB : BEYOND;
  const groundAt = (gx: number, gy: number, textured: boolean): RGB => {
    const X = Math.floor(gx), Y = Math.floor(gy);
    if (X < 0 || Y < 0 || X >= cc.width || Y >= cc.height) return around;
    const i = X * cc.height + Y;
    if (cc.mask[i]) return cellAt(cc, gx, gy, textured)!;
    const s = cc.surface[i]!, c = cellAt(cc, gx, gy, false)!;
    return (s === 6 || s === 7) && lum(c) > 30 ? c : around;
  };
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
    if (y <= horizon) { setPx(img, x, y, mix(SKY_TOP, SKY_LOW, skyCurve(y / Math.max(1, horizon)))); continue; }
    const z = eye * f / (y - horizon), lat = (x - w / 2) * z / f;
    const c = groundAt(cx0 + fx * z + rx * lat, cy0 + fy * z + ry * lat, z < dist * 1.6);
    const haze = Math.min(0.3, Math.max(0, (z - dist * 1.2) / (dist * 4)));
    setPx(img, x, y, mix(c, HAZE, haze)); ground[y * w + x] = 1;
  }
  autoLevel(img, 36, 232, 1.3, ground);
  // distant hills and a tree line on the horizon (deterministic shapes)
  for (let x = 0; x < w; x++) {
    const hill = Math.round(hh * 0.07 * (0.6 + 0.4 * dsin(x / w * 5.1 + dist) * dsin(x / w * 2.3 + 1)));
    for (let j = 0; j < hill; j++) setPx(img, x, horizon - j, mix(HILL, SKY_LOW, j / Math.max(1, hill) * 0.5));
    const tl = S * (2 + ((x >> 1) * 7919 % 5 === 0 ? 2 : 0) + ((x >> 2) * 31 % 3 === 0 ? 1 : 0));
    for (let j = 0; j < tl; j++) setPx(img, x, horizon - j + 1, j >= tl - S ? TREE_L : TREE_D);
  }
  // trees of the hole as upright blobs, far first
  const trees = h.objects.filter(o => TREE_TYPES.has(o.type)).map(o => {
    const dx = o.x / 16 - cx0, dy = o.y / 16 - cy0;
    return { z: dx * fx + dy * fy, lat: dx * rx + dy * ry };
  }).filter(t => t.z > 2).sort((p, q) => q.z - p.z);
  for (const t of trees) {
    const sx = w / 2 + t.lat * f / t.z, sy = horizon + eye * f / t.z;
    const r = Math.max(S, Math.min(Math.round(hh * 0.08), Math.round(1.8 * f / t.z)));
    if (sx < -r || sx > w + r || sy > hh + r) continue;
    for (let j = 0; j < r; j++) setPx(img, sx, sy - j, [88, 60, 32]);
    for (let yy = -r; yy <= r; yy++) for (let xx = -r; xx <= r; xx++) {
      const e = (xx * xx) / (r * r * 0.7) + (yy * yy) / (r * r);
      if (e > 1) continue;
      setPx(img, sx + xx, sy - r * 1.6 + yy, xx + yy < -r * 0.5 ? TREE_L : TREE_D);
    }
  }
  // the flag
  const pdx = pin.x / 16 - cx0, pdy = pin.y / 16 - cy0, pz = pdx * fx + pdy * fy, pl = pdx * rx + pdy * ry;
  if (pz > 1) {
    const sx = Math.round(w / 2 + pl * f / pz), sy = Math.round(horizon + eye * f / pz), ph = 7 * S;
    for (let j = 0; j < ph; j++) for (let k = 0; k < S; k++) setPx(img, sx + k, sy - j, [248, 248, 248]);
    for (let j = 0; j < 3 * S; j++) for (let k = 0; k < 4 * S - j; k++) setPx(img, sx + S + k, sy - ph + j, [240, 32, 32]);
  }
  return downsample(img, S);
}

function downsample(img: RgbaImage, S: number): RgbaImage {
  const W = Math.floor(img.width / S), H = Math.floor(img.height / S), out = createImage(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const c = getPx(img, x * S + i, y * S + j); if (c) { r += c[0]; g += c[1]; b += c[2]; n++; } }
    if (n * 2 >= S * S) setPx(out, x, y, [r / n, g / n, b / n].map(Math.round) as unknown as RGB);
  }
  return out;
}

/** Rotation that turns the tee->green line to point right (map-style "wide" layout). */
function wideRotation(h: Hole): { ca: number; sa: number } {
  const { tee, pin } = teeAndPin(h);
  const a = -datan2(pin.y - tee.y, pin.x - tee.x);
  return { ca: dcos(a), sa: dsin(a) };
}

export interface Silhouette { img: RgbaImage; pin: [number, number] }

/**
 * Centre-panel map: the featured hole as a bright, filled silhouette (like a country map),
 * turned so the hole runs left to right, a darker rim, playing surfaces a shade lighter,
 * and a yellow dot on the green. Returns the picture and the dot position.
 */
export function panelSilhouette(cc: CellColors, h: Hole, maxW: number, maxH: number): Silhouette {
  const { ca, sa } = wideRotation(h);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let x = 0; x < cc.width; x++) for (let y = 0; y < cc.height; y++) {
    if (!cc.mask[x * cc.height + y]) continue;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      const u = (x + dx) * ca - (y + dy) * sa, v = (x + dx) * sa + (y + dy) * ca;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
  }
  if (!isFinite(minU)) return { img: createImage(16, 16), pin: [8, 8] };
  // fill the frame: allow up to 2.2x vertical stretch for long thin holes
  const su = (maxW - 4) / (maxU - minU);
  const sv = Math.min((maxH - 4) / (maxV - minV), su * 2.2);
  const s = Math.min(su, (maxH - 4) / (maxV - minV) * 2.2);
  const W = Math.ceil((maxU - minU) * s) + 4, Hh = Math.min(maxH, Math.ceil((maxV - minV) * sv) + 4);
  const img = createImage(W, Hh), inside = new Uint8Array(W * Hh);
  const FAIR: RGB = [104, 204, 104], ROUGH: RGB = [72, 172, 72], RIM: RGB = [16, 104, 16];
  for (let py = 0; py < Hh; py++) for (let px = 0; px < W; px++) {
    const u = (px - 2 + 0.5) / s + minU, v = (py - 2 + 0.5) / sv + minV;
    const x = u * ca + v * sa, y = -u * sa + v * ca;
    const X = Math.floor(x), Y = Math.floor(y);
    if (X < 0 || Y < 0 || X >= cc.width || Y >= cc.height || !cc.mask[X * cc.height + Y]) continue;
    const sf = cc.surface[X * cc.height + Y]!;
    setPx(img, px, py, sf === 0 || sf === 3 || sf === 4 ? FAIR : ROUGH); inside[py * W + px] = 1;
  }
  // smooth the outline: drop pixels with fewer than 3 inside neighbours, fill holes with 6+
  const sm = inside.slice();
  for (let py = 0; py < Hh; py++) for (let px = 0; px < W; px++) {
    let k = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && px + dx >= 0 && py + dy >= 0 && px + dx < W && py + dy < Hh && inside[(py + dy) * W + px + dx]) k++;
    if (inside[py * W + px] && k < 3) { sm[py * W + px] = 0; img.data[(py * W + px) * 4 + 3] = 0; }
    if (!inside[py * W + px] && k >= 6) { sm[py * W + px] = 1; setPx(img, px, py, ROUGH); }
  }
  for (let py = 0; py < Hh; py++) for (let px = 0; px < W; px++) {
    if (!sm[py * W + px]) continue;
    const edge = px === 0 || py === 0 || px === W - 1 || py === Hh - 1 || !sm[py * W + px - 1] || !sm[py * W + px + 1] || !sm[(py - 1) * W + px] || !sm[(py + 1) * W + px];
    if (edge) setPx(img, px, py, RIM);
  }
  const { pin } = teeAndPin(h);
  const pu = (pin.x / 16) * ca - (pin.y / 16) * sa, pv = (pin.x / 16) * sa + (pin.y / 16) * ca;
  const dx = Math.round((pu - minU) * s + 2), dy = Math.round((pv - minV) * sv + 2);
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
    const d = i * i + j * j;
    if (d <= 2) setPx(img, dx + i, dy + j, [255, 255, 8]);
    else if (d <= 5) setPx(img, dx + i, dy + j, [8, 8, 8]);
  }
  return { img, pin: [dx, dy] };
}

/**
 * Emblem behind the course logo text: the featured hole's green seen at a low angle as a wide
 * oval-ish shape (its real outline), a fringe ring, the flagstick and a pennant on the right.
 */
export function greenEmblem(cc: CellColors, h: Hole, W: number, Hh: number): RgbaImage {
  const img = createImage(W, Hh);
  // a smooth oval with a gentle wobble taken from the hole (so different courses differ a little)
  const seed = (h.width * 31 + h.height * 17 + h.par * 7 + h.pins.length) % 97;
  const ex = W * 0.46, ey = Hh * 0.3, ecx = W / 2, ecy = Hh * 0.64;
  const inGreen = (u: number, v: number): number => {
    const a = datan2(v, u);
    const r = 1 + 0.06 * dsin(3 * a + seed) + 0.04 * dsin(5 * a + seed * 0.37);
    return u * u + v * v <= r * r ? 1 : 0;
  };
  void cc;
  const FRINGE: RGB = [40, 136, 48], GREEN_L: RGB = [136, 224, 112], GREEN_D: RGB = [72, 176, 72], SHADOW: RGB = [24, 72, 32];
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
    const u = (x + 0.5 - ecx) / ex, v = (y + 0.5 - ecy) / ey;
    const core = inGreen(u * 1.12, v * 1.12), ring = inGreen(u, v), sh = inGreen(u, (y + 0.5 - ecy - 3) / ey);
    if (core) setPx(img, x, y, mix(GREEN_L, GREEN_D, Math.max(0, Math.min(1, (v + u * 0.3 + 0.6) / 1.6))));
    else if (ring) setPx(img, x, y, FRINGE);
    else if (sh) setPx(img, x, y, SHADOW);
  }
  // cup and flagstick right of centre, pennant blowing right
  const fx = Math.round(ecx + ex * 0.45), fy = Math.round(ecy + 1), top = Math.max(1, Math.round(Hh * 0.04));
  for (let i = -2; i <= 2; i++) setPx(img, fx + i, fy, SHADOW);
  for (let y = top; y < fy; y++) { setPx(img, fx, y, [248, 248, 248]); setPx(img, fx + 1, y, [176, 176, 176]); }
  const pw = Math.max(8, Math.round(W * 0.14)), ph = Math.max(6, Math.round(Hh * 0.22));
  for (let j = 0; j < ph; j++) {
    const len = Math.round(pw * (1 - Math.abs(j - ph / 2) / (ph / 2)));
    for (let i = 0; i < len; i++) setPx(img, fx + 2 + i, top + j, j < ph / 2 ? [248, 56, 40] : [200, 24, 24]);
  }
  return img;
}
