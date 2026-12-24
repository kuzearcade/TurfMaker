/**
 * Draws a layout into a grid of surface codes (8 samples per cell side, the auto-tiler's resolution).
 * Only surface neighbours the game has edge pieces for are allowed to touch: heavy rough, ponds and
 * bunkers get a ring of rough where they need one.
 */
import type { Rng } from './rng';
import { type Pt, type Disc, dist, curve, offset, ahead, toSegment } from './geometry';
import type { Layout } from './layout';
import { dsin, datan2 } from '../artgen/detmath';

export const S = 8; // samples per cell side
export const FAIRWAY = 0, ROUGH = 1, HEAVY = 2, GREEN = 3, OUT = 5, POND = 6, WATER = 7, PATH = 8, BUNKER = 0xb;

export interface Plan {
  width: number; height: number;
  /** surface code per sample, (width*8) x (height*8), row-major */
  surface: Uint8Array;
  /** green slope bytes, (width*2) x (height*2): direction << 4 | strength */
  slope: Uint8Array;
  /** the layout in map cells (y down) */
  layout: Layout;
  bunkers: Disc[];
  trees: Pt[];
  tee: Pt;
  pins: Pt[];
  greenR: number;
  /** cell rectangles that hold the cart path */
  path: CellRect[];
}

export interface CellRect { x0: number; y0: number; x1: number; y1: number }
export interface RasterOptions { difficulty: 0 | 1 | 2; course: number; maxCells: number; maxWidth: number; /** object records left for trees and bunkers */ records: number }

export class LayoutError extends Error {}

class Grid {
  readonly w: number; readonly h: number; readonly s: Uint8Array;
  constructor(cw: number, ch: number) { this.w = cw * S; this.h = ch * S; this.s = new Uint8Array(this.w * this.h).fill(OUT); }
  at(x: number, y: number): number {
    const i = Math.floor(x * S), j = Math.floor(y * S);
    return i < 0 || j < 0 || i >= this.w || j >= this.h ? OUT : this.s[j * this.w + i]!;
  }
  /** call f(index) for the samples of a disc; f returning false stops and makes the result false */
  each(d: Disc, f: (k: number) => boolean | void): boolean {
    const r2 = d.r * d.r;
    const x0 = Math.max(0, Math.floor((d.x - d.r) * S)), x1 = Math.min(this.w - 1, Math.ceil((d.x + d.r) * S));
    const y0 = Math.max(0, Math.floor((d.y - d.r) * S)), y1 = Math.min(this.h - 1, Math.ceil((d.y + d.r) * S));
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const dx = (i + 0.5) / S - d.x, dy = (j + 0.5) / S - d.y;
      if (dx * dx + dy * dy <= r2 && f(j * this.w + i) === false) return false;
    }
    return true;
  }
  stamp(d: Disc, cls: number, only?: (c: number) => boolean): void { this.each(d, k => { if (!only || only(this.s[k]!)) this.s[k] = cls; }); }
  all(d: Disc, ok: (c: number) => boolean): boolean { return this.each(d, k => ok(this.s[k]!)); }
  share(d: Disc, ok: (c: number) => boolean): number { let n = 0, t = 0; this.each(d, k => { t++; if (ok(this.s[k]!)) n++; }); return t ? n / t : 0; }
  /** replace samples of class c that lie within r samples of a class that may not touch it */
  buffer(c: number, r: number, ok: (n: number) => boolean, by: number): void {
    const { w, h, s } = this, hit: number[] = [];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      if (s[j * w + i] !== c) continue;
      let bad = false;
      for (let v = -r; v <= r && !bad; v++) for (let u = -r; u <= r; u++) {
        const x = i + u, y = j + v;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const n = s[y * w + x]!;
        if (n !== c && !ok(n)) { bad = true; break; }
      }
      if (bad) hit.push(j * w + i);
    }
    for (const k of hit) s[k] = by;
  }
}

