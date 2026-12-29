// A32 custom themes without a ROM: model, XML, panorama import, band quantiser, patch code (run on
// the project's 68000 interpreter), export on a synthetic program ROM, slot themes and the manager model.
import { describe, it, expect } from 'vitest';
import { Cpu68k, type Bus68k } from '../src/core/preview/cpu68k';
import { P1Image } from '../src/core/rom/p1';
import { FreeSpaceAllocator } from '../src/core/rom/alloc';
import { createImage } from '../src/core/gfx/image';
import { decodeSpriteTile } from '../src/core/gfx/sprite-tile';
import { encodePng, bytesToBase64 } from '../src/core/customassets/png-encode';
import { assetToXml, assetFromXml, packToXml, AssetXmlError } from '../src/core/xml/asset-xml';
import { COURSE_INDEX, HOLE_NUMBER } from '../src/core/patches/theme-hook';
import { BACKDROP_TABLE } from '../src/core/catalogue/themes';
import {
  fitPanorama, blendSeam, seamStep, prepareBand, renderBand, sunsetPanorama, nightPanorama, newThemeAsset, isThemeAsset,
  resolveThemeRef, themeToXml, themesFromXml, buildPickRoutine, buildSiteBytes, originalSiteBytes, checkBackdropSite,
  applyCustomThemes, encodeCellMap, BACKDROP_SITE, BACKDROP_SITE_SIZE, BAND_WIDTH, BAND_HEIGHT, BAND_TILES,
} from '../src/core/themes-custom';
import {
  groundSites, checkGroundSites, buildGroundCode, groundPalette, groundColour, otherColour, nightColour, rockColour, isSnowy, isGrass, perspectiveGround, overheadGround, cycleGround,
  GROUND_KINDS, CYCLE_LISTS, SHORE_LISTS, greensSites, teeSites, TEE_LIST, CLOSEUP_SITES, LIE_SCRIPTS, LIE_SCRIPT_SIZE, LIE_SCRIPT_COUNT,
  GREEN_SCRIPT, TREE_ALLOC_SITES, MOUND_SITE, CUP_SITE, ROCK_SITE, CANOPY_LOAD_SITE, CANOPY_BUILD_CALL, CANOPY_BUILD, HOLE_PICTURE_SITE, holePictureSiteBytes, houseSites,
} from '../src/core/themes-custom';
import { encodePalette } from '../src/core/customassets/objects';
import { readPaletteRequestList, OVERHEAD_PALETTE_LIST_ADDR, PERSPECTIVE_PALETTE_LIST_ADDR } from '../src/core/gfx/palette';
import { courseSlotTheme, sceneryCourseFor } from '../src/core/pipeline';
import { emptyCourse } from '../src/core/model/course';
import type { UserAsset } from '../src/core/model/asset';
import { AssetLibrary, MemoryKV, RomTileIndex, checkImageAgainstRom } from '../src/core/library';
import { listThemes, duplicateDraft, validateDraft, draftToAsset, themeFileName, defaultDraft } from '../src/themes-ui/model';
import { courseAssetRefs, remapCourseRefs } from '../src/ui/custom-assets';
import { bandWindow } from '../src/themes-ui/editor';

const png = (img = sunsetPanorama()) => bytesToBase64(encodePng(img));
const sunset = newThemeAsset({ id: 'sunset', name: 'Sunset', png: png(), base: 0 });
const night = newThemeAsset({ id: 'night', name: 'Night', png: png(nightPanorama()), base: 2, music: 3, palettes: 2 });

