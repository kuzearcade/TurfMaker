/**
 * Generated identity pictures. Each function returns an RGBA picture (quantised later onto the
 * target palette) built only from the user's hole data and colours taken from their ROM.
 */
import type { RGB } from '../gfx/neocolor';
import { createImage, type RgbaImage } from '../gfx/image';
import type { Hole } from '../course/types';
import { type CellColors, sampleCell, teeAndPin, TREE_TYPES } from './hole-colors';
import { dsin, dcos, datan2, dhypot } from './detmath';

export function setPx(img: RgbaImage, x: number, y: number, c: RGB, a = 255): void {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const o = (y * img.width + x) * 4;
  img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = a;
}
export function getPx(img: RgbaImage, x: number, y: number): RGB | null {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return null;
  const o = (y * img.width + x) * 4;
  if (img.data[o + 3]! < 128) return null;
  return [img.data[o]!, img.data[o + 1]!, img.data[o + 2]!];
}
const shade = (c: RGB, f: number): RGB => [Math.min(255, Math.round(c[0] * f)), Math.min(255, Math.round(c[1] * f)), Math.min(255, Math.round(c[2] * f))];

function disc(img: RgbaImage, cx: number, cy: number, r: number, c: RGB, hi?: RGB): void {
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    if (x * x + y * y > r * r + r * 0.3) continue;
    setPx(img, cx + x, cy + y, hi && x + y < -r * 0.6 ? hi : c);
  }
}

/** A conifer seen from the side: a triangle 3r tall, lit on the left. */
function cone(img: RgbaImage, cx: number, base: number, r: number, dark: RGB, light: RGB): void {
  const hgt = Math.max(3, Math.round(r * 3));
  for (let j = 0; j < hgt; j++) {
    const half = Math.max(0, Math.round((j + 1) * r / hgt));
    for (let x = -half; x <= half; x++) setPx(img, cx + x, base - hgt + j + 1, x < 0 ? light : dark);
  }
}

const TREE_DARK: RGB = [24, 72, 32];
const TREE_LIGHT: RGB = [72, 136, 56];
const WALL_TOP: RGB = [176, 128, 72];
const WALL_BOTTOM: RGB = [104, 64, 32];

/**
 * Flat map colours by surface, like the original hole pictures and minimap strips (water blue,
 * bunkers pale sand, cart paths tan, trees as dark clusters). Built at run time from the target
 * palette (nearest entry to a neutral prototype colour per role) or learned from the user's
 * original art (see identity/strip-style.ts).
 */
export interface MapStyle {
  /** colour per surface code (0 fairway, 1 rough, 2 heavy rough, 3 green, 4 tee, 5 out of bounds, 6 water, 7 sea, 8 hard/cart path, 0xB bunker) */
  surface: Partial<Record<number, RGB>>;
  /** cells inside the picture whose surface has no colour */
  other: RGB;
  tree: { dark: RGB; light: RGB };
  /** drop shadow under the right/bottom edge (strips) */
  shadow?: RGB;
  /** light outline around the course (strips without a shadow colour) */
  outline?: RGB;
  /** snap a derived colour (shading) onto the target palette */
  snap?: (c: RGB) => RGB;
}

/** Neutral prototype colours per map role (not game data: plain golf-map colours). */
export const MAP_PROTOTYPES = {
  fairway: [96, 200, 40] as RGB, rough: [40, 120, 24] as RGB, heavy: [16, 80, 16] as RGB, green: [160, 248, 72] as RGB,
  tee: [136, 224, 64] as RGB, bunker: [236, 236, 176] as RGB, water: [16, 96, 208] as RGB, path: [184, 156, 88] as RGB,
  ob: [32, 96, 24] as RGB, treeDark: [8, 64, 8] as RGB, treeLight: [56, 144, 16] as RGB, shadow: [104, 56, 16] as RGB,
};