/** Lateral river or sea beside the hole (kept off the playing corridor by the drawing order). */
function sideWater(r: Rng, line: Pt[], side: 1 | -1, gap: number, sea: boolean): Disc[] {
  const a = line[0]!, b = line[line.length - 1]!, far = 60;
  const a2 = line[Math.min(10, line.length - 1)]!, b2 = line[Math.max(0, line.length - 11)]!;
  const ext = (p: Pt, q: Pt): Pt => { const l = dist(p, q) || 1; return { x: p.x + (p.x - q.x) / l * far * 0.35, y: p.y + (p.y - q.y) / l * far }; };
  const c = curve([ext(a, a2), ...line.filter((_, i) => i % 24 === 0 && i < line.length - 16), b, ext(b, b2)], 1);
  const ph = r.range(0, 6.3), f = r.range(0.05, 0.09), half = sea ? 12 : r.range(3.2, 5), amp = r.range(1, 2.4);
  const out: Disc[] = [];
  const row = (o: number, hr: number) => offset(c, i => side * (o + dsin(i * f + ph) * amp)).forEach((p, i) => { if (i % 2 === 0) out.push({ ...p, r: hr }); });
  row(gap + amp + half, half);
  if (sea) for (let o = gap + amp + half + 16; o < 80; o += 16) row(o, 12);
  return out;
}

