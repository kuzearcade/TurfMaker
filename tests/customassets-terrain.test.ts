import { TileSet, createSurfacePainter, rowMajorGrid, type WordInfo } from '../src/core/autotile';
import { emptyHole } from '../src/core/model/course';
import {
  customTerrainWord, isCustomTerrainWord, decodeCustomTerrainWord, holeTextureRefs, textureSlot, textureGeometry, variantAt,
  stampTexture, terrainResolver, texturesUsed, SAFE_TERRAIN_IDS, diamondFairwayArt, MAX_TEXTURES, type CustomTerrainPlan,
} from '../src/core/customassets';
import { checkDensity, validateHole, OVERLAY_SLOTS } from '../src/core/course/limits';
import { modelHoleToCore } from '../src/core/bridge/hole-bridge';
import type { Hole } from '../src/core/course/types';

const info: WordInfo = {
  surface: (w, x) => ((w & 0x1fff) === 0x10 ? 0 : (w & 0x1fff) === 0x20 ? (x < 8 ? 0 : 1) : (w & 0x1fff) === 0x21 ? (x < 8 ? 1 : 0) : 1),
  pixels: () => new Uint8Array(768),
  slopes: () => [0, 0, 0, 0],
};
function tileset() {
  const ts = new TileSet([0x10, 0x20, 0x21, 0x110], info);
  const g = new Uint16Array(16 * 16).fill(0x110);
  g[5] = 0x10; g[6] = 0x20; g[7] = 0x21;
  ts.learn([{ course: 0, grid: rowMajorGrid(16, 16, g) }]);
  return ts;
}

describe('custom terrain placeholders', () => {
  it('encode and decode', () => {
    const w = customTerrainWord(5, 3, 17, 0x2000);
    expect(isCustomTerrainWord(w)).toBe(true);
    expect(decodeCustomTerrainWord(w)).toEqual({ n: 5, surface: 3, variant: 17, gameFlags: 0x2000 });
    expect(w).toBeLessThan(0x10000);
    expect(isCustomTerrainWord(0x12af)).toBe(false);
    expect(isCustomTerrainWord(0x6fff)).toBe(false);
    expect(() => customTerrainWord(MAX_TEXTURES, 0)).toThrow();
  });
  it('slots live in hole.extra', () => {
    const h: { extra?: Record<string, string> } = {};
    expect(textureSlot(h, 'user:a')).toBe(0);
    expect(textureSlot(h, 'user:b')).toBe(1);
    expect(textureSlot(h, 'user:a')).toBe(0);
    expect([...holeTextureRefs(h.extra)]).toEqual([[0, 'user:a'], [1, 'user:b']]);
    for (let i = 2; i < MAX_TEXTURES; i++) textureSlot(h, 'user:x' + i);
    expect(textureSlot(h, 'user:full')).toBeUndefined();
  });
  it('geometry tiles seamlessly', () => {
    const g = textureGeometry(diamondFairwayArt());
    expect(g).toEqual({ cols: 2, rows: 2, variants: 4 });
    expect([variantAt(g, 0, 0), variantAt(g, 1, 0), variantAt(g, 0, 1), variantAt(g, 3, 3), variantAt(g, -1, 0)]).toEqual([0, 1, 2, 3, 1]);
  });
  it('safe id list is sorted, in range and disjoint', () => {
    let last = -1;
    for (const r of SAFE_TERRAIN_IDS) {
      const [a, b] = typeof r === 'number' ? [r, r] : r;
      expect(a).toBeGreaterThan(last); expect(b).toBeGreaterThanOrEqual(a); expect(b).toBeLessThan(0x1280); last = b;
    }
  });
});

describe('autotile with custom textures', () => {
  it('treats a placeholder as the fill of its surface and keeps it', () => {
    const ts = tileset();
    const w = customTerrainWord(0, 0, 0);
    expect(ts.index(w)).toBe(ts.indexOf[0x10]);
    expect(ts.index(0x110)).toBe(ts.indexOf[0x110]);
    const sp = createSurfacePainter(ts, info);
    const hole = emptyHole(1, 16, 16); hole.terrain.fill(0x110);
    const write = (k: number, v: number) => { hole.terrain[k] = v; };
    sp.dab(hole, 8, 8, 3, 0, write);
    const tex = { ref: 'user:diamond', surface: 0, geometry: { cols: 2, rows: 2, variants: 4 } };
    const n = stampTexture(ts, hole, { x0: 0, y0: 0, x1: 16, y1: 16 }, tex, write);
    expect(n).toBeGreaterThan(4);
    expect(isCustomTerrainWord(hole.terrain[8 * 16 + 8]!)).toBe(true);
    expect(decodeCustomTerrainWord(hole.terrain[8 * 16 + 9]!).variant).toBe(variantAt(tex.geometry, 9, 8));
    expect(hole.extra?.['custom.terrain.0']).toBe('user:diamond');
    sp.invalidate(hole);
    expect(sp.surfaceAt(hole, 8.5, 8.5)).toBe(0);
    // painting next to the textured area leaves the placeholders alone
    const before = hole.terrain.slice();
    sp.dab(hole, 3, 3, 1, 0, write);
    expect(hole.terrain[8 * 16 + 8]).toBe(before[8 * 16 + 8]);
    // painting rough over it replaces them with real words
    sp.dab(hole, 8, 8, 1.2, 1, write);
    expect(isCustomTerrainWord(hole.terrain[8 * 16 + 8]!)).toBe(false);
    expect(hole.terrain[8 * 16 + 8]! & 0x8000).toBe(0);
    expect(texturesUsed([hole])).toEqual(new Set(['user:diamond']));
  });
});

