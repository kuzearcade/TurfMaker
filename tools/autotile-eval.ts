/**
 * Local-only evaluation of the auto-tiler against the original holes (outputs in local/a9).
 * Run: NTM_AUTOTILE=1 npm run test:local -- autotile
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import type { P1Image } from '../src/core/rom/p1';
import { readAllCourses } from '../src/core/course';
import { SpriteTiles, terrainPalettes, renderTerrain, createImage, type RgbaImage } from '../src/core/gfx';
import { buildRomTileSet, columnMajorGrid, TerrainPainter, Solver, ID_MASK, NB, type TileSet, type Style } from '../src/core/autotile';
import { encodePng } from './render-gfx';

export interface HoleScore { course: number; hole: number; cells: number; exactMask: number; blocks: number; sameId: number; seamSolved: number; seamOrig: number; slopeCells: number; slopeMatch: number; surfSeamSolved: number; surfSeamOrig: number; ms: number }

function seamStats(ts: TileSet, w: number, h: number, cells: Uint16Array): { colour: number; surface: number } {
  let c = 0, s = 0, n = 0;
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
    const i = ts.indexOf[cells[x * h + y]! & ID_MASK]!;
    if (x + 1 < w) { const j = ts.indexOf[cells[(x + 1) * h + y]! & ID_MASK]!; if (i >= 0 && j >= 0) { c += ts.colourSeam(i, j, true); s += ts.surfaceSeam(i, j, true); n++; } }
    if (y + 1 < h) { const j = ts.indexOf[cells[x * h + y + 1]! & ID_MASK]!; if (i >= 0 && j >= 0) { c += ts.colourSeam(i, j, false); s += ts.surfaceSeam(i, j, false); n++; } }
  }
  return { colour: c / Math.max(1, n), surface: s / Math.max(1, n) };
}

function sideBySide(a: RgbaImage, b: RgbaImage): RgbaImage {
  const out = createImage(a.width + b.width + 8, Math.max(a.height, b.height), [255, 0, 255]);
  for (let y = 0; y < a.height; y++) out.data.set(a.data.subarray(y * a.width * 4, (y + 1) * a.width * 4), y * out.width * 4);
  for (let y = 0; y < b.height; y++) out.data.set(b.data.subarray(y * b.width * 4, (y + 1) * b.width * 4), (y * out.width + a.width + 8) * 4);
  return out;
}

export function evaluate(p1: P1Image, c1: Uint8Array, c2: Uint8Array, opts: { render?: boolean; style?: 'own' | 'mix'; holes?: number; weights?: Record<string, number> } = {}): { scores: HoleScore[]; buildMs: number; ts: TileSet } {
  const t0 = performance.now();
  const { tileset: ts, info } = buildRomTileSet(p1, c1, c2);
  const buildMs = performance.now() - t0;
  const tiles = new SpriteTiles(c1, c2), pals = terrainPalettes(p1);
  if (opts.render) mkdirSync('local/a9', { recursive: true });
  const scores: HoleScore[] = [];
  let done = 0;
  for (const c of readAllCourses(p1)) for (let hn = 0; hn < 18; hn++) {
    if (opts.holes !== undefined && done++ >= opts.holes) break;
    const h = c.holes[hn]!;
    const orig = h.map;
    const work = new Uint16Array(orig.length); // all id 0
    const grid = columnMajorGrid(h.width, h.height, work);
    const painter = new TerrainPainter(ts, info, columnMajorGrid(h.width, h.height, orig.slice()));
    // targets from the original, words from scratch
    const style: Style = opts.style === 'mix' ? 'mix' : c.course;
    const t1 = performance.now();
    new Solver(ts).solve(grid, painter.targets, 0, 0, h.width, h.height, { style, preserveFlags: false, sweeps: 4, weights: opts.weights });
    const ms = performance.now() - t1;
    let exact = 0, blocks = 0, same = 0, slopeCells = 0, slopeMatch = 0;
    for (let k = 0; k < orig.length; k++) {
      const a = ts.indexOf[orig[k]! & ID_MASK]!, b = ts.indexOf[work[k]! & ID_MASK]!;
      if ((orig[k]! & ID_MASK) === (work[k]! & ID_MASK)) same++;
      let eq = true, bl = 0;
      for (let q = 0; q < NB; q++) {
        if (a >= 0 && b >= 0 && ts.blockClass(a, q) === ts.blockClass(b, q)) bl++;
      }
      if (a >= 0 && b >= 0) {
        for (let y = 0; y < 16 && eq; y++) for (let x = 0; x < 16; x++) if (info.surface(ts.ids[a]!, x, y) !== info.surface(ts.ids[b]!, x, y)) { eq = false; break; }
      } else eq = false;
      if (eq) exact++;
      if (a >= 0 && (ts.slope[a * 4]! | ts.slope[a * 4 + 1]! | ts.slope[a * 4 + 2]! | ts.slope[a * 4 + 3]!)) {
        slopeCells++;
        if (b >= 0 && [0, 1, 2, 3].every(q => ts.slope[a * 4 + q] === ts.slope[b * 4 + q])) slopeMatch++;
      }
      blocks += bl;
    }
    const so = seamStats(ts, h.width, h.height, orig), ss = seamStats(ts, h.width, h.height, work);
    scores.push({ course: c.course, hole: hn + 1, cells: orig.length, exactMask: exact / orig.length, blocks: blocks / (NB * orig.length), sameId: same / orig.length,
      seamSolved: ss.colour, seamOrig: so.colour, slopeCells, slopeMatch: slopeCells ? slopeMatch / slopeCells : 1, surfSeamSolved: ss.surface, surfSeamOrig: so.surface, ms });
    if (opts.render) {
      const a = renderTerrain(p1, { width: h.width, height: h.height, cells: orig }, tiles, pals);
      const b = renderTerrain(p1, { width: h.width, height: h.height, cells: work }, tiles, pals);
      writeFileSync('local/a9/c' + c.course + '-h' + String(hn + 1).padStart(2, '0') + '.png', encodePng(sideBySide(a, b)));
    }
  }
  return { scores, buildMs, ts };
}

/** Paint a little hole from scratch with brush strokes and time the dabs. */
export function paintDemo(p1: P1Image, c1: Uint8Array, c2: Uint8Array, style: Style = 'mix', file = 'local/a9/paint-demo'): { dabMsAvg: number; dabMsMax: number; dab5Avg: number; dab5P95: number; cells: Uint16Array; W: number; H: number } {
  const { tileset: ts, info } = buildRomTileSet(p1, c1, c2);
  const W = 40, H = 80;
  const cells = new Uint16Array(W * H);
  const grid = columnMajorGrid(W, H, cells);
  const painter = new TerrainPainter(ts, info, grid);
  painter.style = style;
  painter.paintCells(allCells(W, H), 1, { smooth: 0 });   // rough everywhere
  const times: number[] = [];
  const dab = (x: number, y: number, r: number, cls: number) => { const t = performance.now(); painter.paintCircle(x, y, r, cls); times.push(performance.now() - t); };
  for (let y = 70; y >= 14; y -= 0.5) dab(20 + Math.sin(y / 9) * 4, y, 4.2, 0);   // fairway
  for (let a = 0; a < 6.3; a += 0.3) dab(20 + Math.cos(a) * 2, 12 + Math.sin(a) * 2, 4.5, 3); // green
  dab(13.5, 15, 1.8, 0xb); dab(27, 30, 2.2, 0xb); dab(14, 46, 1.6, 0xb);   // bunkers
  for (let y = 58; y < 66; y += 0.5) dab(31 + (y - 58) * 0.3, y, 2.5, 6); // pond
  painter.paintSlope(20, 12, 3, 4, 2);
  painter.paintCells([...Array(8)].map((_, i) => [20 + (i % 4) - 2, 74 + (i >> 2)] as [number, number]), 0, { smooth: 0 }); // tee area
  // 5x5-cell brush dabs in a separate area (radius 2.5 cells)
  const t5: number[] = [];
  for (let k = 0; k < 40; k++) { const t = performance.now(); painter.paintCircle(8 + (k % 10) * 0.7, 40 + Math.floor(k / 10) * 3, 2.5, k % 3 === 0 ? 0xb : 0); t5.push(performance.now() - t); }
  const s5 = t5.slice().sort((a, b) => a - b);
  const tiles = new SpriteTiles(c1, c2), pals = terrainPalettes(p1);
  mkdirSync('local/a9', { recursive: true });
  writeFileSync(file + '-' + String(style) + '.png', encodePng(renderTerrain(p1, { width: W, height: H, cells }, tiles, pals)));
  const sorted = times.slice().sort((a, b) => a - b);
  return { dabMsAvg: times.reduce((s, t) => s + t, 0) / times.length, dabMsMax: sorted[Math.floor(sorted.length * 0.95)]!, dab5Avg: t5.reduce((a, b) => a + b, 0) / t5.length, dab5P95: s5[Math.floor(s5.length * 0.95)]!, cells, W, H };
}

function* allCells(w: number, h: number): Generator<[number, number]> { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) yield [x, y]; }