export function rasterise(raw: Layout, r: Rng, o: RasterOptions): Plan {
  const d = o.difficulty, roughW = [2.8, 2.3, 1.9][d]!, greenR = [5.1, 4.8, 4.4][d]!;
  // ---- frame: bounding box of the playing corridor, plus the margins the original maps keep
  let x0 = -11, x1 = 11, y1 = raw.green.y + 15;
  const grow = (p: Pt, m: number) => { x0 = Math.min(x0, p.x - m); x1 = Math.max(x1, p.x + m); };
  grow(raw.green, 14);
  for (const l of raw.lanes) for (const p of curve(l.pts, 2)) { grow(p, l.half + roughW + 5); y1 = Math.max(y1, p.y + l.half + 7); }
  const need = 38 - (x1 - x0);
  if (need > 0) { x0 -= need / 2; x1 += need / 2; }
  const width = Math.ceil(x1 - x0), height = Math.ceil(y1 + 12);
  if (width > o.maxWidth || width * height > o.maxCells) throw new LayoutError('the hole does not fit the map (' + width + 'x' + height + ')');
  const conv = <Q extends Pt>(p: Q): Q => ({ ...p, x: p.x - x0, y: y1 - p.y });
  const L: Layout = { ...raw, lanes: raw.lanes.map(l => ({ ...l, pts: l.pts.map(conv) })), green: conv(raw.green), water: raw.water.map(w => ({ ...w, discs: w.discs.map(conv) })),
    bunkers: raw.bunkers.map(conv), woods: raw.woods.map(conv), trees: raw.trees.map(conv), safe: raw.safe.map(conv), risky: raw.risky.map(conv) };
  const tee = L.safe[0]!;
  const g = new Grid(width, height);

  // ---- ground
  const lanes = L.lanes.map(l => ({ c: curve(l.pts), half: l.half, from: l.from ?? 0 }));
  const main = dist(lanes[0]!.c[0]!, tee) < 1 ? lanes[0]!.c : curve([tee, L.green]);
  const side = raw.freeSide;
  let wetSide = 0;
  if (side && r.chance(o.course === 3 ? 0.8 : 0.4)) {
    // y is down here, so "right of the direction of play" keeps its sign after the flip
    wetSide = side;
    const line = main.map(p => ({ x: p.x, y: -p.y }));
    const gap = (raw.lanes[0]!.half) + roughW + r.range(-0.5, 2.5);
    for (const q of sideWater(r, line, side, gap, o.course === 3 && r.chance(0.7))) g.stamp({ x: q.x, y: -q.y, r: q.r }, WATER);
  }
  for (const w of L.water) if (w.kind === 'lake') for (const q of w.discs) g.stamp(q, WATER);
  const lakes = g.s.slice(); // still water: the cart path goes round it, but may bridge creeks
  const wob = lanes.map(() => [r.range(0, 6.3), r.range(0.06, 0.11), r.range(0, 6.3), r.range(0.17, 0.25)] as const);
  const half = (n: number, i: number) => { const [p, f, q, e] = wob[n]!; return lanes[n]!.half * (1 + 0.1 * dsin(i * f + p) + 0.06 * dsin(i * e + q)); };
  const step = 2; // every second curve point (1 cell) is plenty for discs this size
  lanes.forEach((l, n) => { for (let i = 0; i < l.c.length; i += step) g.stamp({ ...l.c[i]!, r: (i * 0.5 < l.from ? Math.min(3.4, l.half) : half(n, i)) + roughW }, ROUGH); });
  g.stamp({ ...tee, r: 3 }, ROUGH);
  g.stamp({ ...L.green, r: greenR + 1 + roughW + 0.8 }, ROUGH);
  L.woods = L.woods.flatMap(w => {
    // pull the wood up to the corridor, so its heavy rough joins the hole, and make it an uneven shape
    let n = 0, near: Pt = lanes[0]!.c[0]!, nd = Infinity;
    lanes.forEach((l, i) => { for (const p of l.c) { const q = dist(p, w); if (q < nd) { nd = q; near = p; n = i; } } });
    const want = lanes[n]!.half + roughW + w.r * 0.35, t = nd > want ? 1 - want / nd : 0;
    const c = { x: w.x + (near.x - w.x) * t, y: w.y + (near.y - w.y) * t };
    const lean = r.range(-30, 30);
    return [{ ...c, r: w.r * 0.85 }, { ...ahead(c, lean, w.r * r.range(0.8, 1.2)), r: w.r * r.range(0.5, 0.75) }, { ...ahead(c, 180 + lean, w.r * r.range(0.8, 1.3)), r: w.r * r.range(0.45, 0.7) }];
  });
  for (const w of L.woods) g.stamp({ ...w, r: w.r + 1.3 }, ROUGH, c => c === OUT);
  for (const w of L.woods) g.stamp(w, HEAVY, c => c === ROUGH);
  lanes.forEach((l, n) => { for (let i = 0; i < l.c.length; i += step) if (i * 0.5 >= l.from) g.stamp({ ...l.c[i]!, r: half(n, i) }, FAIRWAY); });
  for (const w of L.water) if (w.kind === 'cross') for (const q of w.discs) g.stamp(q, WATER);
  for (const w of L.water) if (w.kind === 'pond') {
    for (const q of w.discs) g.stamp({ ...q, r: q.r + 1.2 }, ROUGH, c => c !== WATER);
    for (const q of w.discs) g.stamp(q, POND, c => c === ROUGH);
  }

  // ---- green: a rounded kidney of two or three discs with a fairway collar
  const lobes: Disc[] = [{ ...L.green, r: greenR * 0.92 }];
  for (let i = r.int(1, 2); i > 0; i--) { const q = ahead({ x: 0, y: 0 }, r.range(0, 360), greenR * 0.26); lobes.push({ x: L.green.x + q.x, y: L.green.y + q.y, r: greenR * 0.8 }); }
  for (const q of lobes) g.stamp({ ...q, r: q.r + 1 }, FAIRWAY, c => c !== WATER && c !== POND);
  for (const q of lobes) g.stamp(q, GREEN);

  // ---- bunkers
  const targets = [...L.safe.slice(1), ...L.risky.slice(1)].filter(p => dist(p, L.green) > 1);
  const bunkers: Disc[] = [];
  const tryBunker = (at: Pt, rad = 1.95): boolean => {
    const p = { x: Math.round(at.x), y: Math.round(at.y) }; // the game's bunker pieces are 4x4 cells: line up with them
    const b = { ...p, r: rad };
    if (p.x < 6 || p.y < 6 || p.x > width - 6 || p.y > height - 6 || dist(p, tee) < 10) return false;
    if (bunkers.some(q => dist(p, q) < 5) || targets.some(q => dist(p, q) < rad + 2.4)) return false;
    if (!g.all({ ...b, r: rad + 0.8 }, c => c === FAIRWAY || c === ROUGH || c === HEAVY || c === OUT)) return false;
    // one surface around the sand, so its edge pieces join cleanly
    if (!g.all({ ...b, r: rad + 0.8 }, c => c === FAIRWAY)) g.stamp({ ...b, r: rad + 1.1 }, ROUGH, c => c !== GREEN && c !== WATER && c !== POND);
    g.stamp(b, BUNKER);
    bunkers.push(b);
    return true;
  };
  for (const b of L.bunkers) tryBunker(b);
  const last = L.safe[L.safe.length - 2]!;
  const back = datan2(last.x - L.green.x, L.green.y - last.y) * 180 / Math.PI; // direction green -> approach, clockwise from up
  for (const a of L.guards) {
    const u = ahead({ x: 0, y: 0 }, back + a, 1);
    for (let q = greenR + 2.6; q < greenR + 6; q += 0.25) if (tryBunker({ x: L.green.x + u.x * q, y: L.green.y - u.y * q })) break;
  }

  // ---- legal neighbours (heavy rough only touches rough; ponds touch rough and fairway)
  g.buffer(HEAVY, 4, c => c === ROUGH, ROUGH);
  g.buffer(POND, 2, c => c === ROUGH || c === FAIRWAY, ROUGH);

  const path = cartPath(g, lakes, r, wetSide ? -wetSide as 1 | -1 : r.sign(), width, height, tee.y);

  // ---- trees
  const trees = plantTrees(g, r, L, targets, bunkers, o, width, height, tee);

  const slope = slopes(g, r, L.green, greenR, d, width, height);
  const pins = placePins(g, r, L.green, slope, width);
  return { width, height, surface: g.s, slope, layout: L, bunkers, trees, tee, pins, greenR, path };
}

