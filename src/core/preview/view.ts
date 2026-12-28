/**
 * Behind-the-ball perspective view (an approximation of the game's in-round view; see
 * docs/format/preview.md). The ground is the hole's own overhead terrain art projected
 * with a pinhole camera calibrated against MAME snapshots, the course backdrop band is
 * scrolled with the view angle the way the game scrolls it, and objects are drawn as
 * scaled sprites. All pixels come from the user's ROM at runtime.
 */
import type { P1Image } from '../rom/p1';
import { RAISED_FLAG, RAISED_LIFT } from '../course/height';
import type { SpriteTiles } from '../gfx/sprite-tile';
import { createImage, type RgbaImage } from '../gfx/image';
import { HwPalettes } from '../gfx/palette';
import { TerrainTileCache } from '../catalogue/pixels';
import { readThemes, BACKDROP_COLUMNS, BACKDROP_ROWS } from '../catalogue/themes';
import { readObjectGraphics } from '../catalogue/objects';
import { parseFrame, renderFrame, type FrameBounds } from '../gfx/frame';
import { bankPaletteRgb } from '../gfx/palette';

/** A hole as the view needs it: terrain words column-major (as in src/core/course). */
export interface ViewHole {
  width: number;
  height: number;
  map: Uint16Array;
  objects: { type: number; x: number; y: number; flags?: number }[];
}

/** Camera parameters at the game's 320x224 resolution (map units: 16 per cell, 4 per yard). */
export interface CameraParams {
  horizon: number;     // screen row of the horizon
  focal: number;       // pixels per unit of lateral offset at unit depth
  height: number;      // eye height in map units
  behind: number;      // distance from the eye to the ball in map units
  spriteScale: number; // object sprite pixels drawn per projected map unit
}

/** Backdrop scroll at angle 0 (pixels), fitted to a MAME snapshot. */
export const BACKDROP_PHASE = 200;

/** Values fitted to MAME snapshots of the round view (docs/format/preview.md). */
export const GAME_CAMERA: CameraParams = { horizon: 75, focal: 224, height: 6, behind: 13, spriteScale: 1 };

export interface ViewBall { x: number; y: number; z?: number }

export interface ViewOptions {
  width?: number;
  height?: number;
  /** course whose backdrop band is shown (0 USA, 1 Germany, 2 Japan, 3 Australia) */
  theme?: number;
  camera?: Partial<CameraParams>;
  /** ball to draw (map units; z in map units above the ground) */
  ball?: ViewBall;
  /** pin (map units): the flag is drawn there */
  pin?: { x: number; y: number };
  /** draw object sprites (default true) */
  objects?: boolean;
  /** custom sprites by object index (user assets), drawn instead of the type's frame */
  sprites?: Map<number, { image: RgbaImage; bounds: FrameBounds }>;
}

/** Unit view direction for an angle in 16ths of a turn: 0 looks up the map (-y), 4 looks along +x. */
export function viewDir(angle16: number): { x: number; y: number } {
  const a = (angle16 / 16) * Math.PI * 2;
  return { x: Math.sin(a), y: -Math.cos(a) };
}
/** Angle (16ths of a turn) of a direction vector. */
export function dirAngle(dx: number, dy: number): number {
  let a = (Math.atan2(dx, -dy) / (Math.PI * 2)) * 16;
  if (a < 0) a += 16;
  return a;
}

interface SpriteRec { image: RgbaImage; bounds: FrameBounds }

export class PerspectiveRenderer {
  private tilesCache: TerrainTileCache;
  private avgCache = new Map<number, Uint8ClampedArray>();
  private backdrops = new Map<number, RgbaImage>();
  private sprites = new Map<number, SpriteRec | null>();

  constructor(readonly p1: P1Image, readonly tiles: SpriteTiles) {
    this.tilesCache = new TerrainTileCache(p1, tiles);
  }