function nearest(pal: readonly RGB[], c: RGB, from = 1): RGB {
  let best = pal[from] ?? c, bd = Infinity;
  for (let i = from; i < pal.length; i++) {
    const p = pal[i]!; const d = (p[0] - c[0]) ** 2 * 3 + (p[1] - c[1]) ** 2 * 4 + (p[2] - c[2]) ** 2 * 2;
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

/** A map style made of the palette entries nearest to the prototypes (index 0 is transparent). */
export function styleFromPalette(pal: readonly RGB[], proto = MAP_PROTOTYPES): MapStyle {
  const n = (c: RGB) => nearest(pal, c);
  return {
    surface: { 0: n(proto.fairway), 1: n(proto.rough), 2: n(proto.heavy), 3: n(proto.green), 4: n(proto.tee), 5: n(proto.ob), 6: n(proto.water), 7: n(proto.water), 8: n(proto.path), 0xb: n(proto.bunker) },
    other: n(proto.ob), tree: { dark: n(proto.treeDark), light: n(proto.treeLight) },
    snap: n,
  };
}

function styledCell(cc: CellColors, st: MapStyle, cx: number, cy: number): RGB | null {
  const x = Math.floor(cx), y = Math.floor(cy);
  if (x < 0 || y < 0 || x >= cc.width || y >= cc.height) return null;
  const i = x * cc.height + y;
  if (!cc.mask[i]) return null;
  return st.surface[cc.surface[i]!] ?? st.other;
}

export interface ObliqueView {
  /** world (map units) -> picture pixel */
  project(x: number, y: number): [number, number];
  width: number; height: number;
}

/**
 * The 3D hole picture of the hole intro board: the hole as an island seen at an angle, tee at
 * bottom left and green at top right, with a ground wall under its edge, trees and the flag.
 */
export function holePicture(cc: CellColors, h: Hole, maxW = 184, maxH = 120, wall = 6, style?: MapStyle): RgbaImage {
  const { tee, pin } = teeAndPin(h);
  const phi = datan2(pin.y - tee.y, pin.x - tee.x);
  const theta = -25 * Math.PI / 180;
  const alpha = theta - phi;
  const ca = dcos(alpha), sa = dsin(alpha), k = 0.55;
  // bounds of masked cells in rotated space (cell units)
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let x = 0; x < cc.width; x++) for (let y = 0; y < cc.height; y++) {
    if (!cc.mask[x * cc.height + y]) continue;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      const u = (x + dx) * ca - (y + dy) * sa, v = ((x + dx) * sa + (y + dy) * ca) * k;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
  }
  if (!isFinite(minU)) return createImage(16, 16);
  const s = Math.min((maxW - 2) / (maxU - minU), (maxH - wall - 2) / (maxV - minV));
  const W = Math.ceil((maxU - minU) * s - 1e-9) + 2, H = Math.ceil((maxV - minV) * s - 1e-9) + wall + 2;
  const img = createImage(W, H);
  const inv = (px: number, py: number): [number, number] => {
    const u = (px - 1) / s + minU, v = ((py - 1) / s + minV) / k;
    return [u * ca + v * sa, -u * sa + v * ca];
  };
  const top = new Uint8Array(W * H);
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const [cx, cy] = inv(px + 0.5, py + 0.5);
    const c = style ? styledCell(cc, style, cx, cy) : sampleCell(cc, cx, cy, true);
    if (c) { setPx(img, px, py, c); top[py * W + px] = 1; }
  }
  // outline (darker) on the top surface edge
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    if (!top[py * W + px]) continue;
    const edge = px === 0 || py === 0 || !top[py * W + px - 1] || !top[(py - 1) * W + px] || (px + 1 < W && !top[py * W + px + 1]);
    if (edge) { const d = shade(getPx(img, px, py)!, 0.7); setPx(img, px, py, style?.snap ? style.snap(d) : d); }
  }
  // wall under the lower edge
  for (let px = 0; px < W; px++) for (let py = H - 1; py > 0; py--) {
    if (top[py * W + px]) continue;
    for (let j = 1; j <= wall; j++) {
      if (py - j >= 0 && top[(py - j) * W + px]) {
        const t = (j - 1) / Math.max(1, wall - 1);
        setPx(img, px, py, [Math.round(WALL_TOP[0] + (WALL_BOTTOM[0] - WALL_TOP[0]) * t), Math.round(WALL_TOP[1] + (WALL_BOTTOM[1] - WALL_TOP[1]) * t), Math.round(WALL_TOP[2] + (WALL_BOTTOM[2] - WALL_TOP[2]) * t)]);
        break;
      }
    }
  }
  const proj = (x: number, y: number): [number, number] => {
    const cx = x / 16, cy = y / 16;
    return [(cx * ca - cy * sa - minU) * s + 1, ((cx * sa + cy * ca) * k - minV) * s + 1];
  };
  // trees, far ones first
  const trees = h.objects.filter(o => TREE_TYPES.has(o.type)).map(o => proj(o.x, o.y)).sort((a, b) => a[1] - b[1]);
  const r = Math.max(1, Math.round(s * 0.9));
  for (const [x, y] of trees) {
    if (!getPx(img, Math.round(x), Math.round(y))) continue;
    if (style) cone(img, x, y, r, style.tree.dark, style.tree.light);
    else disc(img, x, y - r, r, TREE_DARK, TREE_LIGHT);
  }
  // flag
  const [fx, fy] = proj(pin.x, pin.y);
  for (let j = 0; j < 6; j++) setPx(img, fx, fy - j, [240, 240, 240]);
  for (let j = 0; j < 3; j++) { setPx(img, fx + 1, fy - 5 + j, [224, 40, 40]); setPx(img, fx + 2, fy - 5 + j, [224, 40, 40]); }
  return img;
}