describe('theme assets and files', () => {
  it('asset XML keeps the theme behaviour', () => {
    const back = assetFromXml(assetToXml(night));
    expect(back.kind).toBe('backdrop');
    expect(back.behaviour).toEqual({ kind: 'theme', base: 2, music: 3, palettes: 2 });
    expect(isThemeAsset(back)).toBe(true);
    expect(() => assetFromXml(assetToXml(night).replace('base="2"', 'base="7"'))).toThrow(AssetXmlError);
    expect(() => assetFromXml(assetToXml(night).replace('palettes="2"', 'palettes="5"'))).toThrow(AssetXmlError);
  });
  it('.ntmtheme.xml round trip; packs and bare assets are accepted; hostile files refused', () => {
    const xml = themeToXml(sunset);
    expect(xml).toContain('<ntmTheme');
    expect(themesFromXml(xml)).toEqual([sunset]);
    const pack = packToXml({ formatVersion: 1, id: 'p', name: 'P', version: '1', author: '', licence: '', description: '', assets: [sunset, night] });
    expect(themesFromXml(pack).map(t => t.id)).toEqual(['sunset', 'night']);
    expect(themesFromXml(assetToXml(night))[0]!.id).toBe('night');
    expect(() => themesFromXml('<!DOCTYPE x><ntmTheme/>')).toThrow();
    expect(() => themesFromXml(xml.replace('formatVersion="1"', 'formatVersion="9"'))).toThrow(/newer/);
    const obj: UserAsset = { ...sunset, kind: 'object', behaviour: { kind: 'obstacle', gameType: 4 } };
    expect(() => themesFromXml(assetToXml(obj))).toThrow(/no custom theme/);
  });
  it('resolves hole theme refs', () => {
    const m = new Map([['user:night', night]]);
    expect(resolveThemeRef('game:theme/japan', m, 0)).toEqual({ base: 2, music: 2 });
    expect(resolveThemeRef('user:night', m, 0)).toEqual({ base: 2, music: 3, custom: 'user:night' });
    expect(resolveThemeRef('user:gone', m, 1)).toEqual({ base: 1, music: 1 });
  });
});

describe('panorama import', () => {
  it('fits any picture to an opaque, seamless 512x96 band', () => {
    const src = createImage(300, 200);
    for (let i = 0; i < 300 * 200; i++) { src.data[i * 4] = (i % 300); src.data[i * 4 + 1] = 100; src.data[i * 4 + 2] = 50; src.data[i * 4 + 3] = i % 7 ? 255 : 0; }
    for (const fit of ['stretch', 'crop', 'repeat'] as const) {
      const b = fitPanorama(src, { fit });
      expect([b.width, b.height]).toEqual([BAND_WIDTH, BAND_HEIGHT]);
      for (let i = 3; i < b.data.length; i += 4) expect(b.data[i]).toBe(255);
    }
    // a horizontal ramp has a hard wrap seam; blending removes it
    const ramp = createImage(BAND_WIDTH, BAND_HEIGHT);
    for (let y = 0; y < BAND_HEIGHT; y++) for (let x = 0; x < BAND_WIDTH; x++) { const o = (y * BAND_WIDTH + x) * 4; ramp.data[o] = x / 2; ramp.data[o + 3] = 255; }
    expect(seamStep(ramp)).toBeGreaterThan(80);
    expect(seamStep(blendSeam(ramp, 32))).toBeLessThan(2);
    // 'auto' leaves pictures that already wrap alone and blends the others
    expect(fitPanorama(sunsetPanorama()).data).toEqual(sunsetPanorama().data);
    expect(seamStep(fitPanorama(ramp))).toBeLessThan(seamStep(ramp) / 4);
  });
  it('the band window wraps', () => {
    const w = bandWindow(sunsetPanorama(), BAND_WIDTH - 10, 320);
    expect(w.width).toBe(320);
    const s = sunsetPanorama();
    expect(Array.from(w.data.slice(10 * 4, 10 * 4 + 4))).toEqual(Array.from(s.data.slice(0, 4)));
  });
});