/** The cart path every original hole has: it follows the hole at a distance and bridges creeks. */
function cartPath(g: Grid, lakes: Uint8Array, r: Rng, side: 1 | -1, width: number, height: number, teeY: number): CellRect[] {
  const edge: number[] = [];
  for (let y = 0; y < height; y++) {
    let e = side > 0 ? 0 : width;
    for (let x = 0; x < width; x++) { const c = g.at(x + 0.5, y + 0.5); if ((c !== OUT && c !== WATER) || lakes[(y * S + 4) * g.w + x * S + 4] === WATER) e = side > 0 ? Math.max(e, x + 1) : Math.min(e, x); }
    edge.push(e);
  }
  // straight stretches joined by 45 degree diagonals: the shapes the game's path pieces draw best
  const stepY = 9, want: { x: number; y: number }[] = [];
  let prev = NaN;
  for (let y = height + 2; y > -stepY; y -= stepY) {
    let e = side > 0 ? 0 : width;
    for (let v = y - stepY - 2; v <= y + stepY + 2; v++) { const q = edge[Math.max(0, Math.min(height - 1, Math.round(v)))]!; e = side > 0 ? Math.max(e, q) : Math.min(e, q); }
    let x = Math.floor(e + side * r.range(2.5, 5)) + 0.5;
    if (y > teeY + 6 && r.chance(0.5)) x += side * 3;
    if (Math.abs(x - prev) < 2.6 && side * (prev - e) >= 2) x = prev;
    want.push({ x, y }); prev = x;
  }
  // never more sideways than a diagonal can cover: move outwards early instead of cutting corners
  const run = stepY - 1, out = side > 0 ? Math.max : Math.min;
  const wet = (y: number, x: number): boolean => { for (let v = 0; v <= stepY; v++) for (let u = -8; u <= 8; u += 2) if (g.at(x + u, y + v) === WATER) return true; return false; };
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < want.length; i++) want[i]!.x = out(want[i]!.x, want[i - 1]!.x - side * run);
    for (let i = want.length - 2; i >= 0; i--) want[i]!.x = out(want[i]!.x, want[i + 1]!.x - side * run);
    // creeks are bridged square on
    if (pass < 2) for (let i = 1; i < want.length; i++) if (wet(want[i]!.y, want[i]!.x)) want[i]!.x = want[i - 1]!.x = out(want[i]!.x, want[i - 1]!.x);
  }
  const pts: Pt[] = [];
  want.forEach((p, i) => { const q = want[i - 1]; if (q && q.x !== p.x) pts.push({ x: q.x, y: p.y + Math.abs(p.x - q.x) }); pts.push(p); });
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!, n = Math.max(1, Math.ceil(dist(a, b) * 4));
    for (let k = 0; k <= n; k++) g.stamp({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n, r: 0.55 }, PATH, c => c === OUT || c === WATER);
  }
  return pts.slice(1).map((b, i) => { const a = pts[i]!; return { x0: Math.floor(Math.min(a.x, b.x)) - 1, y0: Math.floor(Math.min(a.y, b.y)) - 1, x1: Math.ceil(Math.max(a.x, b.x)) + 1, y1: Math.ceil(Math.max(a.y, b.y)) + 1 }; });
}