  /** Backdrop band of a course (512x96, sky included), cached. */
  backdrop(course: number): RgbaImage {
    let img = this.backdrops.get(course);
    if (img) return img;
    const t = readThemes(this.p1)[course & 3]!;
    const pals = new HwPalettes().load(this.p1, t.palettes);
    img = createImage(BACKDROP_COLUMNS * 16, BACKDROP_ROWS * 16, [0, 0, 0]);
    for (let i = 0; i < BACKDROP_COLUMNS * BACKDROP_ROWS; i++) {
      const tile = this.p1.u16(t.backdropMap + i * 4), attr = this.p1.u16(t.backdropMap + i * 4 + 2);
      const n = tile | (((attr >> 4) & 0xf) << 16);
      if (n >= this.tiles.count) continue;
      const px = this.tiles.get(n), pal = pals.rgb(attr >> 8);
      const ox = Math.floor(i / BACKDROP_ROWS) * 16, oy = (i % BACKDROP_ROWS) * 16;
      for (let k = 0; k < 256; k++) {
        const v = px[k]!; if (!v) continue;
        const c = pal[v]!, o = ((oy + (k >> 4)) * img.width + ox + (k & 15)) * 4;
        img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
      }
    }
    this.backdrops.set(course, img);
    return img;
  }

  /** Sprite of an object type (its handler's frame and palette), cached. */
  sprite(type: number): SpriteRec | null {
    if (this.sprites.has(type)) return this.sprites.get(type)!;
    let rec: SpriteRec | null = null;
    try {
      const g = readObjectGraphics(this.p1, type);
      if (g.frame !== undefined && g.paletteBank !== undefined) rec = renderFrame(parseFrame(this.p1, g.frame), this.tiles, bankPaletteRgb(this.p1, g.paletteBank));
    } catch { rec = null; }
    this.sprites.set(type, rec);
    return rec;
  }

  private fbCache = new WeakMap<Uint16Array, [number, number, number]>();
  /** Colour used beyond the map edge and for void texels: the average of the hole's most common word. */
  private fallback(hole: ViewHole): [number, number, number] {
    let c = this.fbCache.get(hole.map);
    if (c) return c;
    const n = new Map<number, number>();
    for (const w of hole.map) n.set(w, (n.get(w) ?? 0) + 1);
    let best = 0, cnt = -1;
    for (const [w, k] of n) if (k > cnt) { best = w; cnt = k; }
    const a = this.averages(best);
    c = [a[48]!, a[49]!, a[50]!];
    this.fbCache.set(hole.map, c);
    return c;
  }

