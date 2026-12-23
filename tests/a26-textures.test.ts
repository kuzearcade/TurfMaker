/**
 * A26: custom texture colour fidelity, repeating patterns, direct (no auto-edge) texture painting,
 * undo of texture slots, placeholder handling in artgen / yardage / 3D surface, release checks.
 * Synthetic data only (no ROM).
 */
import { describe, it, expect } from 'vitest';
import { mapDistinct, countMerged } from '../src/core/customassets/colour-map';
import { quantizeTo } from '../src/core/customassets/quantize';
import {
  fitPalette, textureGeometry, textureLayout, variantAt, customTerrainWord, decodeCustomTerrainWord, isCustomTerrainWord,
  placeholderSurface, resolveTerrainPlaceholders, MERGE_PENALTY, CUSTOM_TERRAIN_KEY,
} from '../src/core/customassets/terrain';
import { guessTextureMode, patternSize, textureModeWarnings } from '../src/assets-ui/model';
import { paintTextureCells, sameTerrainRegion, ensureTextureSlot } from '../src/ui/custom-assets';
import { TerrainBatch } from '../src/ui/commands';
import { emptyHole, type Course } from '../src/core/model/course';
import { romSurfaceFn } from '../src/core/scene3d';
import { holeSurfaces } from '../src/core/identity/yardage';
import type { P1Image } from '../src/core/rom/p1';
import type { RgbaImage } from '../src/core/gfx/image';
// @ts-expect-error plain JS helper
import { checkShippable } from '../tools/release-lib.mjs';

type C3 = [number, number, number];
function stripes(w: number, h: number, cols: C3[], band = 4): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = cols[Math.floor(y / band) % cols.length]!, o = (y * w + x) * 4;
    data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255;
  }
  return { width: w, height: h, data };
}
const pal16 = (entries: C3[]): C3[] => { const p: C3[] = [[0, 0, 0], ...entries]; while (p.length < 16) p.push([255, 0, 255]); return p; };

describe('colour fidelity', () => {
  const A: C3 = [60, 140, 56], B: C3 = [88, 176, 72];
  it('keeps two distinct greens apart where nearest-colour mapping merges them', () => {
    // both greens are nearest to entry 1; entry 2 is a usable lighter green
    const pal = pal16([[64, 144, 60], [130, 220, 110], [200, 40, 40]]);
    const img = stripes(16, 16, [A, B]);
    const near = quantizeTo(img, pal);
    expect(new Set(near.px).size).toBe(1);
    expect(countMerged(img, near.px, pal).merged).toBe(1);
    const m = mapDistinct(img, pal);
    expect(new Set(m.px).size).toBe(2);
    expect(m.merged).toBe(0);
    expect(m.sourceColours).toBe(2);
  });
  it('reports merges when the palette has no second usable colour', () => {
    const pal = pal16([[64, 144, 60], [250, 250, 250], [0, 0, 250]]);
    pal.length = 4;
    const m = mapDistinct(stripes(16, 16, [A, B]), pal);
    expect(m.merged).toBe(1);
  });
  it('fitPalette scores a palette that merges colours worse than one that keeps them', () => {
    const img = stripes(32, 32, [A, B]);
    const g = textureGeometry(img);
    const merging = pal16([[70, 150, 64]]); merging.length = 2;
    const keeping = pal16([[60, 140, 56], [88, 176, 72]]);
    const fm = fitPalette(img, g, merging, 'none'), fk = fitPalette(img, g, keeping, 'none');
    expect(fm.merged).toBe(1); expect(fk.merged).toBe(0);
    expect(fm.score).toBeGreaterThanOrEqual(fm.error + MERGE_PENALTY);
    expect(fk.score).toBeLessThan(fm.score);
    expect(fk.pixels.length).toBe(4);
    // the dithered path also reports merges
    expect(fitPalette(img, g, merging, 'ordered').merged).toBe(1);
  });
});

describe('repeating patterns', () => {
  it('geometry follows the fill picture; a sheet keeps 16x16 pieces', () => {
    expect(textureGeometry({ width: 64, height: 32 })).toEqual({ cols: 4, rows: 2, variants: 8 });
    expect(textureLayout({ pieces: { fill: 0 } }, { width: 32, height: 32 })).toBe('pattern');
    expect(textureLayout({ pieces: { fill: 0 } }, { width: 16, height: 16 })).toBe('single');
    expect(textureLayout({ pieces: { fill: 1, 'edge-n': 0 } }, { width: 16, height: 16 })).toBe('sheet');
  });
  it('the editor reads a 32x32 picture as a pattern and the 48x80 guide as a sheet', () => {
    expect(guessTextureMode(32, 32)).toBe('pattern');
    expect(guessTextureMode(64, 64)).toBe('pattern');
    expect(guessTextureMode(48, 80)).toBe('sheet');
    expect(guessTextureMode(48, 48)).toBe('sheet');
    expect(guessTextureMode(64, 32)).toBe('pattern');
    expect(guessTextureMode(16, 16)).toBe('single');
    expect(patternSize(40, 300)).toEqual({ w: 32, h: 128, cols: 2, rows: 8 });
    expect(textureModeWarnings('single', 32, 32).join()).toMatch(/top-left 16x16/);
    expect(textureModeWarnings('pattern', 32, 32)).toEqual([]);
  });
});

