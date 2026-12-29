// Full-screen scene pictures: quantiser, cell maps, patch routines (run on the project's 68000 interpreter),
// export on a synthetic program ROM, reclaimed tiles, object scale fallback, course file and undo. No game data.
import { describe, it, expect } from 'vitest';
import { Cpu68k, type Bus68k } from '../src/core/preview/cpu68k';
import { P1Image } from '../src/core/rom/p1';
import { FreeSpaceAllocator } from '../src/core/rom/alloc';
import { createImage, type RgbaImage } from '../src/core/gfx/image';
import { SpriteTiles } from '../src/core/gfx/sprite-tile';
import { TilePool } from '../src/core/artgen/frame-build';
import { bytesToBase64, encodePng } from '../src/core/customassets/png-encode';
import { OUTPUT_LEVELS } from '../src/core/gfx/neocolor';
import { prepareTilePicture, renderTilePicture } from '../src/core/customassets/tile-picture';
import { TERRAIN_TILE_RANGE, type TileRefIndex } from '../src/core/identity/tiles';
import { COURSE_INTRO_RECORDS, COURSE_INTRO_STRIDE, SCENERY_MAPS, SCENERY_PALETTES } from '../src/core/identity/tables';
import { originalWords, PICTURE_SITE, installedPictureHook } from '../src/core/patches/australia-picture';
import { BACKDROP_TABLE } from '../src/core/catalogue/themes';
import { COURSE_INDEX } from '../src/core/patches/theme-hook';
import { firstThatFits, OBJECT_SCALES, type ExportIssue } from '../src/core/export/plan';
import { emptyCourse } from '../src/core/model/course';
import type { UserAsset } from '../src/core/model/asset';
import { courseToXml, courseFromXml } from '../src/core/xml/course-xml';
import { overrideCommand, resetCommand } from '../src/ui/artwork-override';
import { artworkOverrides } from '../src/ui/export-integration';
import { pictureLabel } from '../src/ui/artwork-preview';
import {
  applyScenes, buildClubCode, buildReactionCode, CELL_MAP_REGION, checkSceneSites, CLUB_ACTORS_SITE, CLUB_AFTER_ACTORS, CLUB_AFTER_BAND, CLUB_MAPS, CLUB_SITE,
  encodeSceneMap, isSceneKey, LIST_LOADER, MAX_SCENE_PALETTES, originalMaps, prepareScenes, REACTION_MAPS, REACTION_SITE, reclaimPictures, renderScene,
  SCENE_KEYS, SCENE_PALETTE_BASE, SCENE_SIZES, sceneSites, SPAWN_CHILD, type SceneKey,
} from '../src/core/scenes';

function colourful(w: number, h: number, seed = 1): RgbaImage {
  const i = createImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) i.data.set([(x * 255 / w) | 0, (y * 255 / h) | 0, ((x + y * seed) * 2) & 255, 255], (y * w + x) * 4);
  return i;
}
const asset = (img: RgbaImage, id = 'p'): UserAsset => ({ id, name: id, author: '', licence: 'CC0-1.0', kind: 'artwork', behaviour: { kind: 'picture' }, anchor: { x: 0, y: 0 }, dither: 'none', frames: [{ png: bytesToBase64(encodePng(img)), durationFrames: 1 }] });

