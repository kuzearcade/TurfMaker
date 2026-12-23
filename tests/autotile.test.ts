import { TileSet, TerrainPainter, Solver, rowMajorGrid, columnMajorGrid, emptyTargets, SAMPLES, decodeSlope, slopeCost, type WordInfo } from '../src/core/autotile';

// Synthetic terrain: surface 0 ("fairway") and 1 ("rough"), plus green words with slopes.
// 0x10 = fill 0, 0x110 = fill 1, 0x20.. = edge words with simple masks.
const MASKS: Record<number, (x: number, y: number) => boolean> = {
  0x20: (x) => x >= 8,              // right half rough
  0x21: (x) => x < 8,               // left half rough
  0x22: (_x, y) => y >= 8,          // bottom half rough
  0x23: (_x, y) => y < 8,           // top half rough
  0x24: (x, y) => x >= 8 || y >= 8, // only top-left fairway
  0x25: (x, y) => x < 8 || y >= 8,  // only top-right fairway
  0x26: (x, y) => x >= 8 || y < 8,  // only bottom-left fairway
  0x27: (x, y) => x < 8 || y < 8,   // only bottom-right fairway
  0x28: (x, y) => x >= 8 && y >= 8, // only bottom-right rough
  0x29: (x, y) => x < 8 && y >= 8,
  0x2a: (x, y) => x >= 8 && y < 8,
  0x2b: (x, y) => x < 8 && y < 8,
};
const SLOPES: Record<number, number> = { 0x500: 0x00, 0x501: 0x41, 0x502: 0x42, 0x503: 0xc2 };
function surface(w: number, x: number, y: number): number {
  const id = w & 0x1fff;
  if (id === 0x10) return 0;
  if (id === 0x110 || id === 0x111) return 1;
  if (id >= 0x500) return 3;
  const m = MASKS[id];
  return m && m(x, y) ? 1 : 0;
}
const info: WordInfo = {
  surface,
  pixels: (w) => {
    const out = new Uint8Array(768);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const s = surface(w, x, y); out.set(s === 0 ? [40, 160, 40] : s === 1 ? [20, 80, 20] : [90, 220, 90], (y * 16 + x) * 3); }
    return out;
  },
  slopes: (w) => { const b = SLOPES[w & 0x1fff] ?? 0; return [b, b, b, b]; },
};
const IDS = [0x10, 0x110, 0x111, ...Object.keys(MASKS).map(Number), ...Object.keys(SLOPES).map(Number)];

function makeTileset(): TileSet {
  const ts = new TileSet(IDS, info);
  // training: a rough map with a fairway square, so edges get adjacency counts; course 0 uses 0x110, course 1 uses 0x111
  const train = (course: number, rough: number) => {
    const W = 12, H = 12, cells = new Uint16Array(W * H).fill(rough);
    const g = rowMajorGrid(W, H, cells);
    for (let y = 3; y < 9; y++) for (let x = 3; x < 9; x++) g.set(x, y, 0x10);
    for (const id of [0x500, 0x501, 0x502, 0x503]) g.set(0, id - 0x500, id);
    return { course, grid: g };
  };
  ts.learn([train(0, 0x110), train(1, 0x111)]);
  return ts;
}

function majority(ts: TileSet, w: number): number {
  let c0 = 0; for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (info.surface(w, x, y) === 0) c0++;
  return c0 >= 128 ? 0 : 1;
}