function course(h = emptyHole(1, 8, 8)): Course { return { holes: [h] } as unknown as Course; }

describe('texture painting without automatic edges', () => {
  it('writes placeholders laid out by map position and keeps bit 13', () => {
    const h = emptyHole(1, 8, 8);
    h.terrain.fill(0x110); h.terrain[9] = 0x2110;
    const tex = { ref: 'user:t', surface: 3, geometry: { cols: 2, rows: 2, variants: 4 } };
    const n = ensureTextureSlot(h, tex.ref)!;
    paintTextureCells(h, [[0, 0], [1, 0], [1, 1], [9, 9]], tex, n, (k, v) => { h.terrain[k] = v; });
    expect(decodeCustomTerrainWord(h.terrain[0]!)).toEqual({ n, surface: 3, variant: 0, gameFlags: 0 });
    expect(decodeCustomTerrainWord(h.terrain[1]!).variant).toBe(variantAt(tex.geometry, 1, 0));
    expect(decodeCustomTerrainWord(h.terrain[9]!)).toEqual({ n, surface: 3, variant: 3, gameFlags: 0x2000 });
    // flood region: all variants of the same slot are one area
    expect(sameTerrainRegion(h, 0, 0).length).toBe(3);
    expect(sameTerrainRegion(h, 5, 5).length).toBe(64 - 3);
  });
});

describe('undo of a texture paint', () => {
  it('restores the hole.extra slot together with the cells', () => {
    const h = emptyHole(1, 8, 8); h.terrain.fill(0x110);
    const c = course(h);
    const tex = { ref: 'user:t', surface: 0, geometry: { cols: 1, rows: 1, variants: 1 } };
    const b = new TerrainBatch(0, h);
    const n = ensureTextureSlot(h, tex.ref)!;
    paintTextureCells(h, [[2, 2]], tex, n, (k, v) => { b.set(k, v); });
    const cmd = b.finish('Paint')!;
    expect(h.extra?.[CUSTOM_TERRAIN_KEY + n]).toBe('user:t');
    cmd.revert(c);
    expect(h.extra?.[CUSTOM_TERRAIN_KEY + n]).toBeUndefined();
    expect(isCustomTerrainWord(h.terrain[2 * 8 + 2]!)).toBe(false);
    cmd.apply(c);
    expect(h.extra?.[CUSTOM_TERRAIN_KEY + n]).toBe('user:t');
    expect(isCustomTerrainWord(h.terrain[2 * 8 + 2]!)).toBe(true);
  });
  it('a gesture that painted nothing gives its reserved slot back', () => {
    const h = emptyHole(1, 4, 4);
    const b = new TerrainBatch(0, h);
    ensureTextureSlot(h, 'user:t');
    expect(b.finish('Paint')).toBeNull();
    expect(Object.keys(h.extra ?? {})).toEqual([]);
  });
});

describe('placeholders outside the editor', () => {
  const ph = customTerrainWord(2, 0xb, 5, 0x2000);
  it('resolve to planned ids or a fill, keeping bit 13', () => {
    const t = Uint16Array.from([0x110, ph]);
    const extra = { [CUSTOM_TERRAIN_KEY + 2]: 'user:sand' };
    expect([...resolveTerrainPlaceholders(t, extra, (ref, v) => ref === 'user:sand' ? 0xd20 + v : undefined)]).toEqual([0x110, 0x2000 | 0xd25]);
    expect([...resolveTerrainPlaceholders(t, {}, (_r, _v, s) => s === 0xb ? 0x300 : undefined)]).toEqual([0x110, 0x2300]);
    const plain = Uint16Array.from([1, 2]);
    expect(resolveTerrainPlaceholders(plain, undefined, () => 0)).toBe(plain);
  });
  it('the 3D surface function and yardage surfaces read the placeholder surface', () => {
    expect(placeholderSurface(ph)).toBe(0xb);
    expect(placeholderSurface(0x2110)).toBeUndefined();
    const surf = romSurfaceFn({} as P1Image);
    expect(surf(ph, 3, 7)).toBe(0xb);
    const s = holeSurfaces({} as P1Image, { width: 1, height: 2, map: Uint16Array.from([ph, customTerrainWord(0, 3)]) } as never);
    expect([...s]).toEqual([0xb, 3]);
  });
});

describe('release packaging checks', () => {
  it('refuses ROM, BIOS and zip files', () => {
    expect(checkShippable('index.html', new Uint8Array([60, 33]))).toBeUndefined();
    expect(checkShippable('ntmneo.wasm', new Uint8Array([0, 97, 115, 109]))).toBeUndefined();
    expect(checkShippable('turfmast.zip', new Uint8Array(4))).toMatch(/ROM/);
    expect(checkShippable('200-p1.p1', new Uint8Array(4))).toMatch(/ROM/);
    expect(checkShippable('neogeo-bios', new Uint8Array(4))).toMatch(/ROM/);
    expect(checkShippable('data.dat', new Uint8Array([0x50, 0x4b, 3, 4]))).toMatch(/zip/);
  });
});
