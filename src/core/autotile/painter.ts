/**
 * TerrainPainter: the editor-facing API. Keeps a surface target grid (4x4
 * samples per cell) and a slope target grid (2x2 per cell) in step with the
 * hole's words, applies brush strokes to the targets at sub-cell resolution and
 * re-solves only the touched cells plus a border.
 */
import type { WordGrid } from './grid';
import { TileSet, ID_MASK, NB, BLOCK } from './tileset';
import type { WordInfo } from './tileset';
import { Solver, SAMPLES, SLOPE_SAMPLES, KEEP, type Targets, type CellChange, type SolveOptions, type Style } from './solver';

export interface PaintOptions extends SolveOptions {
  /**
   * Greens only: width (in cells) of the fairway collar painted around the green
   * where it would otherwise touch rough / heavy rough / out of bounds, as on the
   * original courses. Default 0.75; 0 disables.
   */
  collar?: number;
  /** extra cells re-solved around the touched area (default 1) */
  border?: number;
  /** round off the painted shape's corners (sub-sample mode filter passes, default 1) */
  smooth?: number;
}

export interface LayoutOptions extends PaintOptions {
  /** cell rectangles solved again with other options (e.g. another course's style, for pieces the main style rarely uses) */
  redo?: { cells: readonly { x0: number; y0: number; x1: number; y1: number }[]; opts: SolveOptions };
}

export const SURFACE_FAIRWAY = 0, SURFACE_ROUGH = 1, SURFACE_HEAVY_ROUGH = 2, SURFACE_GREEN = 3, SURFACE_OB = 5,
  SURFACE_WATER = 6, SURFACE_WATER_OUT = 7, SURFACE_HARD = 8, SURFACE_BUNKER = 0xb;
const COLLAR_REPLACES = new Set([SURFACE_ROUGH, SURFACE_HEAVY_ROUGH, SURFACE_OB]);

export class TerrainPainter {
  readonly targets: Targets;
  private solver: Solver;
  style: Style = 'mix';

  /**
   * Cells this close to the map edge are never written: the original holes keep a
   * 2-cell frame of id 0 there (the game clamps the ball 0x20 units = 2 cells
   * inside the edge, and the camera never shows it).
   */
  frame = 2;

  constructor(readonly ts: TileSet, private info: WordInfo, readonly grid: WordGrid) {
    this.solver = new Solver(ts);
    this.targets = { surface: new Uint8Array(grid.width * grid.height * NB), slope: new Uint8Array(grid.width * grid.height * 4) };
    this.resync(0, 0, grid.width, grid.height);
  }

  get sampleWidth(): number { return this.grid.width * SAMPLES; }
  get sampleHeight(): number { return this.grid.height * SAMPLES; }

  /** Re-derive targets from the current words (call after edits made outside the painter, e.g. undo). */
  resync(x0: number, y0: number, x1: number, y1: number): void {
    const g = this.grid, ts = this.ts, sw = g.width * SAMPLES, lw = g.width * SLOPE_SAMPLES;
    for (let y = Math.max(0, y0); y < Math.min(g.height, y1); y++) for (let x = Math.max(0, x0); x < Math.min(g.width, x1); x++) {
      const w = g.get(x, y), i = ts.index(w);
      for (let b = 0; b < NB; b++) {
        const bx = b % SAMPLES, by = (b / SAMPLES) | 0;
        const c = i >= 0 ? ts.blockClass(i, b) : this.info.surface(w & ID_MASK, bx * BLOCK + (BLOCK >> 1), by * BLOCK + (BLOCK >> 1));
        this.targets.surface[(y * SAMPLES + by) * sw + x * SAMPLES + bx] = c;
      }
      for (let q = 0; q < 4; q++) {
        const s = i >= 0 ? ts.slope[i * 4 + q]! : this.info.slopes(w & ID_MASK)[q]!;
        this.targets.slope[(y * SLOPE_SAMPLES + (q >> 1)) * lw + x * SLOPE_SAMPLES + (q & 1)] = s;
      }
    }
  }

  /** Surface class at sample (sx, sy). */
  sampleAt(sx: number, sy: number): number { return this.targets.surface[sy * this.sampleWidth + sx]!; }