describe('band quantiser', () => {
  it('fits up to n palettes of 15 colours and never uses index 0', () => {
    for (const n of [1, 2, 4]) {
      const b = prepareBand(sunsetPanorama(), { palettes: n });
      expect(b.tiles.length).toBe(BAND_TILES);
      expect(b.palettes.length).toBe(n);
      expect(new Set(b.tilePalette).size).toBeLessThanOrEqual(n);
      for (const t of b.tiles) for (const v of t) { expect(v).toBeGreaterThan(0); expect(v).toBeLessThan(16); }
      expect(b.distinctTiles).toBeLessThanOrEqual(BAND_TILES);
    }
    const four = prepareBand(sunsetPanorama(), { palettes: 4 }), one = prepareBand(sunsetPanorama(), { palettes: 1 });
    expect(four.error).toBeLessThan(one.error);
    expect(prepareBand(sunsetPanorama(), { palettes: 4 })).toEqual(four);   // deterministic
    const r = renderBand(four);
    expect([r.width, r.height]).toEqual([BAND_WIDTH, BAND_HEIGHT]);
    expect(() => prepareBand(createImage(10, 10))).toThrow();
  });
});

class FlatBus implements Bus68k {
  m = new Map<number, number>();
  r8(a: number) { return this.m.get(a) ?? 0; }
  r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); }
  w8(a: number, v: number) { this.m.set(a, v & 0xff); }
  w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); }
  put(a: number, b: Uint8Array) { b.forEach((v, i) => this.w8(a + i, v)); }
}

describe('backdrop patch code', () => {
  it('the site keeps its size and entry; the pick routine selects the entry by slot and hole', () => {
    const PICK = 0x1000, TABLE = 0x2000, ENTRIES = 0x3000;
    const site = buildSiteBytes(PICK);
    expect(site.length).toBe(BACKDROP_SITE_SIZE);
    expect(originalSiteBytes().length).toBe(BACKDROP_SITE_SIZE);
    for (const [slot, hole, entry] of [[0, 1, 0], [2, 7, 5], [3, 18, 4], [1, 31, 1]] as const) {
      const bus = new FlatBus();
      bus.put(PICK, buildPickRoutine(PICK, TABLE, ENTRIES));
      const table = new Uint8Array(128); for (let s = 0; s < 4; s++) table.fill(s, s * 32, s * 32 + 32);
      table[2 * 32 + 7] = 5; table[3 * 32 + 18] = 4;
      bus.put(TABLE, table);
      for (let e = 0; e < 6; e++) { bus.w16(ENTRIES + 8 * e, 0x0023); bus.w16(ENTRIES + 8 * e + 2, 0x1000 + e); bus.w16(ENTRIES + 8 * e + 4, 0x0006); bus.w16(ENTRIES + 8 * e + 6, 0x2000 + e); }
      bus.put(BACKDROP_SITE, site);
      bus.w16(COURSE_INDEX, slot); bus.w16(HOLE_NUMBER, hole);
      const cpu = new Cpu68k(bus);
      cpu.a[7] = 0x8000; cpu.pc = BACKDROP_SITE; cpu.d[3] = 0x1234;
      cpu.hook = pc => pc === BACKDROP_SITE + BACKDROP_SITE_SIZE;
      cpu.run(1000);
      expect(cpu.pc).toBe(BACKDROP_SITE + BACKDROP_SITE_SIZE);
      expect(cpu.a[0]! >>> 0).toBe(0x00231000 + entry);                 // cell map
      expect(cpu.a[7]).toBe(0x8000 - 4);                                // palette list kept on the stack
      expect(cpu.r32(cpu.a[7]!)).toBe(0x00062000 + entry);
      expect(cpu.d[3]).toBe(0x1234);                                    // preserved
    }
  });
});

/** A program ROM with only what the patch checks: the original band routine start and the band table. */
function synthP1(): P1Image {
  const p = P1Image.fromFile(new Uint8Array(0x200000));
  p.write(BACKDROP_SITE, originalSiteBytes());
  for (let c = 0; c < 4; c++) { p.w32(BACKDROP_TABLE + 8 * c, 0x200000 + 0x300 * c); p.w32(BACKDROP_TABLE + 8 * c + 4, 0x61300 + 16 * c); }
  return p;
}

