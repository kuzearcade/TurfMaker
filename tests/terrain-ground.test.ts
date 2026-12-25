// Custom terrain textures on holes with a ground colour: a made-up program ROM with one free palette, no game data.
import { describe, it, expect } from 'vitest';
import { P1Image } from '../src/core/rom/p1';
import { serializeHole } from '../src/core/course/hole';
import { COURSE_DIRECTORY } from '../src/core/course/directory';
import { encodePalette } from '../src/core/customassets/objects';
import { encodePng, bytesToBase64 } from '../src/core/customassets/png-encode';
import { createImage } from '../src/core/gfx/image';
import { OVERHEAD_PALETTE_LIST_ADDR, PALETTE_BANK_ADDR, RGB555_TABLE_ADDR } from '../src/core/gfx/palette';
import { emptyHole, type Hole } from '../src/core/model/course';
import type { UserAsset } from '../src/core/model/asset';
import {
  planCustomTerrain, previewCustomTerrain, previewTextureColours, textureGrounds, customTerrainWord, CUSTOM_TERRAIN_KEY, type TextureGround,
} from '../src/core/customassets/terrain';
import { newThemeAsset, themeGround, type GroundKind } from '../src/core/themes-custom';
import { SpriteTiles } from '../src/core/gfx/sprite-tile';
import { TerrainTileCache } from '../src/core/catalogue/pixels';
import { RomGroundColours } from '../src/ui/ground-view';

const OOB = 5, SLOT = 0x35;
/** One small hole for every course and hole, ids 0x1210-0x1277 on one palette of light to dark brown rock. */
function rom(): P1Image {
  const p = P1Image.fromFile(new Uint8Array(0x200000));
  const hw = (c: number) => (c >> 1); // our own colour table: 4 bits per channel in the hardware layout
  for (let i = 0; i < 32768; i++) p.w16(RGB555_TABLE_ADDR + 2 * i, (hw((i >> 10) & 31) << 8) | (hw((i >> 5) & 31) << 4) | hw(i & 31));
  const hole = { flags: 0, par: 4, width: 2, height: 2, map: new Uint16Array(4), objects: [], cupGrid: [], markers: [], pins: Array.from({ length: 8 }, () => ({ x: 8, y: 8 })) };
  p.write(0x200000, serializeHole(hole as never, 0x200000));
  for (let c = 0; c < 4; c++) { p.w32(COURSE_DIRECTORY + 4 * c, 0x90000); }
  for (let h = 0; h < 19; h++) p.w32(0x90000 + 0x18 * h, 0x200000);
  for (let k = 0x10; k < 0x78; k++) p.w16(0x58e18 + 2 * k, SLOT << 8);
  p.write(PALETTE_BANK_ADDR + 2 * 64, encodePalette([{ r: 0, g: 0, b: 0 }, ...[16, 13, 10, 7, 4].map(v => ({ r: v, g: v, b: v - 3 }))]));
  [SLOT, 2, 0xffff].forEach((v, i) => p.w16(OVERHEAD_PALETTE_LIST_ADDR + 2 * i, v));
  return p;
}
const c1 = new Uint8Array(0x6400 * 64);

/** Left half snow, right half grey-blue rock. */
const picture = (() => {
  const img = createImage(16, 16);
  for (let i = 0; i < 256; i++) img.data.set((i & 15) < 8 ? [245, 248, 255, 255] : [60, 74, 104, 255], i * 4);
  return img;
})();
const crag: UserAsset = { id: 'user:crag', name: 'Crag', author: 't', licence: 'CC0-1.0', kind: 'terrain', behaviour: { kind: 'surface', surface: OOB },
  anchor: { x: 0, y: 0 }, dither: 'none', frames: [{ png: bytesToBase64(encodePng(picture)), durationFrames: 1 }] };
const at = (img: { data: ArrayLike<number> }, x: number) => [0, 1, 2].map(k => img.data[x * 4 + k]!);

function hole(n: number, theme: string, textured = true): Hole {
  const h = emptyHole(n, 4, 4); h.theme = theme;
  h.extra = { [CUSTOM_TERRAIN_KEY + 0]: 'user:crag' };
  if (textured) h.terrain[5] = customTerrainWord(0, OOB);
  return h;
}