describe('tile picture quantiser', () => {
  it('takes any size of whole tiles and keeps to its palettes', () => {
    for (const [w, h, n] of [[320, 224, 16], [320, 112, 16], [16, 16, 16], [48, 32, 3]] as const) {
      const p = prepareTilePicture(colourful(w, h), { palettes: n });
      expect([p.columns, p.rows, p.tiles.length]).toEqual([w / 16, h / 16, w * h / 256]);
      expect(p.palettes.length).toBe(Math.min(n, w * h / 256));
      expect(p.palettes.every(q => q.length === 16)).toBe(true);
      expect(Math.max(...p.tilePalette)).toBeLessThan(p.palettes.length);
      expect(p.tiles.every(t => t.every(v => v >= 1 && v <= 15))).toBe(true);
    }
    expect(() => prepareTilePicture(createImage(20, 16), { palettes: 4 })).toThrow(/16x16/);    expect(() => prepareTilePicture(createImage(0, 0), { palettes: 4 })).toThrow();
  });
  it('more palettes give a closer picture, and the result is repeatable', () => {
    const img = colourful(320, 224), one = prepareTilePicture(img, { palettes: 1 }), many = prepareTilePicture(img, { palettes: 16 });
    expect(many.error).toBeLessThan(one.error / 2);
    expect(prepareTilePicture(img, { palettes: 16 })).toEqual(many);
    expect(renderTilePicture(many).width).toBe(320);
  });
  it('refine keeps smooth ground the right shade next to colourful objects', () => {
    const img = createImage(320, 224), ground = new Set<number>();
    for (let y = 0; y < 224; y++) for (let x = 0; x < 320; x++) {
      const object = (x + 8) % 40 < 14 && (y + 6) % 44 < 20, k = Math.floor(x / 40) + Math.floor(y / 44) * 8, i = y * 320 + x;
      if (!object) ground.add(i);
      img.data.set(object ? [(k * 61 + (x >> 2) * 24) & 255, (k * 97 + (y >> 2) * 20) & 255, (k * 143) & 255, 255] : [96 + y / 8, 124 + y / 8, 196 + y / 10, 255], i * 4);
    }
    // how far the ground's colour is off in each tile with enough of it, as the console's video output shows it
    const off = (refine: boolean) => {
      const p = prepareTilePicture(img, { palettes: 16, refine }), tiles = new Map<number, number[]>();
      for (const i of ground) {
        const x = i % 320, y = Math.floor(i / 320), t = (x >> 4) * p.rows + (y >> 4), c = p.palettes[p.tilePalette[t]!]![p.tiles[t]![(y & 15) * 16 + (x & 15)]!]!;
        const s = tiles.get(t) ?? [0, 0, 0, 0]; tiles.set(t, s); s[3]!++;
        [c.r, c.g, c.b].forEach((v, k) => { s[k]! += OUTPUT_LEVELS[v]! - img.data[i * 4 + k]!; });
      }
      const shift = [...tiles.values()].filter(s => s[3]! >= 64).map(s => (Math.abs(s[0]!) + Math.abs(s[1]!) + Math.abs(s[2]!)) / s[3]!);
      return shift.reduce((a, b) => a + b) / shift.length;
    };
    expect(off(true)).toBeLessThan(off(false) * 0.6);
  });
  it('counts equal tiles once', () => expect(prepareTilePicture(createImage(320, 224, [8, 16, 24]), { palettes: 16 }).distinctTiles).toBe(1));
});

describe('scene cell map', () => {
  it('mirrors a border row above and below and the columns past the picture', () => {
    const m = encodeSceneMap([0x12345, 2, 3, 4], [0, 1, 2, 3], 2, true, 3), word = (c: number, r: number) => [(m[(c * 4 + r) * 4]! << 8) | m[(c * 4 + r) * 4 + 1]!, (m[(c * 4 + r) * 4 + 2]! << 8) | m[(c * 4 + r) * 4 + 3]!];
    const at = (p: number, hi = 0, flip = 0) => ((SCENE_PALETTE_BASE + p) << 8) | (hi << 4) | flip;
    expect(m.length).toBe(3 * 4 * 4);
    expect([word(0, 0), word(0, 1), word(0, 2), word(0, 3)]).toEqual([[0x2345, at(0, 1, 2)], [0x2345, at(0, 1)], [2, at(1)], [2, at(1, 0, 2)]]);
    expect([word(2, 0), word(2, 1)]).toEqual([[3, at(2, 0, 3)], [3, at(2, 0, 1)]]);
    expect(encodeSceneMap([1, 2], [0, 0], 2, false).length).toBe(8);
  });
});

class FlatBus implements Bus68k {
  m = new Map<number, number>();
  r8(a: number) { return this.m.get(a) ?? 0; }
  r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); }
  w8(a: number, v: number) { this.m.set(a, v & 0xff); }
  w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); }
  w32(a: number, v: number) { this.w16(a, v >>> 16); this.w16(a + 2, v & 0xffff); }
  put(a: number, b: Uint8Array) { b.forEach((v, i) => this.w8(a + i, v)); }
}