  /** 4x4-block averages of a terrain tile (16 entries) followed by the whole-tile average. */
  private averages(word: number): Uint8ClampedArray {
    let a = this.avgCache.get(word);
    if (a) return a;
    const t = this.tilesCache.tile(word);
    a = new Uint8ClampedArray(17 * 3);
    let R = 0, G = 0, B = 0;
    for (let by = 0; by < 4; by++) for (let bx = 0; bx < 4; bx++) {
      let r = 0, g = 0, b = 0;
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const o = ((by * 4 + y) * 16 + bx * 4 + x) * 4;
        if (t[o]! > 200 && t[o + 1]! < 60 && t[o + 2]! > 200) { r += 72; g += 120; b += 48; continue; }
        r += t[o]!; g += t[o + 1]!; b += t[o + 2]!;
      }
      const i = (by * 4 + bx) * 3;
      a[i] = r / 16; a[i + 1] = g / 16; a[i + 2] = b / 16;
      R += r; G += g; B += b;
    }
    a[48] = R / 256; a[49] = G / 256; a[50] = B / 256;
    this.avgCache.set(word, a);
    return a;
  }

  /**
   * Render the view from eye position (map units) looking along angle16 (16ths of a turn,
   * fractions allowed).
   */
  render(hole: ViewHole, eye: { x: number; y: number }, angle16: number, opt: ViewOptions = {}): RgbaImage {
    const W = opt.width ?? 320, H = opt.height ?? 224;
    const cam = { ...GAME_CAMERA, ...opt.camera };
    const k = H / 224;
    const horizon = cam.horizon * k, F = cam.focal * k, ch = cam.height;
    const img = createImage(W, H, [0, 0, 0]);
    const d = viewDir(angle16), r = { x: -d.y, y: d.x };
    const cx = W / 2;
    // sky and backdrop band (scrolls 512 px per turn, like the game's column offset angle >> 7)
    const bd = this.backdrop(opt.theme ?? 0);
    const bh = bd.height * k, top = horizon - bh;
    const scroll = (angle16 / 16) * bd.width + BACKDROP_PHASE;
    for (let y = 0; y < Math.ceil(horizon) && y < H; y++) {
      const sy = Math.max(0, Math.min(bd.height - 1, Math.floor((y - top) / k)));
      for (let x = 0; x < W; x++) {
        const sx = (((Math.floor(x / k + scroll) % bd.width) + bd.width) % bd.width);
        const si = (sy * bd.width + sx) * 4, o = (y * W + x) * 4;
        img.data[o] = bd.data[si]!; img.data[o + 1] = bd.data[si + 1]!; img.data[o + 2] = bd.data[si + 2]!; img.data[o + 3] = 255;
      }
    }
    // ground
    const mw = hole.width * 16, mh = hole.height * 16;
    const fb = this.fallback(hole);
    const put = (o: number, R: number, G: number, B: number) => {
      if (R > 200 && G < 60 && B > 200) { R = fb[0]; G = fb[1]; B = fb[2]; }
      img.data[o] = R; img.data[o + 1] = G; img.data[o + 2] = B; img.data[o + 3] = 255;
    };
    const texel = (fu: number, fv: number): [number, number, number] => {
      let u = Math.floor(fu), v = Math.floor(fv);
      if (u < 0) u = 0; else if (u >= mw) u = mw - 1;
      if (v < 0) v = 0; else if (v >= mh) v = mh - 1;
      const t = this.tilesCache.tile(hole.map[(u >> 4) * hole.height + (v >> 4)] ?? 0), ti = ((v & 15) * 16 + (u & 15)) * 4;
      let R = t[ti]!, G = t[ti + 1]!, B = t[ti + 2]!;
      if (R > 200 && G < 60 && B > 200) { R = fb[0]; G = fb[1]; B = fb[2]; }
      return [R, G, B];
    };
    for (let y = Math.max(0, Math.ceil(horizon + 0.5)); y < H; y++) {
      const depth = (F * ch) / (y + 0.5 - horizon);
      const upp = depth / F; // map units per screen pixel
      const level = upp < 0.5 ? -1 : upp < 2 ? 0 : upp < 8 ? 1 : 2;
      for (let x = 0; x < W; x++) {
        const side = ((x + 0.5 - cx) * depth) / F;
        const fu = eye.x + d.x * depth + r.x * side, fv = eye.y + d.y * depth + r.y * side;
        const o = (y * W + x) * 4;
        if (level < 0) {
          // bilinear when one texel covers several pixels (close to the camera)
          const u0 = fu - 0.5, v0 = fv - 0.5, au = u0 - Math.floor(u0), av = v0 - Math.floor(v0);
          const a = texel(u0, v0), b = texel(u0 + 1, v0), c = texel(u0, v0 + 1), e = texel(u0 + 1, v0 + 1);
          const mix = (i: number) => (a[i]! * (1 - au) + b[i]! * au) * (1 - av) + (c[i]! * (1 - au) + e[i]! * au) * av;
          put(o, mix(0), mix(1), mix(2));
          continue;
        }
        let u = Math.floor(fu), v = Math.floor(fv);
        if (u < 0) u = 0; else if (u >= mw) u = mw - 1;
        if (v < 0) v = 0; else if (v >= mh) v = mh - 1;
        const word = hole.map[(u >> 4) * hole.height + (v >> 4)] ?? 0;
        if (level === 0) {
          const t = this.tilesCache.tile(word), ti = ((v & 15) * 16 + (u & 15)) * 4;
          put(o, t[ti]!, t[ti + 1]!, t[ti + 2]!);
        } else {
          const a = this.averages(word), ai = level === 1 ? (((v & 15) >> 2) * 4 + ((u & 15) >> 2)) * 3 : 48;
          put(o, a[ai]!, a[ai + 1]!, a[ai + 2]!);
        }
      }
    }
    // billboards: objects, flag, ball - far to near
    type Bb = { depth: number; draw: () => void };
    const list: Bb[] = [];
    const project = (px: number, py: number) => {
      const rx = px - eye.x, ry = py - eye.y;
      const depth = rx * d.x + ry * d.y, side = rx * r.x + ry * r.y;
      return { depth, sx: cx + (F * side) / depth, sy: horizon + (F * ch) / depth, scale: F / depth };
    };
    if (opt.objects !== false) {
      hole.objects.forEach((o, i) => {
        if (o.type === 3 || o.type === 6 || o.type === 7) return;
        const spr = opt.sprites?.get(i) ?? this.sprite(o.type);
        if (!spr) return;
        const p = project(o.x, o.y - ((o.flags ?? 0) & RAISED_FLAG ? RAISED_LIFT : 0));
        if (p.depth < 4) return;
        list.push({ depth: p.depth, draw: () => blitScaled(img, spr, p.sx, p.sy, p.scale * cam.spriteScale) });
      });
    }
    if (opt.pin) {
      const spr = this.sprite(3);
      const p = project(opt.pin.x, opt.pin.y);
      if (p.depth >= 4) list.push({ depth: p.depth, draw: () => {
        if (spr) blitScaled(img, spr, p.sx, p.sy, p.scale * cam.spriteScale);
        else drawFlag(img, p.sx, p.sy, p.scale);
      } });
    }
    if (opt.ball) {
      const b = opt.ball;
      const p = project(b.x, b.y);
      if (p.depth >= 1) list.push({ depth: p.depth, draw: () => {
        const rad = Math.max(1, 0.22 * p.scale);
        disc(img, p.sx, p.sy, rad, [0, 0, 0], 0.35);
        disc(img, p.sx, p.sy - (b.z ?? 0) * p.scale - rad, rad, [250, 250, 250], 1);
      } });
    }
    list.sort((a, b) => b.depth - a.depth).forEach(l => l.draw());
    return img;
  }

  /** Eye position for a ball at (x, y) looking along angle16. */
  eyeForBall(ball: { x: number; y: number }, angle16: number, camera?: Partial<CameraParams>): { x: number; y: number } {
    const b = camera?.behind ?? GAME_CAMERA.behind;
    const d = viewDir(angle16);
    return { x: ball.x - d.x * b, y: ball.y - d.y * b };
  }
}