function plantTrees(g: Grid, r: Rng, L: Layout, targets: Pt[], bunkers: Disc[], o: RasterOptions, width: number, height: number, tee: Pt): Pt[] {
  const out: Pt[] = [];
  const legs = [L.safe, L.risky].flatMap(q => q.slice(1).map((b, i) => [q[i]!, b] as const));
  const climb = 28, drop = 9; // cells a long shot needs to rise above the trees, and to come down again
  const ok = (p: Pt, gap: number): boolean => {
    if (p.x < 4 || p.y < 5 || p.x > width - 4 || p.y > height - 4 || dist(p, tee) < 4.5 || dist(p, L.green) < 8) return false;
    if (!g.all({ ...p, r: 0.9 }, c => c === OUT || c === ROUGH || c === HEAVY)) return false;
    if (out.some(q => dist(p, q) < gap) || targets.some(q => dist(p, q) < 4) || bunkers.some(b => dist(p, b) < b.r + 1.6)) return false;
    // keep the start and the end of every planned shot clear; in between the ball is over the trees
    for (const [a, b] of legs) { const { d, along } = toSegment(p, a, b); if (d < 2.2 && (along < climb || dist(a, b) - along < drop)) return false; }
    return true;
  };
  const budget = Math.max(0, o.records - bunkers.length);
  const max = Math.min(budget, r.int(16, 22) + o.difficulty * 3);
  const add = (p: Pt, gap = 2.3): boolean => { if (out.length >= max || !ok(p, gap)) return false; out.push(p); return true; };
  for (const t of L.trees) add(t);
  for (const w of L.woods) {
    const n = Math.round(w.r * r.range(1.1, 1.6));
    for (let i = 0, k = 0; i < 60 && k < n; i++) { const q = ahead(w, r.range(0, 360), w.r * Math.sqrt(r.next())); if (add(q)) k++; }
  }
  // singles, pairs and threes along both edges of the corridor
  const rows: number[] = []; for (let y = 6; y < height - 5; y += 1) rows.push(y);
  for (const y of r.shuffle(rows)) {
    if (out.length >= max) break;
    const side = r.sign();
    let e = -1;
    for (let i = 0; i < width; i++) { const x = side > 0 ? width - 1 - i : i; const c = g.at(x + 0.5, y + 0.5); if (c !== OUT && c !== WATER && c !== PATH) { e = x; break; } }
    if (e < 0) continue;
    const p = { x: e + side * r.range(0.8, 4), y };
    if (out.some(q => dist(p, q) < 6)) continue; // groups stay apart
    if (!add(p)) continue;
    for (let k = r.int(0, 2); k > 0; k--) add({ x: p.x + r.range(-1.5, 1.5), y: p.y + r.range(2, 3.2) * (k === 1 ? 1 : -1) }, 2);
  }
  return out;
}

/** Slopes from a small height field (a tilt and a few humps), so breaks flow into each other. */
function slopes(g: Grid, r: Rng, c: Pt, rad: number, d: 0 | 1 | 2, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * 2 * height * 2);
  const tilt = ahead({ x: 0, y: 0 }, r.range(-70, 70), 0.6); // most greens fall towards the front
  const humps = Array.from({ length: r.int(1, 2) + (d === 2 ? 1 : 0) }, () => { const q = ahead({ x: 0, y: 0 }, r.range(0, 360), rad * r.range(0.3, 0.9)); return { x: c.x + q.x, y: c.y + q.y, a: r.range(1.5, 3.2) * (r.chance(0.75) ? 1 : -1), s: rad * r.range(0.35, 0.55) }; });
  const cells: { k: number; dir: number; m: number }[] = [];
  for (let j = Math.floor((c.y - rad - 2) * 2); j < (c.y + rad + 2) * 2; j++) for (let i = Math.floor((c.x - rad - 2) * 2); i < (c.x + rad + 2) * 2; i++) {
    if (i < 0 || j < 0 || i >= width * 2 || j >= height * 2) continue;
    const x = (i + 0.5) / 2, y = (j + 0.5) / 2;
    if (!g.all({ x, y, r: 1.1 }, q => q === GREEN)) continue; // the rim stays flat: its edge pieces carry no slope
    // downhill vector: the tilt runs down towards +y (the front), humps push away from their tops
    let vx = tilt.x, vy = tilt.y;
    for (const h of humps) { const ux = x - h.x, uy = y - h.y, e = h.a * bell((ux * ux + uy * uy) / (2 * h.s * h.s)) / h.s; vx += ux * e / h.s; vy += uy * e / h.s; }
    cells.push({ k: j * width * 2 + i, dir: Math.round(datan2(vx, -vy) / (Math.PI / 8)) & 15, m: Math.sqrt(vx * vx + vy * vy) });
  }
  cells.sort((a, b) => b.m - a.m || a.k - b.k);
  const cut = [[0, 0, 0.4], [0, 0.18, 0.55], [0.07, 0.32, 0.7]][d]!;
  cells.forEach((q, i) => { const t = i / cells.length, s = t < cut[0]! ? 3 : t < cut[1]! ? 2 : t < cut[2]! ? 1 : 0; out[q.k] = s ? q.dir << 4 | s : 0; });
  return out;
}
/** exp(-x) shape from exactly rounded operations only. */
function bell(x: number): number { const t = 1 + x / 16; const a = t * t, b = a * a, c = b * b; return 1 / (c * c); }

