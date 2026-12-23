import { describe, it, expect } from 'vitest';
import { generateScene3d, buildSurfaceGrid, fairwayOutline, scene3dSignature, OUTLINE_MAX_POINTS, type SurfaceFn } from '../src/core/scene3d';
import { originalHoleToModel, modelHoleToCore, scene3dNeedsRegeneration, SCENE3D_SIG_KEY } from '../src/core/bridge';
import type { Hole } from '../src/core/course/types';

// Synthetic terrain: each map word IS its surface class (no ROM needed).
const surf: SurfaceFn = (w) => w & 0xff;
const W = 40, H = 100;
const ROUGH = 1, FAIRWAY = 0, GREEN = 3, OB = 5, SEA = 7, BUNKER = 0xb;

function makeHole(): Hole {
  const map = new Uint16Array(W * H).fill(ROUGH);
  const set = (x: number, y: number, c: number) => { map[x * H + y] = c; };
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) if (x < 2 || x >= W - 2 || y < 2 || y >= H - 2) set(x, y, OB);
  for (let x = 15; x < 26; x++) for (let y = 20; y < 92; y++) set(x, y, FAIRWAY);
  for (let x = 16; x < 25; x++) for (let y = 8; y < 15; y++) set(x, y, GREEN);
  set(12, 40, BUNKER); set(13, 40, BUNKER);
  for (let x = 4; x < 13; x++) for (let y = 70; y < 86; y++) set(x, y, SEA); // sea left of the fairway
  for (let x = 2; x < W - 2; x++) for (let y = 50; y < 54; y++) set(x, y, SEA);
  // round pond prefab: 8x8 cells, ~80% filled
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) if (Math.hypot(i + 0.5 - 4, j + 0.5 - 4) <= 4.1) set(28 + i, 64 + j, SEA);
  return {
    flags: 0, par: 4, width: W, height: H, map,
    objects: [
      { type: 3, flags: 0, x: 0, y: 0 },
      { type: 7, flags: 1, x: 320, y: 1480 },
      { type: 0, flags: 0x14, x: 100, y: 100 },        // stale green stamp
      { type: 1, flags: 0x04, x: 600, y: 600 },        // stale bunker stamp
      { type: 0xe, flags: 6, x: 500, y: 900 },
    ],
    cupGrid: [{ x: 1, y: 2, flag: false }, { x: 3, y: 4, flag: true }],
    markers: [{ a: 16, b: 32 }],
    pins: Array.from({ length: 8 }, () => ({ x: 320, y: 176 })),
  };
}

describe('scene3d generator', () => {
  it('places one stamp per green, bunker and round pond', () => {
    const g = generateScene3d(makeHole(), surf);
    const by = (t: number) => g.objects.filter(o => o.type === t);
    expect(by(0)).toEqual([{ type: 0, flags: 0x14, x: 336, y: 192 }]);
    expect(by(1)).toEqual([{ type: 1, flags: 0x04, x: 208, y: 656 }]);
    expect(by(2)).toEqual([{ type: 2, flags: 0x14, x: 512, y: 1088 }]);
    // other records untouched and in order
    expect(g.objects.filter(o => ![0, 1, 2].includes(o.type)).map(o => o.type)).toEqual([3, 7, 0xe]);
  });

  it('lists the water crossing but not the pond prefab', () => {
    const g = generateScene3d(makeHole(), surf);
    expect(g.markers).toEqual([{ a: 800, b: 864 }]);
  });

  it('outlines the fairway (top centre, left side down, bottom centre, right side up)', () => {
    const g = generateScene3d(makeHole(), surf);
    const pts = g.cupGrid;
    expect(pts.length).toBeLessThanOrEqual(OUTLINE_MAX_POINTS);
    expect(pts[0]).toEqual({ x: 328, y: 320, flag: false });
    const left = pts.filter(p => p.x === 240), right = pts.filter(p => p.x === 416);
    expect(left.length).toBeGreaterThan(1); expect(right.length).toBeGreaterThan(1);
    expect(Math.min(...pts.map(p => p.y))).toBe(320);
    expect(Math.max(...pts.map(p => p.y))).toBe(1472);
    // where the first thing outside the fairway edge is water the edge point is flagged
    const flagged = pts.filter(p => p.flag);
    expect(flagged.length).toBeGreaterThan(0);
    expect(flagged.some(p => p.x === 240)).toBe(true);
    expect(flagged.every(p => (p.x === 240 && p.y >= 1120 && p.y < 1376) || (p.x === 416 && p.y >= 1024 && p.y < 1152))).toBe(true); // sea on the left, pond on the right
    expect(pts.filter(p => p.y < 700).every(p => !p.flag)).toBe(true);
  });

  it('has no outline without fairway', () => {
    const h = makeHole(); h.map.fill(ROUGH);
    expect(fairwayOutline(buildSurfaceGrid(h, surf))).toEqual([]);
  });

  it('caps the outline at 50 points on a ragged fairway', () => {
    const h = makeHole();
    for (let y = 20; y < 92; y++) { const off = (y * 7) % 5; for (let x = 10; x < 30; x++) h.map[x * H + y] = (x >= 12 + off && x < 26 + off) ? FAIRWAY : ROUGH; }
    expect(generateScene3d(h, surf).cupGrid.length).toBeLessThanOrEqual(50);
  });
});

describe('scene3d bridge integration', () => {
  it('keeps the original lists of an untouched imported hole in auto mode', () => {
    const core = makeHole();
    const m = originalHoleToModel(core, 1, 0);
    expect(m.extra![SCENE3D_SIG_KEY]).toBe(scene3dSignature(m.terrain, W, H, core.objects));
    expect(scene3dNeedsRegeneration(m)).toBe(false);
    const back = modelHoleToCore(m, { scene3d: { surface: surf } });
    expect(back.cupGrid).toEqual(core.cupGrid);
    expect(back.markers).toEqual(core.markers);
    expect(back.objects).toEqual(core.objects);
  });

  it('regenerates after a terrain edit, or always in regenerate mode', () => {
    const core = makeHole();
    const m = originalHoleToModel(core, 1, 0);
    expect(modelHoleToCore(m, { scene3d: { surface: surf, mode: 'regenerate' } }).markers).toEqual([{ a: 800, b: 864 }]);
    m.terrain[10 * W + 10] = BUNKER;
    expect(scene3dNeedsRegeneration(m)).toBe(true);
    const back = modelHoleToCore(m, { scene3d: { surface: surf } });
    expect(back.markers).toEqual([{ a: 800, b: 864 }]);
    expect(back.objects.filter(o => o.type === 1).length).toBe(2);
    expect(modelHoleToCore(m, { scene3d: { surface: surf, mode: 'keep' } }).markers).toEqual(core.markers);
    // without the option nothing changes (old behaviour)
    expect(modelHoleToCore(m).markers).toEqual(core.markers);
  });

  it('regenerates brand-new holes and keeps lists of pre-fingerprint saves', () => {
    const m = originalHoleToModel(makeHole(), 1, 0);
    const old = { ...m, extra: { ...m.extra } }; delete old.extra[SCENE3D_SIG_KEY];
    expect(scene3dNeedsRegeneration(old)).toBe(false);
    const fresh = { ...m, extra: {} };
    expect(scene3dNeedsRegeneration(fresh)).toBe(true);
  });
});