describe('scene patches', () => {
  const TABLE = 0x2000, BACK = 0x7000, CALLER = 0x7100, COLS = 0xd142, BLIT = 0xd1ee, PLACE = 0xd3ec, DRAW = 0xd2ce, RANDOM = 0x568c2;
  /** Slot 2 has a picture (list 0x3000, map 0x4000); the routine is entered as if called from the site at BACK. */
  function run(code: Uint8Array, entry: number, slot: number) {
    const bus = new FlatBus(); bus.put(0x1000, code);
    bus.w32(TABLE + 16, 0x3000); bus.w32(TABLE + 20, 0x4000); bus.w16(COURSE_INDEX, slot);
    const stubs = [LIST_LOADER, SPAWN_CHILD, COLS, BLIT, PLACE, DRAW, RANDOM], ends = [BACK, CALLER, CLUB_AFTER_BAND, CLUB_AFTER_ACTORS];
    for (const a of stubs) bus.w16(a, 0x4e75);
    for (const a of ends) bus.w16(a, 0x4e71);
    bus.w32(0x8000, BACK); bus.w32(0x8004, CALLER);
    const cpu = new Cpu68k(bus); cpu.a[7] = 0x8000; cpu.pc = entry;
    const calls: { pc: number; a0: number; a1: number; d: number[] }[] = []; let end = 0;
    cpu.hook = pc => {
      if (stubs.includes(pc)) { calls.push({ pc, a0: cpu.a[0]! >>> 0, a1: cpu.a[1]! >>> 0, d: [...cpu.d].map(v => v >>> 0) }); if (pc === COLS) { cpu.d[0] = 0x40; cpu.d[1] = 0x53; } else if (pc === LIST_LOADER || pc === BLIT) { cpu.a[0] = 0; cpu.d.fill(0x55); } }
      if (ends.includes(pc)) { end = pc; return true; }
      return false;
    };
    cpu.run(3000);
    return { cpu, calls, end };
  }
  const club = buildClubCode(0x1000, TABLE);
  it('ranking screen: a slot with a picture draws 20 x 7 cells and goes on after the band', () => {
    const r = run(club.bytes, club.hooks.club, 2);
    expect(r.calls.map(c => c.pc)).toEqual([LIST_LOADER, COLS, BLIT, PLACE]);
    expect(r.calls[0]!.a0).toBe(0x3000); expect(r.calls[2]!.a0).toBe(0x4000);
    expect(r.calls[2]!.d.slice(0, 5).map(v => v & 0xffff)).toEqual([0x40, 0, 0, 7, 20]);
    expect(r.calls[2]!.d[4]).toBe(0x70014); expect(r.calls[2]!.d.slice(5, 7).map(v => v & 0xffff)).toEqual([0x40, 0x53]);
    expect(r.calls[3]!.d.slice(0, 5).map(v => v & 0xffff)).toEqual([0x40, 0x53, 0, 0x1c0, 7]);
    expect(r.end).toBe(CLUB_AFTER_BAND); expect(r.cpu.a[7]).toBe(0x8004);
  });
  it('ranking screen: other slots go on as before', () => {
    const r = run(club.bytes, club.hooks.club, 1);
    expect(r.calls).toEqual([]); expect(r.end).toBe(BACK); expect(r.cpu.d[0]! & 0xffff).toBe(4);
    const a = run(club.bytes, club.hooks.actors, 1);
    expect(a.calls.map(c => c.pc)).toEqual([SPAWN_CHILD, SPAWN_CHILD]); expect(a.end).toBe(BACK);
  });
  it('ranking screen: a picture leaves out house, trees and lawn', () => {
    const a = run(club.bytes, club.hooks.actors, 2);
    expect(a.calls).toEqual([]); expect(a.end).toBe(CLUB_AFTER_ACTORS); expect(a.cpu.a[7]).toBe(0x8004);
  });
  it('reaction screen: the picture replaces the backdrop, other slots run what the site held', () => {
    const held = sceneSites().find(s => s.addr === REACTION_SITE)!.original, code = buildReactionCode(0x1000, TABLE, held);
    const r = run(code, 0x1000, 2);
    expect(r.calls.map(c => c.pc)).toEqual([LIST_LOADER, RANDOM, DRAW]);
    expect(r.calls[2]!.a0).toBe(0x4000); expect(r.calls[2]!.d.slice(0, 5)).toEqual([32, 16, 0, 0, 0]);
    expect(r.end).toBe(CALLER); expect(r.cpu.a[7]).toBe(0x8008);
    const o = run(code, 0x1000, 3);
    expect(o.calls).toEqual([]); expect(o.end).toBe(BACK); expect(o.cpu.d[5]! & 0xffff).toBe(3);
    expect(() => buildReactionCode(0, 0, new Uint8Array(4))).toThrow();
  });
});