describe('export bridge', () => {
  const plan: CustomTerrainPlan = {
    textures: new Map([['user:diamond', { asset: 'user:diamond', surface: 0, palette: 0x22, geometry: { cols: 2, rows: 1, variants: 2 }, ids: [0xd17, 0xd19], pixels: [], error: 0 }]]),
    issues: [], remaining: {},
  };
  it('resolves placeholders to the planned ids', () => {
    const hole = emptyHole(1, 8, 8); hole.terrain.fill(0x110);
    hole.extra = { 'custom.terrain.2': 'user:diamond' };
    hole.pins = [{ x: 40, y: 40 }];
    hole.terrain[3 * 8 + 4] = customTerrainWord(2, 0, 1, 0x2000);
    const core = modelHoleToCore(hole, { customTerrain: terrainResolver(plan) });
    expect(core.map[4 * 8 + 3]).toBe(0xd19 | 0x2000);
    expect(() => modelHoleToCore(hole)).toThrow(/custom terrain/);
  });
});

function synthHole(trees: { x: number; y: number; type?: number; custom?: string }[], w = 60, h = 120): Hole {
  return {
    flags: 0, par: 4, width: w, height: h, map: new Uint16Array(w * h),
    objects: [{ type: 3, flags: 0, x: 0, y: 0 }, { type: 7, flags: 0, x: 480, y: 1700 }, { type: 0, flags: 4, x: 480, y: 200 },
      ...trees.map(t => ({ type: t.type ?? 0x0a, flags: 0, x: t.x, y: t.y, ...(t.custom ? { custom: t.custom } : {}) }))].sort((a, b) => (a.type === 3 ? -1 : b.type === 3 ? 1 : 0)),
    cupGrid: [], markers: [], pins: Array.from({ length: 8 }, () => ({ x: 480, y: 220 })),
  };
}

describe('object density', () => {
  const cluster = (n: number) => Array.from({ length: n }, (_, k) => ({ x: 400 + (k % 6) * 30, y: 800 + Math.floor(k / 6) * 30 }));
  it('20 trees in one screen pass, 24 halt', () => {
    expect(checkDensity(synthHole(cluster(20))).overlayRobust.count).toBe(20);
    expect(validateHole(synthHole(cluster(20))).some(i => i.code === 'tree-density')).toBe(false);
    const bad = validateHole(synthHole(cluster(24)));
    expect(bad.find(i => i.code === 'tree-density')?.level).toBe('error');
    expect(validateHole(synthHole(cluster(24)), { canopyPatched: true }).find(i => i.code === 'tree-density')?.level).toBe('warning');
  });
  it('spread trees pass and custom objects do not count', () => {
    const spread = Array.from({ length: 36 }, (_, k) => ({ x: 200 + (k % 3) * 250, y: 100 + Math.floor(k / 3) * 150 }));
    expect(checkDensity(synthHole(spread, 60, 120)).overlayRobust.count).toBeLessThanOrEqual(OVERLAY_SLOTS);
    const custom = cluster(30).map(t => ({ ...t, custom: 'user:cactus' }));
    expect(checkDensity(synthHole(custom)).overlay.count).toBe(0);
  });
  it('a one-point peak is only a warning', () => {
    // 21 trees whose view rectangles share a sliver: 20 together, one more just reachable at the edge
    const t = cluster(20);
    const far = { x: 836, y: 800 }; // its view rectangle overlaps the cluster's common area by 4 units
    const d = checkDensity(synthHole([...t, far]));
    expect(d.overlay.count).toBe(21);
    expect(d.overlayRobust.count).toBe(20);
    expect(d.issues.find(i => i.code === 'tree-density-edge')?.level).toBe('warning');
  });
});