describe('auto-tiling', () => {
  it('builds descriptors: surfaces, pairs, fills, edges', () => {
    const ts = makeTileset();
    const i = ts.indexOf[0x20]!;
    expect([ts.surfA[i], ts.surfB[i]].sort()).toEqual([0, 1]);
    expect(ts.fills.get(0)).toBeDefined();
    expect(ts.surfaceSeam(ts.indexOf[0x10]!, ts.indexOf[0x20]!, true)).toBe(0);   // fairway | left half fairway
    expect(ts.surfaceSeam(ts.indexOf[0x20]!, ts.indexOf[0x10]!, true)).toBe(16);  // rough edge against fairway
    expect(ts.colourSeam(ts.indexOf[0x10]!, ts.indexOf[0x10]!, true)).toBe(0);
  });

  it('paints a round fairway patch with matching edges and only touches nearby cells', () => {
    const ts = makeTileset();
    const W = 24, H = 24, cells = new Uint16Array(W * H).fill(0x110);
    const grid = rowMajorGrid(W, H, cells);
    const p = new TerrainPainter(ts, info, grid);
    p.frame = 0;
    const changes = p.paintCircle(12, 12, 4, 0);
    expect(changes.length).toBeGreaterThan(20);
    for (const c of changes) expect(Math.hypot(c.x + 0.5 - 12, c.y + 0.5 - 12)).toBeLessThan(4 + 3);
    // interior is fairway fill, far away untouched rough
    expect(grid.get(12, 12)).toBe(0x10);
    expect(grid.get(1, 1)).toBe(0x110);
    // every cell's majority surface agrees with the target majority
    let bad = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let t0 = 0;
      for (let j = 0; j < SAMPLES; j++) for (let i = 0; i < SAMPLES; i++) if (p.sampleAt(x * SAMPLES + i, y * SAMPLES + j) === 0) t0++;
      const want = t0 * 2 >= SAMPLES * SAMPLES ? 0 : 1;
      if (majority(ts, grid.get(x, y)) !== want) bad++;
    }
    expect(bad).toBe(0);
  });

  it('a painted rectangle gets exact edges: seams only on the shape boundary', () => {
    const ts = makeTileset();
    const W = 20, H = 20, cells = new Uint16Array(W * H).fill(0x110);
    const grid = rowMajorGrid(W, H, cells);
    const p = new TerrainPainter(ts, info, grid);
    p.frame = 0;
    const rect: [number, number][] = [];
    for (let y = 6; y < 12; y++) for (let x = 5; x < 14; x++) rect.push([x, y]);
    p.paintCells(rect, 0, { smooth: 0 });
    let unexpected = 0, total = 0;
    for (let y = 2; y < 18; y++) for (let x = 2; x < 18; x++) {
      const a = ts.indexOf[grid.get(x, y)]!, b = ts.indexOf[grid.get(x + 1, y)]!;
      const bits = ts.seamDiffBits(a, b, true);
      for (let k = 0; k < 16; k++) {
        const s = Math.floor(k / (16 / SAMPLES));
        const ta = p.sampleAt(x * SAMPLES + SAMPLES - 1, y * SAMPLES + s), tb = p.sampleAt((x + 1) * SAMPLES, y * SAMPLES + s);
        if ((bits >> k) & 1) { total++; if (ta === tb) unexpected++; }
      }
    }
    expect(total).toBeGreaterThan(0);
    expect(unexpected).toBe(0);
    expect(grid.get(9, 8)).toBe(0x10);
  });

  it('keeps the edge frame and flag bits', () => {
    const ts = makeTileset();
    const W = 10, H = 10, cells = new Uint16Array(W * H).fill(0x110 | 0x2000);
    const grid = columnMajorGrid(W, H, cells);
    const p = new TerrainPainter(ts, info, grid);
    p.paintCells([[0, 0], [5, 5]], 0, { smooth: 0 });
    expect(grid.get(0, 0)).toBe(0x110 | 0x2000);      // inside the 2-cell frame: untouched
    expect(grid.get(5, 5)).toBe(0x10 | 0x2000);       // painted, flag bit kept
  });

  it('paints green slopes by direction and strength', () => {
    const ts = makeTileset();
    const W = 8, H = 8, cells = new Uint16Array(W * H).fill(0x500);
    const grid = rowMajorGrid(W, H, cells);
    const p = new TerrainPainter(ts, info, grid);
    p.frame = 0;
    p.paintSlope(4, 4, 1.2, 4, 2);
    expect(grid.get(4, 4)).toBe(0x502);
    p.paintSlope(4, 4, 1.2, 12, 2);
    expect(grid.get(4, 4)).toBe(0x503);
    p.paintSlope(4, 4, 1.2, 0, 0);
    expect(grid.get(4, 4)).toBe(0x500);
    expect(slopeCost(decodeSlope(0x41), decodeSlope(0x42))).toBe(1);
  });

  it('per-course style prefers that course\'s words', () => {
    const ts = makeTileset();
    const solver = new Solver(ts);
    const W = 6, H = 6;
    for (const [style, want] of [[0, 0x110], [1, 0x111]] as const) {
      const cells = new Uint16Array(W * H).fill(0x10);
      const grid = rowMajorGrid(W, H, cells);
      const t = emptyTargets(W, H); t.surface.fill(1);
      solver.solve(grid, t, 0, 0, W, H, { style });
      expect(grid.get(3, 3)).toBe(want);
    }
  });

  it('is fast enough for a 5x5 dab', () => {
    const ts = makeTileset();
    const W = 64, H = 64, cells = new Uint16Array(W * H).fill(0x110);
    const p = new TerrainPainter(ts, info, rowMajorGrid(W, H, cells));
    const t0 = performance.now();
    for (let k = 0; k < 50; k++) p.paintCircle(10 + k * 0.8, 30, 2.5, k % 2);
    expect((performance.now() - t0) / 50).toBeLessThan(16);
  });
});