/** A program ROM with the sites and tables the scene export reads; each original map uses tiles of its own. */
const MAPS = CELL_MAP_REGION.start;
function program(): P1Image {
  const p = P1Image.fromFile(new Uint8Array(0x200000));
  for (const s of sceneSites()) p.write(s.addr, s.original);
  const map = (n: number) => MAPS + 0x800 * n;
  const second = map(12);
  originalWords(second).forEach((w, i) => p.w16(PICTURE_SITE + 2 * i, w));
  for (let c = 0; c < 4; c++) {
    p.w32(BACKDROP_TABLE + 8 * c, map(c)); p.w32(CLUB_MAPS + 4 * c, map(c));
    p.w32(REACTION_MAPS + 4 * c, map(4 + c));
    const rec = 0x6b2be + 12 * c;
    p.w32(COURSE_INTRO_RECORDS + COURSE_INTRO_STRIDE * c + 4, rec); p.w32(rec, map(8 + c)); p.w32(SCENERY_MAPS + 4 * c, map(8 + c));
  }
  for (let n = 0; n < 13; n++) { p.w16(map(n), 0x9000 + n); p.w16(map(n) + 4, 0x9100); }
  return p;
}
const noFrames = (users: [number, number][] = []): TileRefIndex => ({ users: new Map(users.map(([t, f]) => [t, new Set([f])])), byAddr: new Map(), frames: [] } as unknown as TileRefIndex);
const ALL = new Set([0, 1, 2, 3]), NONE = new Set<number>();

describe('tiles of original pictures', () => {
  it('finds the maps of every course', () => expect(originalMaps(program()).map(m => m.kind + m.course).sort()).toEqual(['band0', 'band1', 'band2', 'band3', 'intro0', 'intro1', 'intro2', 'intro3', 'intro3', 'reaction0', 'reaction1', 'reaction2', 'reaction3']));
  it('frees nothing while everything is shown, and all exclusive tiles when nothing is', () => {
    const p = program();
    expect(reclaimPictures(p, noFrames(), { bands: ALL, intros: ALL, reactions: ALL, lawn: true })).toEqual({ tiles: [], maps: [] });
    const all = reclaimPictures(p, noFrames(), { bands: NONE, intros: NONE, reactions: NONE, lawn: true });
    expect(all.maps.length).toBe(13);
    expect(all.tiles).toEqual([...Array.from({ length: 13 }, (_, n) => 0x9000 + n), 0x9100]);
  });
  it('one slot frees only what no other picture uses', () => {
    const r = reclaimPictures(program(), noFrames(), { bands: ALL, intros: new Set([0, 1, 2]), reactions: ALL, lawn: true });
    expect(r.maps.map(m => m.kind + m.course)).toEqual(['intro3', 'intro3']); expect(r.tiles).toEqual([0x900b, 0x900c]);
  });
  it('keeps tiles of frames, other maps in the region and the hole maps', () => {
    const p = program(), use = { bands: ALL, intros: ALL, reactions: NONE, lawn: true };
    p.w16(MAPS + 0x800 * 5, TERRAIN_TILE_RANGE.start + 1);
    p.w16(MAPS + 0x800 * 20, 0x9006);
    expect(reclaimPictures(p, noFrames([[0x9007, 0x88000]]), use).tiles).toEqual([0x9004]);
  });
  it('keeps a map something else points at', () => {
    const p = program(); p.w32(0x50000, MAPS + 0x800 * 4);
    const r = reclaimPictures(p, noFrames(), { bands: ALL, intros: ALL, reactions: NONE, lawn: true });
    expect(r.maps.map(m => m.course)).toEqual([1, 2, 3]); expect(r.tiles).not.toContain(0x9004);
  });
  it('a pool uses reserve tiles last and never twice', () => {
    const c1 = new Uint8Array(0x4000), c2 = new Uint8Array(0x4000), pool = new TilePool(c1, c2, [50, 40], 0);
    pool.addReserve([10, 40]);
    expect(pool.capacity).toBe(3);
    expect([1, 2, 3].map(v => pool.place(new Uint8Array(256).fill(v)))).toEqual([40, 50, 10]);
  });
});