  /**
   * Round brush in cell coordinates (fractional centre and radius allowed):
   * every sample whose centre lies inside the circle becomes surface cls.
   */
  paintCircle(cx: number, cy: number, radius: number, cls: number, opts: PaintOptions = {}): CellChange[] {
    const S = SAMPLES, r2 = radius * radius;
    const sx0 = Math.floor((cx - radius) * S), sx1 = Math.ceil((cx + radius) * S);
    const sy0 = Math.floor((cy - radius) * S), sy1 = Math.ceil((cy + radius) * S);
    const collar = cls === SURFACE_GREEN ? (opts.collar ?? 0.75) : 0;
    let touched = false;
    if (collar > 0) {
      const R2 = (radius + collar) * (radius + collar), m = Math.ceil(collar * S);
      touched = this.setSamples(sx0 - m, sy0 - m, sx1 + m, sy1 + m, (sx, sy) => {
        const dx = (sx + 0.5) / S - cx, dy = (sy + 0.5) / S - cy;
        return dx * dx + dy * dy <= R2 && COLLAR_REPLACES.has(this.sampleAt(sx, sy));
      }, SURFACE_FAIRWAY);
    }
    touched = this.setSamples(sx0, sy0, sx1, sy1, (sx, sy) => {
      const dx = (sx + 0.5) / S - cx, dy = (sy + 0.5) / S - cy;
      return dx * dx + dy * dy <= r2;
    }, cls) || touched;
    if (!touched) return [];
    const m = Math.ceil(collar * S);
    return this.finish(sx0 - m, sy0 - m, sx1 + m, sy1 + m, opts);
  }