describe('export on a synthetic ROM', () => {
  it('writes tiles, cell map, palettes, list, tables and the site', () => {
    const base = synthP1(), image = synthP1();
    expect(() => checkBackdropSite(base)).not.toThrow();
    const c1 = new Uint8Array(0x2000 * 64), c2 = new Uint8Array(0x2000 * 64);
    const pool = new FreeSpaceAllocator([{ start: 0xc0000, end: 0xd0000 }]);
    const visual = new Uint8Array(128); for (let s = 0; s < 4; s++) visual.fill(s, s * 32, s * 32 + 32);
    const custom = new Map([[0 * 32 + 1, 'user:sunset'], [0 * 32 + 2, 'user:night'], [2 * 32 + 5, 'user:sunset']]);
    const r = applyCustomThemes(base, image, c1, c2, visual, custom, new Map([['user:sunset', sunset], ['user:night', night]]), pool);
    expect(r.issues).toEqual([]);
    expect(r.patched).toBe(true);
    expect(r.themes.map(t => [t.ref, t.entry, t.palettes])).toEqual([['user:night', 4, 2], ['user:sunset', 5, 4]]);
    expect(image.slice(BACKDROP_SITE, 6)[0]).toBe(0x4e);
    // the map of the sunset theme decodes back to the prepared tiles with their palette slots
    const t = r.themes.find(x => x.ref === 'user:sunset')!;
    const want = prepareBand(sunsetPanorama(), { palettes: 4 });
    const px = new Uint8Array(256);
    for (let i = 0; i < BAND_TILES; i++) {
      const w = image.u16(t.map + 4 * i), at = image.u16(t.map + 4 * i + 2);
      expect(at >> 8).toBe(0x28 + want.tilePalette[i]!);
      decodeSpriteTile(c1, c2, w | (((at >> 4) & 15) << 16), px);
      expect(Array.from(px)).toEqual(Array.from(want.tiles[i]!));
    }
    // palette list: slots 0x28.., banks reaching the palettes, 0xFFFF end
    expect(image.u16(t.paletteList)).toBe(0x28);
    expect(image.u16(t.paletteList + 16)).toBe(0xffff);
    const bank0 = image.u16(t.paletteList + 2);
    expect(image.u8(0xad730 + bank0 * 64 + 4)).toBe(want.palettes[0]![1]!.r);
    // unchanged when no hole uses a custom theme
    const none = applyCustomThemes(base, synthP1(), c1, c2, visual, new Map(), new Map(), pool);
    expect(none.patched).toBe(false);
    // missing assets and foreign sites are errors
    expect(applyCustomThemes(base, synthP1(), c1, c2, visual, new Map([[1, 'user:x']]), new Map(), pool).issues[0]!.code).toBe('theme-custom-missing');
    const odd = synthP1(); odd.w16(BACKDROP_SITE, 0x4e71);
    expect(applyCustomThemes(odd, synthP1(), c1, c2, visual, custom, new Map(), pool).issues[0]!.code).toBe('theme-custom-site');
  });
  it('encodes high tile bits into the attribute', () => {
    const map = encodeCellMap(Array(BAND_TILES).fill(0x1abcd), Array(BAND_TILES).fill(3));
    expect([map[0], map[1], map[2], map[3]]).toEqual([0xab, 0xcd, 0x2b, 0x10]);
  });
});

describe('slot themes with custom refs', () => {
  it('base course for the scenery, custom band per hole, theme music when the course follows the scenery', () => {
    const c = emptyCourse('2026-12-23T00:00:00.000Z');
    c.holes.forEach((h, i) => { h.theme = i === 0 ? 'user:night' : i === 1 ? 'user:sunset' : 'game:theme/usa'; });
    const assets = new Map([['user:night', night], ['user:sunset', sunset]]);
    const t = courseSlotTheme(c, 0, assets)!;
    expect(t.visual).toEqual([2, ...Array(17).fill(0)]);
    expect(t.backdrop).toEqual(['user:night', 'user:sunset', ...Array(16).fill(null)]);
    expect(t.music).toBeUndefined();
    c.themes = { music: 'holes' };
    expect(courseSlotTheme(c, 0, assets)!.music).toEqual([3, ...Array(17).fill(0)]);
    c.holes.forEach(h => { h.theme = 'user:night'; });
    expect(sceneryCourseFor(c, 0, assets)).toBe(2);
  });
});