/**
 * The tall overhead hole strip (round HUD and hole intro board): the map at the game's
 * fixed scale of 20 map units per pixel, map origin at picture (0, 0).
 */
export function holeStrip(cc: CellColors, unitsPerPixel = 20, style?: MapStyle, trees: readonly { x: number; y: number }[] = []): RgbaImage {
  const f = unitsPerPixel / 16; // cells per pixel
  const W = Math.ceil(cc.width / f), H = Math.ceil(cc.height / f);
  const img = createImage(W, H);
  const inside = new Uint8Array(W * H);
  if (style) return styledStrip(cc, f, unitsPerPixel, W, H, style, trees);
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    let r = 0, g = 0, b = 0, n = 0, tot = 0;
    for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
      const cx = (px + (sx + 0.5) / 3) * f, cy = (py + (sy + 0.5) / 3) * f;
      tot++;
      const c = sampleCell(cc, cx, cy);
      if (c) { r += c[0]; g += c[1]; b += c[2]; n++; }
    }
    if (n * 2 >= tot) { setPx(img, px, py, [r / n, g / n, b / n].map(Math.round) as unknown as RGB); inside[py * W + px] = 1; }
  }
  // light outline around the course like the originals
  const out = createImage(W + 2, H + 2);
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const c = getPx(img, px, py); if (c) setPx(out, px + 1, py + 1, c);
  }
  for (let py = -1; py <= H; py++) for (let px = -1; px <= W; px++) {
    const ins = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && inside[y * W + x] === 1;
    if (ins(px, py)) continue;
    if (ins(px - 1, py) || ins(px + 1, py) || ins(px, py - 1) || ins(px, py + 1)) setPx(out, px + 1, py + 1, [232, 216, 120]);
  }
  return out; // note: map origin is at picture (1, 1)
}

/** Strip in flat map colours: majority surface per pixel, tree dots, drop shadow. Map origin at (1, 1). */
function styledStrip(cc: CellColors, f: number, upp: number, W: number, H: number, st: MapStyle, trees: readonly { x: number; y: number }[]): RgbaImage {
  const out = createImage(W + 2, H + 2);
  const inside = new Uint8Array((W + 2) * (H + 2));
  const ins = (x: number, y: number) => x >= 0 && y >= 0 && x < W + 2 && y < H + 2 && inside[y * (W + 2) + x] === 1;
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const votes = new Map<number, number>(); let n = 0;
    for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
      const cx = Math.floor((px + (sx + 0.5) / 3) * f), cy = Math.floor((py + (sy + 0.5) / 3) * f);
      if (cx >= cc.width || cy >= cc.height) continue;
      const i = cx * cc.height + cy;
      if (!cc.mask[i]) continue;
      n++;
      // small features win over the ground around them so 1-cell creeks, paths and bunkers stay visible
      const s = cc.surface[i]!, w = s === 6 || s === 7 || s === 8 || s === 0xb || s === 3 ? 2 : 1;
      votes.set(s, (votes.get(s) ?? 0) + w);
    }
    if (n * 2 < 9) continue;
    let best = -1, bv = -1; for (const [s, v] of votes) if (v > bv) { bv = v; best = s; }
    setPx(out, px + 1, py + 1, st.surface[best] ?? st.other);
    inside[(py + 1) * (W + 2) + px + 1] = 1;
  }
  // trees: a dark dot with a lit pixel on its upper left
  for (const t of trees) {
    const x = Math.round(t.x / upp) + 1, y = Math.round(t.y / upp) + 1;
    if (!ins(x, y)) continue;
    setPx(out, x, y, st.tree.dark);
    if (ins(x + 1, y)) setPx(out, x + 1, y, st.tree.dark);
    if (ins(x, y - 1)) setPx(out, x, y - 1, st.tree.light);
  }
  for (let py = 0; py < H + 2; py++) for (let px = 0; px < W + 2; px++) {
    if (ins(px, py)) continue;
    if (st.shadow && (ins(px - 1, py) || ins(px, py - 1) || ins(px - 1, py - 1))) setPx(out, px, py, st.shadow);
    else if (!st.shadow && st.outline && (ins(px - 1, py) || ins(px + 1, py) || ins(px, py - 1) || ins(px, py + 1))) setPx(out, px, py, st.outline);
  }
  return out;
}

/**
 * A "photo" of the hole for the course-select card: standing behind the tee looking at the
 * green, with sky above the horizon.
 */