describe('scene export', () => {
  const slot = (n: number, keys: readonly SceneKey[], seed = 1) => ({ slot: n, scenes: Object.fromEntries(keys.map(k => [k, asset(colourful(SCENE_SIZES[k].width, SCENE_SIZES[k].height, seed))])) });
  const setup = (tiles = 2000) => {
    const base = program(), image = base.clone(), c1 = new Uint8Array(64 * 4096), c2 = new Uint8Array(64 * 4096);
    return { base, image, c1, c2, tiles: new TilePool(c1, c2, Array.from({ length: tiles }, (_, i) => i + 1), 0), pool: new FreeSpaceAllocator([{ start: 0xe0000, end: 0xff000 }]) };
  };
  it('writes pictures, tables and patches, and reads them back', () => {
    const s = setup(), { scenes, issues } = prepareScenes([slot(2, SCENE_KEYS)]);
    expect(issues).toEqual([]);
    const r = applyScenes(s.base, s.image, scenes, s.tiles, s.pool);
    expect(r.issues).toEqual([]); expect(r.pictures.map(p => [p.key, p.columns, p.rows])).toEqual([['scene/intro', 20, 16], ['scene/clubhouse', 20, 7], ['scene/reaction', 32, 16], ['scene/scorecard', 20, 16]]);
    expect(r.pictures.every(p => p.palettes <= MAX_SCENE_PALETTES)).toBe(true);
    const intro = r.pictures[0]!, rec = COURSE_INTRO_RECORDS + COURSE_INTRO_STRIDE * 2;
    expect([s.image.u32(rec), s.image.u32(s.image.u32(rec + 4)), s.image.u32(rec + 8)]).toEqual([intro.list, intro.map, 0]);
    expect([s.image.u32(SCENERY_MAPS + 8), s.image.u32(SCENERY_PALETTES + 8)]).toEqual([intro.map, intro.list]);
    for (const a of [CLUB_SITE, CLUB_ACTORS_SITE, REACTION_SITE]) expect(s.image.u16(a)).toBe(0x4eb9);
    expect(() => checkSceneSites(s.image)).toThrow();
    // the other slots' entries are untouched
    for (const c of [0, 1, 3]) expect(s.image.u32(SCENERY_MAPS + 4 * c)).toBe(s.base.u32(SCENERY_MAPS + 4 * c));
    const tiles = new SpriteTiles(s.c1, s.c2);
    for (const p of r.pictures) { const img = renderScene(s.image, tiles, 2, p.key, p); expect([img.width, img.height]).toEqual([SCENE_SIZES[p.key].width, SCENE_SIZES[p.key].height]); }
  });
  it('an intro in the fourth slot switches the second layer off', () => {
    const s = setup(); applyScenes(s.base, s.image, prepareScenes([slot(3, ['scene/intro'])]).scenes, s.tiles, s.pool);
    expect(s.image.u32(installedPictureHook(s.image)! - 16 + 12)).toBe(0);
    expect(s.image.u16(REACTION_SITE)).toBe(s.base.u16(REACTION_SITE));
  });
  it('the same picture in several slots is stored once', () => {
    const s = setup(), one = setup();
    const four = applyScenes(s.base, s.image, prepareScenes([0, 1, 2, 3].map(n => slot(n, SCENE_KEYS))).scenes, s.tiles, s.pool);
    const single = applyScenes(one.base, one.image, prepareScenes([slot(0, SCENE_KEYS)]).scenes, one.tiles, one.pool);
    expect(four.tilesUsed).toBe(single.tilesUsed);
    expect(new Set(four.pictures.filter(p => p.key === 'scene/reaction').map(p => p.map)).size).toBe(1);
  });
  it('reports a lack of tiles or space, and unreadable pictures as warnings', () => {
    const { scenes } = prepareScenes([slot(1, ['scene/intro'])]);
    const few = setup(20); expect(applyScenes(few.base, few.image, scenes, few.tiles, few.pool).issues.map(i => [i.level, i.code])).toEqual([['error', 'scene-tiles']]);
    const full = setup(); expect(applyScenes(full.base, full.image, scenes, full.tiles, new FreeSpaceAllocator([])).issues.map(i => i.code)).toEqual(['scene-space']);
    const bad = prepareScenes([{ slot: 0, scenes: { 'scene/intro': { ...asset(createImage(1, 1)), frames: [{ png: 'AAAA', durationFrames: 1 }] } } }]);
    expect(bad.scenes).toEqual([]); expect(bad.issues.map(i => [i.level, i.code])).toEqual([['warning', 'scene-picture']]);
  });
  it('crops a picture of another size', () => {
    const { scenes } = prepareScenes([{ slot: 0, scenes: { 'scene/clubhouse': asset(colourful(100, 90)) } }]);
    expect([scenes[0]!.picture.columns, scenes[0]!.picture.rows]).toEqual([20, 7]);
  });
});