describe('game-graphics guard and skies', () => {
  it('plain gradient stripes are not taken for game graphics; real patterns still are', () => {
    const rowGrad = new Uint8Array(256), colGrad = new Uint8Array(256), pattern = new Uint8Array(256);
    for (let i = 0; i < 256; i++) { rowGrad[i] = 1 + (i >> 4) % 15; colGrad[i] = 1 + (i & 15) % 15; pattern[i] = 1 + ((i * 7 + (i >> 4) * 2) % 5); }
    const idx = RomTileIndex.fromPatterns([rowGrad, colGrad, pattern]);
    expect(idx.tiles).toBe(1);
    const img = createImage(32, 32);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const o = (y * 32 + x) * 4, v = 1 + (((y & 15) * 16 + (x & 15)) * 7 + (y & 15) * 2) % 5;
      img.data[o] = v * 40; img.data[o + 1] = 10; img.data[o + 2] = 10; img.data[o + 3] = 255;
    }
    expect(checkImageAgainstRom(img, idx).ok).toBe(false);
    const sky = createImage(64, 32);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 64; x++) { const o = (y * 64 + x) * 4; sky.data[o] = 8 * y; sky.data[o + 1] = 100; sky.data[o + 2] = 200; sky.data[o + 3] = 255; }
    expect(checkImageAgainstRom(sky, RomTileIndex.fromPatterns([rowGrad])).ok).toBe(true);
  });
});