function blitScaled(img: RgbaImage, spr: SpriteRec, sx: number, sy: number, scale: number): void {
  const s = spr.image, bnd = spr.bounds;
  const w = s.width * scale, h = s.height * scale;
  if (w < 0.5 || h < 0.5) return;
  const x0 = sx + bnd.left * scale, y0 = sy + bnd.top * scale;
  const ix0 = Math.max(0, Math.floor(x0)), iy0 = Math.max(0, Math.floor(y0));
  const ix1 = Math.min(img.width, Math.ceil(x0 + w)), iy1 = Math.min(img.height, Math.ceil(y0 + h));
  for (let y = iy0; y < iy1; y++) {
    const ty = Math.floor((y + 0.5 - y0) / scale);
    if (ty < 0 || ty >= s.height) continue;
    for (let x = ix0; x < ix1; x++) {
      const tx = Math.floor((x + 0.5 - x0) / scale);
      if (tx < 0 || tx >= s.width) continue;
      const si = (ty * s.width + tx) * 4;
      if (s.data[si + 3]! < 128) continue;
      const o = (y * img.width + x) * 4;
      img.data[o] = s.data[si]!; img.data[o + 1] = s.data[si + 1]!; img.data[o + 2] = s.data[si + 2]!; img.data[o + 3] = 255;
    }
  }
}

function disc(img: RgbaImage, cx: number, cy: number, r: number, c: readonly number[], alpha: number): void {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    if (y < 0 || y >= img.height) continue;
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (x < 0 || x >= img.width) continue;
      const dx = x + 0.5 - cx, dy = (y + 0.5 - cy) * 1.3;
      if (dx * dx + dy * dy > r * r) continue;
      const o = (y * img.width + x) * 4;
      for (let i = 0; i < 3; i++) img.data[o + i] = Math.round(img.data[o + i]! * (1 - alpha) + c[i]! * alpha);
    }
  }
}

function drawFlag(img: RgbaImage, x: number, y: number, scale: number): void {
  const h = Math.max(4, 40 * scale);
  for (let i = 0; i < h; i++) disc(img, x, y - i, 0.5, [230, 230, 230], 1);
  for (let i = 0; i < h / 3; i++) for (let j = 0; j < h / 4 - i * 0.6; j++) disc(img, x + j, y - h + i, 0.5, [230, 30, 30], 1);
}

/** The artgen-facing one-shot API: render the view from cameraFrom looking along angle (16ths of a turn). */
export function renderHoleView(p1: P1Image, hole: ViewHole, cameraFrom: { x: number; y: number }, angle: number,
  size: { width: number; height: number }, opts: Omit<ViewOptions, 'width' | 'height'> & { tiles: SpriteTiles; renderer?: PerspectiveRenderer }): RgbaImage {
  const r = opts.renderer ?? new PerspectiveRenderer(p1, opts.tiles);
  return r.render(hole, cameraFrom, angle, { ...opts, width: size.width, height: size.height });
}