describe('textures on recoloured ground', () => {
  const plan = (g?: TextureGround) => planCustomTerrain(rom(), c1, [crag], g ? { grounds: new Map([['user:crag', g]]) } : {});
  it('are matched to the palettes the export will load on those holes', () => {
    const p = rom(), snow = plan('snow').textures.get('user:crag')!, plain = plan().textures.get('user:crag')!;
    expect(snow.ground).toBe('snow'); expect(plain.ground).toBeUndefined();
    const s = previewCustomTerrain(p, snow);
    expect(Math.min(...at(s, 0))).toBeGreaterThan(220);                       // snow is white
    const [r, , b] = at(s, 12) as [number, number, number]; expect(b).toBeGreaterThan(r); expect(r).toBeLessThan(120);
    expect(Math.max(...at(previewCustomTerrain(p, plain), 0))).toBeLessThan(160); // the game's own colours have no white here
    const moon = previewCustomTerrain(p, plan('moonlit').textures.get('user:crag')!);
    expect(Math.max(...at(moon, 0))).toBeLessThan(at(s, 0)[2]!);
    expect(snow.error).toBeLessThan(plain.error);
  });
  it('used on several grounds: normal colours as before, and a warning', () => {
    const mixed = plan('mixed');
    expect(mixed.issues.find(i => i.code === 'terrain-ground')).toMatchObject({ level: 'warning', asset: 'user:crag' });
    expect(mixed.textures).toEqual(plan().textures);
    for (const g of ['snow', undefined] as const) expect(plan(g).issues.some(i => i.code === 'terrain-ground')).toBe(false);
  });
  it('the ground of a texture follows from the themes of the holes that really use it', () => {
    const grounds: Record<string, GroundKind | undefined> = { s: 'snow', m: 'moonlit' };
    const of = (...hs: Hole[]) => textureGrounds(hs, h => grounds[h.theme]).get('user:crag');
    expect(of(hole(1, 's'), hole(2, 's'), hole(3, 'grass', false))).toBe('snow');
    expect(of(hole(1, 's'), hole(2, 'm'))).toBe('mixed');
    expect(of(hole(1, 's'), hole(2, 'grass'))).toBe('mixed');
    expect(of(hole(1, 'grass'))).toBeUndefined();
    const t = newThemeAsset({ id: 'n', name: 'n', png: '', base: 0, ground: 'moonlit' }), assets = new Map([['user:n', t], ['user:crag', crag]]);
    expect(['user:n', 'user:crag', 'user:gone', 'game:theme/usa', null].map(r => themeGround(r, assets))).toEqual(['moonlit', undefined, undefined, undefined, undefined]);
  });
  it('the editor map shows the same colours', () => {
    const p = rom(), g = new RomGroundColours(p, new SpriteTiles(new Uint8Array(128), new Uint8Array(128)), new TerrainTileCache(p, new SpriteTiles(new Uint8Array(128), new Uint8Array(128))));
    g.setThemes(ref => ref === 'game:theme/usa' ? undefined : newThemeAsset({ id: 'x', name: 'x', png: '', base: 0, ...(ref === 'user:s' ? { ground: 'snow' as const } : ref === 'user:m' ? { ground: 'moonlit' as const } : {}) }));
    let holes = [hole(1, 'user:s')];
    g.setCourse(() => ({ holes }));
    const snow = g.texture('user:s', 'user:crag', crag, picture)!;
    expect(snow.data).toEqual(previewTextureColours(p, picture, OOB, 'none', undefined, 'snow')!.image.data);
    expect(g.texture('user:s', 'user:crag', crag, picture)).toBe(snow);       // cached
    expect(g.texture('game:theme/usa', 'user:crag', crag, picture)).toBeUndefined();
    holes = [...holes, hole(2, 'user:m')];                                     // now mixed: matched to grass, shown on snow
    expect(g.texture('user:s', 'user:crag', crag, picture)!.data).toEqual(previewTextureColours(p, picture, OOB, 'none', undefined, undefined, 'snow')!.image.data);
    g.enabled = false;
    expect(g.texture('user:s', 'user:crag', crag, picture)).toBeUndefined();
  });
});