describe('ground colours', () => {
  const G = { r: 0, g: 12, b: 2 }, DARK = { r: 0, g: 5, b: 1 }, WATER = { r: 2, g: 10, b: 24 }, SAND = { r: 26, g: 22, b: 14 }, MARK = { r: 0, g: 31, b: 1 };
  const pal = [{ r: 0, g: 0, b: 0 }, G, DARK, WATER, SAND, MARK, ...Array.from({ length: 10 }, () => ({ r: 1, g: 1, b: 1 }))];
  const snowy = newThemeAsset({ id: 'snowy', name: 'Snowy', png: png(), base: 0, ground: 'snow' });
  const list = (p: P1Image, at: number, pairs: number[][]) => { pairs.flat().forEach((v, i) => p.w16(at + 2 * i, v)); p.w16(at + 4 * pairs.length, 0xffff); };
  /** Our own palette in bank 2, asked for by made-up lists; the patch sites as our assembler encodes them. */
  function groundRom(): P1Image {
    const p = synthP1();
    for (const s of [...groundSites(), ...greensSites(), ...teeSites(), ...houseSites()]) p.write(s.addr, s.original);
    list(p, 0x5925a, [[0x1a, 2]]);
    list(p, TEE_LIST, [[0x18, 2]]);
    for (const { addr, target } of Object.values(CLOSEUP_SITES)) { p.w16(addr, 0x4eb9); p.w32(addr + 2, target); }
    for (let k = 0; k < LIE_SCRIPT_COUNT; k++) p.w16(LIE_SCRIPTS + k * LIE_SCRIPT_SIZE, 0x0100);
    p.w16(GREEN_SCRIPT, 0x0100);
    for (const [at, to] of [...[...TREE_ALLOC_SITES, MOUND_SITE, CUP_SITE, ROCK_SITE].map(s => [s, 0xb9a22] as const), [CANOPY_LOAD_SITE, 0xb9bde] as const, [CANOPY_BUILD_CALL, CANOPY_BUILD] as const]) { p.w16(at, 0x4eb9); p.w32(at + 2, to); }
    p.write(HOLE_PICTURE_SITE, holePictureSiteBytes());
    p.write(0xad730 + 2 * 64, encodePalette(pal));
    p.write(0xad730 + 0x26 * 64, encodePalette(pal));
    list(p, PERSPECTIVE_PALETTE_LIST_ADDR, [[0x10, 2], [0x17, 2], [0x18, 3], [0x28, 0]]);
    list(p, OVERHEAD_PALETTE_LIST_ADDR, [[0x11, 2], [0x1a, 2], [0x24, 3]]);
    for (let i = 0; i < 4; i++) list(p, SHORE_LISTS + 6 * i, [[0xff, 0x10 + i]]);
    [0x11, 2, 0xffff, 0x13, 3, 0xffff, 0xffff].forEach((v, i) => p.w16(CYCLE_LISTS + 2 * i, v));
    return p;
  }

  it('replaces grass shades only, light to dark in order', () => {
    expect([G, DARK, WATER, SAND, MARK].map(isGrass)).toEqual([true, true, false, false, false]);
    for (const k of GROUND_KINDS) {
      const out = groundPalette(k, pal)!;
      expect(out.slice(3)).toEqual(pal.slice(3).map(c => otherColour(k, c)));
      const sum = (c: { r: number; g: number; b: number }) => c.r + c.g + c.b;
      expect(sum(out[1]!)).toBeGreaterThan(sum(out[2]!));
      for (let g = 0; g < 32; g++) for (const v of Object.values(groundColour(k, { r: 0, g, b: 0 }))) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(31); }
    }
    expect(groundPalette('snow', pal.map(() => WATER))).toBeUndefined();
  });
  it('moonlit snow is a darker, bluer snow; sand, water and paths are dimmed but keep their order', () => {
    const sum = (c: { r: number; g: number; b: number }) => c.r + c.g + c.b;
    for (let g = 4; g < 28; g++) {
      const moon = groundColour('moonlit', { r: 0, g, b: 0 }), day = groundColour('snow', { r: 0, g, b: 0 });
      expect(sum(moon)).toBeLessThan(sum(day) - 10); expect(moon.b).toBeGreaterThan(moon.r);
      expect(3 * 31 - sum(moon)).toBeGreaterThanOrEqual(20);                // a white ball stands out on all of it
    }
    expect(sum(nightColour(SAND))).toBeLessThan(sum(SAND)); expect(nightColour(SAND).r).toBeGreaterThan(nightColour(SAND).b);
    expect(sum(nightColour(SAND))).toBeGreaterThan(sum(nightColour(WATER)));
    expect(otherColour('moonlit', MARK)).toEqual(MARK);
    for (const k of ['snow', 'desert', 'dry'] as const) expect(otherColour(k, SAND)).toEqual(SAND);
    expect(GROUND_KINDS.filter(isSnowy)).toEqual(['snow', 'moonlit']);
    expect(perspectiveGround(groundRom(), 'moonlit').map(g => g.slot)).toEqual([0x10, 0x17]);
    expect(assetFromXml(assetToXml({ ...snowy, behaviour: { kind: 'theme', base: 0, ground: 'moonlit' } })).behaviour).toEqual({ kind: 'theme', base: 0, ground: 'moonlit' });
  });
  it('rock on the map gets snow on snowy grounds only', () => {
    const LIGHT = { r: 16, g: 16, b: 11 }, DEEP = { r: 5, g: 5, b: 2 };
    expect(rockColour('desert', LIGHT)).toEqual(LIGHT);
    expect(Math.min(...Object.values(rockColour('snow', LIGHT)))).toBeGreaterThanOrEqual(29);
    const d = rockColour('snow', DEEP); expect(d.b).toBeGreaterThan(d.r);
    expect(rockColour('snow', WATER)).toEqual(WATER);
    expect(rockColour('moonlit', LIGHT)).toEqual(nightColour(rockColour('snow', LIGHT)));
    const p = groundRom(); p.write(0xad730 + 4 * 64, encodePalette([{ r: 0, g: 0, b: 0 }, G, LIGHT]));
    list(p, OVERHEAD_PALETTE_LIST_ADDR, [[0x12, 4], [0x35, 4]]);
    expect(overheadGround(p, 'snow').map(g => g.palette[2])).toEqual([LIGHT, rockColour('snow', LIGHT)]);
  });
  it('leaves water and putting-green slots alone', () => {
    const p = groundRom();
    expect(perspectiveGround(p, 'snow').map(g => g.slot)).toEqual([0x10]);
    expect(overheadGround(p, 'snow').map(g => g.slot)).toEqual([0x11]);
    // 0x19 / 0x1A draw cliffs and waterfalls: holes with a cliff load their own palettes there
    list(p, PERSPECTIVE_PALETTE_LIST_ADDR, [[0x19, 2], [0x1a, 2], [0x26, 2]]);
    expect(perspectiveGround(p, 'snow').map(g => g.slot)).toEqual([0x26]);
    expect(cycleGround(p, 'snow').map(g => g.offset)).toEqual([2]);
  });
  it('XML and drafts keep the ground; themes without one are written as before; unknown grounds read as grass', () => {
    expect(assetFromXml(assetToXml(snowy)).behaviour).toEqual({ kind: 'theme', base: 0, ground: 'snow' });
    expect(assetToXml(sunset)).not.toContain('ground');
    expect(assetFromXml(assetToXml(snowy).replace('ground="snow"', 'ground="lava"')).behaviour).toEqual({ kind: 'theme', base: 0 });
    expect(draftToAsset({ ...defaultDraft(), ground: 'desert' }, png(), 'x').behaviour).toMatchObject({ ground: 'desert' });
  });
  it('the routines pick lists and the strip palette by slot and hole', () => {
    const CODE = 0x1000, TABLE = 0x2000, LISTS = 0x2100, BANKS = 0x2200, CYCLES = 0x2300;
    const { bytes, hooks } = buildGroundCode(CODE, TABLE, LISTS, BANKS, CYCLES);
    const run = (entry: number, slot: number, hole: number, stop: number, a0 = 0) => {
      const bus = new FlatBus(); bus.put(CODE, bytes);
      bus.w8(TABLE + 2 * 32 + 7, 1);
      [[LISTS, 0x3000, 0x3100], [BANKS, 0x26, 0x4321], [CYCLES, 0, 0x100]].forEach(([at, x, y]) => { bus.w16(at! + 2, x!); bus.w16(at! + 6, y!); });
      bus.w16(0xb9bde, 0x4e75);                                         // the loader: rts
      bus.w16(COURSE_INDEX, slot); bus.w16(HOLE_NUMBER, hole);
      const cpu = new Cpu68k(bus); cpu.a[7] = 0x8000; cpu.a[0] = a0; cpu.d[2] = 0x55; cpu.pc = entry;
      let loads: number[] = [], done = false;
      cpu.hook = pc => { if (pc === 0xb9bde) loads.push(cpu.a[0]! >>> 0); done = pc === stop && (stop !== 0xb9bde || cpu.a[7] === 0x8000); return done; };
      cpu.run(1000);
      expect(done).toBe(true);
      return { cpu, loads };
    };
    expect(run(hooks.overhead, 2, 7, 0xb9bde).loads).toEqual([OVERHEAD_PALETTE_LIST_ADDR, 0x3100]);
    expect(run(hooks.overhead, 2, 8, 0xb9bde).loads).toEqual([OVERHEAD_PALETTE_LIST_ADDR, 0x3000]);
    expect(run(hooks.cycle, 2, 7, 0xb9bde, 0x7a45c).loads).toEqual([0x7a55c]);
    expect(run(hooks.cycle, 1, 7, 0xb9bde, 0x7a45c).loads).toEqual([0x7a45c]);
    for (const [hole, bank] of [[7, 0x4321], [1, 0x26]] as const) {
      const { cpu } = run(hooks.strip, 2, hole, 0xb9a22, 0x1234);
      expect([cpu.d[1], cpu.d[2], cpu.a[0], cpu.a[7]]).toEqual([bank, 0x55, 0x1234, 0x8000]);
    }
  });
  it('export: ground palettes, lists and sites; nothing extra for themes without a ground', () => {
    const c1 = new Uint8Array(0x2000 * 64), c2 = new Uint8Array(0x2000 * 64), visual = new Uint8Array(128);
    const pool = () => new FreeSpaceAllocator([{ start: 0xc0000, end: 0xd0000 }]);
    const assets = new Map([['user:sunset', sunset], ['user:snowy', snowy]]);
    const base = groundRom(), image = groundRom();
    const r = applyCustomThemes(base, image, c1, c2, visual, new Map([[1, 'user:sunset'], [2, 'user:snowy']]), assets, pool());
    expect(r.issues).toEqual([]);
    expect(r.grounds).toEqual(['snow']);
    const slots = (ref: string) => readPaletteRequestList(image, r.themes.find(t => t.ref === ref)!.paletteList).map(x => x.slot);
    expect(slots('user:sunset')).toEqual([0x28, 0x29, 0x2a, 0x2b]);
    expect(slots('user:snowy')).toEqual([0x28, 0x29, 0x2a, 0x2b, 0x10]);
    for (const s of groundSites()) expect(Array.from(image.slice(s.addr, s.original.length))).not.toEqual(Array.from(s.original));
    const plain = groundRom();
    expect(applyCustomThemes(base, plain, c1, c2, visual, new Map([[1, 'user:sunset']]), assets, pool()).grounds).toEqual([]);
    expect(() => checkGroundSites(plain)).not.toThrow();
    const odd = groundRom(); odd.w16(groundSites()[0]!.addr, 0x4e71);
    expect(applyCustomThemes(odd, groundRom(), c1, c2, visual, new Map([[2, 'user:snowy']]), assets, pool()).issues[0]!.code).toBe('theme-ground-site');
  });
});