/** Eight spread-out pins on the flatter parts of the green, away from its edge. */
function placePins(g: Grid, r: Rng, c: Pt, slope: Uint8Array, width: number): Pt[] {
  const all: { p: Pt; s: number }[] = [];
  for (let y = c.y - 6; y <= c.y + 6; y += 0.5) for (let x = c.x - 6; x <= c.x + 6; x += 0.5) {
    if (!g.all({ x, y, r: 1.35 }, q => q === GREEN)) continue;
    all.push({ p: { x, y }, s: slope[Math.floor(y * 2) * width * 2 + Math.floor(x * 2)]! & 3 });
  }
  const flat = all.filter(q => q.s <= 1), use = flat.length >= 24 ? flat : all;
  if (use.length < 8) throw new LayoutError('the green is too small for eight pins');
  const pins = [r.pick(use).p];
  while (pins.length < 8) {
    let best = use[0]!.p, bd = -1;
    for (const q of use) { const m = Math.min(...pins.map(p => dist(p, q.p))); if (m > bd) { bd = m; best = q.p; } }
    pins.push(best);
  }
  return r.shuffle(pins);
}

/** Problems with the drawn ground, judged against the two planned routes. */
export function checkPlan(p: Plan, difficulty: 0 | 1 | 2): string[] {
  const out: string[] = [], g = { w: p.width * S, h: p.height * S, s: p.surface };
  const share = (d: Disc, ok: (c: number) => boolean): number => {
    let n = 0, t = 0;
    for (let y = d.y - d.r; y <= d.y + d.r; y += 0.25) for (let x = d.x - d.r; x <= d.x + d.r; x += 0.25) {
      if ((x - d.x) ** 2 + (y - d.y) ** 2 > d.r * d.r) continue;
      t++; const i = Math.floor(x * S), j = Math.floor(y * S);
      if (i >= 0 && j >= 0 && i < g.w && j < g.h && ok(g.s[j * g.w + i]!)) n++;
    }
    return n / t;
  };
  const dry = (c: number) => c === FAIRWAY || c === ROUGH || c === GREEN || c === HEAVY, good = (c: number) => c === FAIRWAY || c === GREEN;
  const safe = p.layout.safe.slice(1), risky = p.layout.risky.slice(1);
  safe.forEach((t, i) => {
    if (share({ ...t, r: [3, 2.6, 2.3][difficulty]! }, dry) < 0.97) out.push('safe target ' + (i + 1) + ' is next to trouble');
    if (share({ ...t, r: 2 }, good) < 0.85) out.push('safe target ' + (i + 1) + ' is not on the fairway');
  });
  risky.forEach((t, i) => { if (share({ ...t, r: 1.7 }, dry) < 0.95 || share({ ...t, r: 1.7 }, good) < 0.7) out.push('risky target ' + (i + 1) + ' has no landing area'); });
  if (share({ ...p.tee, r: 1.8 }, dry) < 1) out.push('the tee is not on dry ground');
  return out;
}