describe('object scale fallback', () => {
  const err = (code: string): ExportIssue => ({ level: 'error', code, message: '' });
  const attempt = (fitsAt: number, code = 'scene-tiles') => (scale: number) => ({ value: scale, issues: scale <= fitsAt ? [] : [err(code)] });
  it('keeps full size when it fits, else the largest that does', () => {
    expect(firstThatFits(OBJECT_SCALES, attempt(4))).toMatchObject({ scale: 4, fits: true });
    expect(firstThatFits(OBJECT_SCALES, attempt(3)).scale).toBeCloseTo(2.83, 2);
    expect(firstThatFits(OBJECT_SCALES, attempt(1))).toMatchObject({ scale: 2, fits: false });
  });
  it('does not retry for other errors', () => expect(firstThatFits(OBJECT_SCALES, attempt(2, 'custom-frame'))).toMatchObject({ scale: 4, fits: false }));
  it('a copy of the free space is independent', () => {
    const a = new FreeSpaceAllocator([{ start: 0x100, end: 0x200 }]), b = a.clone();
    b.tryAlloc(0x80, 2, 'x');
    expect([a.report().free, b.report().free]).toEqual([0x100, 0x80]);
  });
});

describe('scenes in course files', () => {
  it('are stored like other replaced pictures, in one undo step', async () => {
    const c = emptyCourse(), png = bytesToBase64(encodePng(colourful(320, 224)));
    const cmd = await overrideCommand(c, 'scene/reaction', png, 'Picture between holes', 'none');
    cmd.apply(c);
    const back = courseFromXml(courseToXml(c)), a = artworkOverrides(back).overrides['scene/reaction']!;
    expect(a.frames[0]!.png).toBe(png);
    expect(prepareScenes([{ slot: 0, scenes: { 'scene/reaction': a } }]).scenes.length).toBe(1);
    resetCommand(c, 'scene/reaction')!.apply(c); expect(c.artwork.overrides).toEqual({}); expect(c.embeddedAssets).toEqual([]);
  });
  it('have readable names', () => {
    expect(SCENE_KEYS.map(pictureLabel)).toEqual(['Course intro picture', 'Clubhouse picture (before the round)', 'Picture between holes', 'Scorecard background']);
    expect(isSceneKey('card/photo')).toBe(false);
  });
});