describe('theme manager model', () => {
  it('lists game themes then custom themes; duplicates copy settings only', async () => {
    const lib = new AssetLibrary(new MemoryKV());
    await lib.load();
    await lib.save(night);
    const game = [{ ref: 'game:theme/japan', name: 'Japan' }, { ref: 'game:theme/usa', name: 'USA' }];
    const list = listThemes(lib, game);
    expect(list.map(e => e.ref)).toEqual(['game:theme/usa', 'game:theme/japan', 'user:night']);
    expect(list[2]).toMatchObject({ source: 'custom', base: 2, music: 3, id: 'night' });
    const d = duplicateDraft(list[1]!);
    expect(d).toMatchObject({ base: 2, name: 'Copy of Japan' });
    expect(Object.keys(d)).not.toContain('png');
    expect(validateDraft(d, false)).toContain('Load a picture for the sky and horizon (or start from a sample).');
    expect(validateDraft({ ...defaultDraft(), name: ' ' }, true)).toEqual(['Give the theme a name.']);
    const a = draftToAsset({ ...d, name: 'Lake' }, png(), 'lake');
    expect(a.behaviour).toEqual({ kind: 'theme', base: 2, palettes: 4 });
    expect(themeFileName('Lake at dusk!')).toBe('lake-at-dusk.ntmtheme.xml');
  });
  it('custom hole themes are course assets (embedded, remapped on import)', () => {
    const c = emptyCourse('2026-12-23T00:00:00.000Z');
    c.holes[3]!.theme = 'user:night';
    expect([...courseAssetRefs(c)]).toEqual(['user:night']);
    remapCourseRefs(c, { 'user:night': 'user:night-2' });
    expect(c.holes[3]!.theme).toBe('user:night-2');
  });
});