  /** Whole cells (rectangle and fill tools). Corners are rounded unless smooth = 0. */
  paintCells(cells: Iterable<[number, number]>, cls: number, opts: PaintOptions = {}): CellChange[] {
    const S = SAMPLES, sw = this.sampleWidth;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of cells) {
      if (x < 0 || y < 0 || x >= this.grid.width || y >= this.grid.height) continue;
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) this.targets.surface[(y * S + j) * sw + x * S + i] = cls;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1);
    }
    if (x0 === Infinity) return [];
    return this.finish(x0 * S, y0 * S, x1 * S, y1 * S, opts);
  }

  /** Flood fill of the 4-connected sample region of the same surface. */
  fill(sx: number, sy: number, cls: number, opts: PaintOptions = {}): CellChange[] {
    const sw = this.sampleWidth, sh = this.sampleHeight, t = this.targets.surface;
    if (sx < 0 || sy < 0 || sx >= sw || sy >= sh) return [];
    const from = t[sy * sw + sx]!;
    if (from === cls) return [];
    let x0 = sx, y0 = sy, x1 = sx + 1, y1 = sy + 1;
    const stack = [sx, sy];
    while (stack.length) {
      const y = stack.pop()!, x = stack.pop()!;
      if (x < 0 || y < 0 || x >= sw || y >= sh || t[y * sw + x] !== from) continue;
      t[y * sw + x] = cls;
      if (x < x0) x0 = x; if (y < y0) y0 = y; if (x >= x1) x1 = x + 1; if (y >= y1) y1 = y + 1;
      stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
    }
    return this.finish(x0, y0, x1, y1, { smooth: 0, ...opts });
  }

  /** Slope brush: set the green slope (direction 0..15, strength 0..3) in a circle. */
  paintSlope(cx: number, cy: number, radius: number, dir: number, strength: number, opts: PaintOptions = {}): CellChange[] {
    const S = SLOPE_SAMPLES, lw = this.grid.width * S, lh = this.grid.height * S, r2 = radius * radius;
    const v = strength <= 0 ? 0 : ((dir & 15) << 4) | Math.min(3, strength);
    const sx0 = Math.max(0, Math.floor((cx - radius) * S)), sx1 = Math.min(lw, Math.ceil((cx + radius) * S));
    const sy0 = Math.max(0, Math.floor((cy - radius) * S)), sy1 = Math.min(lh, Math.ceil((cy + radius) * S));
    let any = false;
    for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) {
      const dx = (sx + 0.5) / S - cx, dy = (sy + 0.5) / S - cy;
      if (dx * dx + dy * dy > r2) continue;
      this.targets.slope[sy * lw + sx] = v; any = true;
    }
    if (!any) return [];
    const b = opts.border ?? 1;
    return this.solveCells(Math.floor(sx0 / S) - b, Math.floor(sy0 / S) - b, Math.ceil(sx1 / S) + b, Math.ceil(sy1 / S) + b, opts);
  }

  /** Replace every target (whole-hole generators) and solve the whole map. */
  paintLayout(surface: Uint8Array, slope: Uint8Array, opts: LayoutOptions = {}): CellChange[] {
    if (surface.length !== this.targets.surface.length || slope.length !== this.targets.slope.length) throw new Error('layout size does not match the hole');
    this.targets.surface.set(surface);
    this.targets.slope.set(slope);
    const { redo, ...solve } = opts;
    const out = this.solveCells(0, 0, this.grid.width, this.grid.height, solve);
    for (const c of redo?.cells ?? []) out.push(...this.solveCells(c.x0, c.y0, c.x1, c.y1, { ...solve, ...redo!.opts }));
    return out;
  }

  /** Re-solve a cell region against the current targets. */
  solveCells(x0: number, y0: number, x1: number, y1: number, opts: SolveOptions = {}): CellChange[] {
    const f = this.frame, g = this.grid;
    return this.solver.solve(g, this.targets, Math.max(f, x0), Math.max(f, y0), Math.min(g.width - f, x1), Math.min(g.height - f, y1), { style: this.style, ...opts });
  }

  private setSamples(sx0: number, sy0: number, sx1: number, sy1: number, inside: (sx: number, sy: number) => boolean, cls: number): boolean {
    const sw = this.sampleWidth, sh = this.sampleHeight;
    let any = false;
    for (let sy = Math.max(0, sy0); sy < Math.min(sh, sy1); sy++) for (let sx = Math.max(0, sx0); sx < Math.min(sw, sx1); sx++) {
      if (!inside(sx, sy)) continue;
      const k = sy * sw + sx;
      if (this.targets.surface[k] !== cls) { this.targets.surface[k] = cls; any = true; }
    }
    return any;
  }

  private finish(sx0: number, sy0: number, sx1: number, sy1: number, opts: PaintOptions): CellChange[] {
    const S = SAMPLES;
    const smooth = opts.smooth ?? 1;
    for (let k = 0; k < smooth; k++) this.modeFilter(sx0 - 2, sy0 - 2, sx1 + 2, sy1 + 2);
    const b = opts.border ?? 1;
    return this.solveCells(Math.floor(sx0 / S) - b, Math.floor(sy0 / S) - b, Math.ceil(sx1 / S) + b, Math.ceil(sy1 / S) + b, opts);
  }

  /** 3x3 majority filter on samples in a box (rounds sharp corners into curves). */
  private modeFilter(sx0: number, sy0: number, sx1: number, sy1: number): void {
    const sw = this.sampleWidth, sh = this.sampleHeight, t = this.targets.surface;
    sx0 = Math.max(0, sx0); sy0 = Math.max(0, sy0); sx1 = Math.min(sw, sx1); sy1 = Math.min(sh, sy1);
    const w = sx1 - sx0, h = sy1 - sy0;
    if (w <= 0 || h <= 0) return;
    const out = new Uint8Array(w * h);
    const cnt = new Map<number, number>();
    for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) {
      cnt.clear();
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const xx = Math.min(sw - 1, Math.max(0, x + i)), yy = Math.min(sh - 1, Math.max(0, y + j));
        const v = t[yy * sw + xx]!; cnt.set(v, (cnt.get(v) ?? 0) + 1);
      }
      const self = t[y * sw + x]!;
      let best = self, bc = cnt.get(self)!;
      for (const [v, c] of cnt) if (c > bc) { best = v; bc = c; }
      out[(y - sy0) * w + (x - sx0)] = bc >= 5 ? best : self;
    }
    for (let y = 0; y < h; y++) t.set(out.subarray(y * w, y * w + w), (sy0 + y) * sw + sx0);
  }
}

export { KEEP };