export function holePhoto(cc: CellColors, h: Hole, W = 80, H = 64, cameraTurn = 0): RgbaImage {
  const { tee, pin } = teeAndPin(h);
  let ang = datan2(pin.y - tee.y, pin.x - tee.x) + cameraTurn * Math.PI / 8;
  const fx = dcos(ang), fy = dsin(ang), rx = -fy, ry = fx;
  const dist = dhypot(pin.x - tee.x, pin.y - tee.y) / 16; // cells
  const eye = Math.max(8, dist * 0.3); // camera height in cells
  const horizon = Math.round(H * 0.3), f = W * 1.1;
  const back = Math.max(6, dist * 0.15);
  const cx0 = tee.x / 16 - fx * back, cy0 = tee.y / 16 - fy * back;
  const img = createImage(W, H);
  const rough: RGB = [40, 96, 40];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (y <= horizon) {
      const t = y / Math.max(1, horizon);
      setPx(img, x, y, [Math.round(96 + 96 * t), Math.round(152 + 64 * t), Math.round(232 + 16 * t)]);
      continue;
    }
    const z = eye * f / (y - horizon);
    const lat = (x - W / 2) * z / f;
    const wx = cx0 + fx * z + rx * lat, wy = cy0 + fy * z + ry * lat;
    const c = sampleCell(cc, wx, wy, true);
    const fog = Math.min(1, z / (dist * 2.2));
    const base = c ?? rough;
    setPx(img, x, y, [Math.round(base[0] * (1 - fog * 0.25) + 140 * fog * 0.25), Math.round(base[1] * (1 - fog * 0.25) + 170 * fog * 0.25), Math.round(base[2] * (1 - fog * 0.25) + 200 * fog * 0.25)]);
  }
  // distant tree line on the horizon
  for (let x = 0; x < W; x++) {
    const hgt = 2 + ((x * 7919) % 5 === 0 ? 2 : 0) + ((x * 31) % 3 === 0 ? 1 : 0);
    for (let j = 0; j < hgt; j++) setPx(img, x, horizon - j, j === hgt - 1 ? TREE_LIGHT : TREE_DARK);
  }
  // trees from the hole data, as upright blobs scaled by distance
  const trees = h.objects.filter(o => TREE_TYPES.has(o.type)).map(o => {
    const dx = o.x / 16 - cx0, dy = o.y / 16 - cy0;
    return { z: dx * fx + dy * fy, lat: dx * rx + dy * ry };
  }).filter(t => t.z > 1).sort((a, b) => b.z - a.z);
  for (const t of trees) {
    const sx = W / 2 + t.lat * f / t.z, sy = horizon + eye * f / t.z;
    const size = Math.max(1, Math.round(10 * f / (t.z * 16)));
    if (sx < -size || sx > W + size) continue;
    disc(img, sx, sy - size, size, TREE_DARK, TREE_LIGHT);
  }
  // the flag
  const pdx = pin.x / 16 - cx0, pdy = pin.y / 16 - cy0, pz = pdx * fx + pdy * fy, pl = pdx * rx + pdy * ry;
  if (pz > 1) {
    const sx = W / 2 + pl * f / pz, sy = horizon + eye * f / pz;
    for (let j = 0; j < 5; j++) setPx(img, sx, sy - j, [240, 240, 240]);
    setPx(img, sx + 1, sy - 4, [224, 40, 40]); setPx(img, sx + 1, sy - 3, [224, 40, 40]);
  }
  return img;
}

/** Top-down picture of the whole hole scaled to fit (w x h), transparent outside the course. */
export function holeTopDown(cc: CellColors, maxW: number, maxH: number): RgbaImage {
  const f = Math.max(cc.width / maxW, cc.height / maxH);
  const W = Math.max(1, Math.floor(cc.width / f)), H = Math.max(1, Math.floor(cc.height / f));
  const img = createImage(W, H);
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const c = sampleCell(cc, (px + 0.5) * f, (py + 0.5) * f);
    if (c) setPx(img, px, py, c);
  }
  return img;
}

/** Nearest-neighbour or box rescale. */
export function resize(img: RgbaImage, W: number, H: number): RgbaImage {
  const out = createImage(W, H);
  const fx = img.width / W, fy = img.height / H;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0, n = 0, tot = 0;
    for (let sy = Math.floor(y * fy); sy < Math.max(Math.floor(y * fy) + 1, Math.floor((y + 1) * fy)); sy++)
      for (let sx = Math.floor(x * fx); sx < Math.max(Math.floor(x * fx) + 1, Math.floor((x + 1) * fx)); sx++) {
        tot++; const c = getPx(img, sx, sy); if (c) { r += c[0]; g += c[1]; b += c[2]; n++; }
      }
    if (n * 2 >= tot && n) setPx(out, x, y, [Math.round(r / n), Math.round(g / n), Math.round(b / n)]);
  }
  return out;
}
