// Scorecard background: own picture, one made from the course's other pictures or sky, the originals, lack of room,
// the choice in course files. Synthetic program ROM only, no game data.
import { describe, it, expect } from 'vitest';
import { P1Image } from '../src/core/rom/p1';
import { FreeSpaceAllocator } from '../src/core/rom/alloc';
import { createImage } from '../src/core/gfx/image';
import { readPaletteRequestList } from '../src/core/gfx/palette';
import { SpriteTiles } from '../src/core/gfx/sprite-tile';
import { TilePool } from '../src/core/artgen/frame-build';
import { bytesToBase64, encodePng } from '../src/core/customassets/png-encode';
import { PALETTE_BASE } from '../src/core/customassets/patches-objects';
import { SLOT_THEME_TABLES } from '../src/core/export/themes';
import {
  applyScenes, copyScorecard, derivedScorecard, prepareScenes, reflectedCells, renderScene, sceneSites, scorecardPhotos, toneColour,
  SCENE_PALETTE_BASE, SCORECARD_BACK, SCORECARD_FRONT, SCORECARD_LISTS, type SceneKey, type StoredPicture,
} from '../src/core/scenes';
import { newThemeAsset } from '../src/core/themes-custom/model';
import { courseSlotTheme, scorecardSky } from '../src/core/pipeline';
import { emptyCourse } from '../src/core/model/course';
import type { UserAsset } from '../src/core/model/asset';
import { courseFromXml, courseToXml } from '../src/core/xml/course-xml';

const LISTS = 0x60000, PHOTOS = 0x240000, STORED = 0xe0000;
/** Each course: a list loading slot 0x24 and 0x28, and two photos of its own. */
function program(): P1Image {
  const p = P1Image.fromFile(new Uint8Array(0x200000));
  for (const s of sceneSites()) p.write(s.addr, s.original);
  for (let c = 0; c < 4; c++) {
    [0x24, 100 + c, 0x28, 200 + c, 0xffff].forEach((w, i) => p.w16(LISTS + 0x20 * c + 2 * i, w));
    p.w32(SCORECARD_LISTS + 4 * c, LISTS + 0x20 * c);
    p.w32(SCORECARD_BACK + 4 * c, PHOTOS + 0x1000 * c); p.w32(SCORECARD_FRONT + 4 * c, PHOTOS + 0x1000 * c + 0x800);
    for (const t of [0x77612, 0x77622]) p.w32(t + 4 * c, PHOTOS + 0x5000);
    p.w16(0x77570 + 2 * c, 0x192 + c);
  }
  return p;
}
const space = () => new FreeSpaceAllocator([{ start: 0xe8000, end: 0xf0000 }]);
const tables = (p: P1Image, slot: number) => [SCORECARD_LISTS, SCORECARD_BACK, SCORECARD_FRONT].map(t => p.u32(t + 4 * slot));
const list = (p: P1Image, slot: number) => readPaletteRequestList(p, p.u32(SCORECARD_LISTS + 4 * slot)).map(e => [e.slot, e.bank]);

/** A stored picture whose cell (column, row) has tile 0x100 * column + row, in palette slot 0x28 + row % 2. */
function stored(p: P1Image, columns: number, rows: number, firstSlot = 0x28): StoredPicture {
  for (let x = 0; x < columns; x++) for (let y = 0; y < rows; y++) { const a = STORED + 4 * (x * rows + y); p.w16(a, 0x100 * x + y); p.w16(a + 2, ((firstSlot + y % 2) << 8) | 0x10); }
  const l = STORED + 0x4000;
  [firstSlot, 1, firstSlot + 1, 2, 0x30, 3, 0xffff].forEach((w, i) => p.w16(l + 2 * i, w));
  for (const b of [1, 2]) for (let k = 0; k < 16; k++) for (let c = 0; c < 3; c++) p.w8(PALETTE_BASE + 64 * b + 4 * k + c, 20 + b);
  return { map: STORED, list: l, columns, rows };
}

describe('scorecard background from the course\'s own pictures', () => {
  it('a full-screen picture: same cells, toned colours, nothing else changes', () => {
    const p = program(), from = stored(p, 32, 16, SCENE_PALETTE_BASE), before = p.clone();
    expect(derivedScorecard(p, space(), 2, from)).toBeGreaterThan(0);
    expect(tables(p, 2).slice(1)).toEqual([from.map, from.map]);
    const l = list(p, 2);
    // the palettes the screen loaded before stay in the list, for the match-play screens
    expect(l.slice(0, 2)).toEqual([[0x24, 102], [0x28, 202]]);
    expect(l.slice(2).map(e => e[0])).toEqual([0x10, 0x11]);
    expect([1, 2].map(i => p.u8(PALETTE_BASE + 64 * l[1 + i]![1]!))).toEqual([toneColour({ r: 21, g: 21, b: 21 }, 0.8).r, toneColour({ r: 22, g: 22, b: 22 }, 0.8).r]);
    for (const c of [0, 1, 3]) expect(tables(p, c)).toEqual(tables(before, c));
    expect(p.slice(PHOTOS, 0x6000)).toEqual(before.slice(PHOTOS, 0x6000));
    expect(p.slice(STORED, 0x5000)).toEqual(before.slice(STORED, 0x5000));
  });
  it('a sky: middle columns, the top row upwards, a darker mirror image below', () => {
    const p = program(), from = stored(p, 32, 6), cells = reflectedCells(p, from);
    expect(cells.length).toBe(320);
    const column = cells.slice(0, 16);
    expect(column.map(c => c.tile)).toEqual([0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 5, 4, 3, 2, 1, 0].map(r => 0x600 + r));
    expect(column.map(c => c.attr & 2)).toEqual([0, 2, 0, 2, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2, 2, 2]);
    expect(column.every(c => (c.attr & 0xf0) === 0x10)).toBe(true);
    derivedScorecard(p, space(), 0, from);
    const l = list(p, 0).slice(2), map = p.u32(SCORECARD_BACK);
    expect(l.map(e => e[0])).toEqual([0x10, 0x11, 0x12, 0x13]);
    expect(p.u16(map + 4 * 4 + 2) >> 8).toBe(0x10); expect(p.u16(map + 4 * 15 + 2) >> 8).toBe(0x12);
    const red = (i: number) => p.u8(PALETTE_BASE + 64 * l[i]![1]!);
    expect(red(2)).toBeLessThan(red(0)); expect(red(0)).toBeLessThan(21);
  });
  it('without room nothing changes', () => {
    const p = program(), from = stored(p, 32, 6), before = p.bytes.slice(), pool = new FreeSpaceAllocator([{ start: 0xe8000, end: 0xe8200 }]);
    expect(derivedScorecard(p, pool, 1, from)).toBeUndefined();
    expect(p.bytes).toEqual(before); expect(pool.report().free).toBe(0x200);
  });
  it('an original: every table entry of that course', () => {
    const p = program(), base = p.clone(); copyScorecard(base, p, 3, 1);
    expect(tables(p, 3)).toEqual(tables(base, 1)); expect(p.u16(0x77576)).toBe(0x193);
    expect(SLOT_THEME_TABLES.scorecard.length).toBe(4);
    expect(scorecardPhotos(base).length).toBe(9);
  });
});

describe('own scorecard picture', () => {
  const noise = (seed: number) => { const i = createImage(320, 224); for (let k = 0; k < 320 * 224; k++) i.data.set([(k * seed) & 255, (k >> 5) & 255, (k * 3) & 255, 255], k * 4); return i; };
  const asset = (seed: number): UserAsset => ({ id: 'p' + seed, name: 'p', author: '', licence: 'CC0-1.0', kind: 'artwork', behaviour: { kind: 'picture' }, anchor: { x: 0, y: 0 }, dither: 'none', frames: [{ png: bytesToBase64(encodePng(noise(seed))), durationFrames: 1 }] });
  const slot = (n: number, keys: SceneKey[], seeds = keys.map((_, i) => i + 1)) => ({ slot: n, scenes: Object.fromEntries(keys.map((k, i) => [k, asset(seeds[i]!)])) });
  const setup = (tiles: number, pool = new FreeSpaceAllocator([{ start: 0xe0000, end: 0xff000 }])) => {
    const base = program(), c1 = new Uint8Array(64 * 4096), c2 = new Uint8Array(64 * 4096);
    return { base, image: base.clone(), c1, c2, tiles: new TilePool(c1, c2, Array.from({ length: tiles }, (_, i) => i + 1), 0), pool };
  };
  it('is written to the tables and drawn from them', () => {
    const s = setup(2000), r = applyScenes(s.base, s.image, prepareScenes([slot(1, ['scene/scorecard'])]).scenes, s.tiles, s.pool);
    expect(r.issues).toEqual([]);
    const own = r.pictures[0]!;
    expect(tables(s.image, 1)).toEqual([own.list, own.map, own.map]); expect(tables(s.image, 0)).toEqual(tables(s.base, 0));
    const t = new SpriteTiles(s.c1, s.c2);
    expect(renderScene(s.image, t, 1, 'scene/scorecard').data).toEqual(renderScene(s.image, t, 1, 'scene/scorecard', own).data);
  });
  it('gives way when tiles or space run short: a warning, the other pictures stay', () => {
    const { scenes } = prepareScenes([slot(0, ['scene/scorecard', 'scene/intro'])]), intro = scenes.find(x => x.key === 'scene/intro')!;
    for (const s of [setup(intro.picture.distinctTiles + 5), setup(2000, new FreeSpaceAllocator([{ start: 0xe0000, end: 0xe2800 }]))]) {
      const r = applyScenes(s.base, s.image, scenes, s.tiles, s.pool);
      expect(r.issues.map(i => [i.level, i.code])).toEqual([['warning', 'scorecard-room']]);
      expect(r.pictures.map(x => x.key)).toEqual(['scene/intro']); expect(tables(s.image, 0)).toEqual(tables(s.base, 0));
    }
  });
  it('costs no tiles when it repeats another picture', () => {
    const { scenes } = prepareScenes([slot(0, ['scene/intro', 'scene/scorecard'], [1, 1])]), s = setup(scenes[0]!.picture.distinctTiles);
    const r = applyScenes(s.base, s.image, scenes, s.tiles, s.pool);
    expect(r.issues).toEqual([]); expect(r.pictures.map(x => x.newTiles)).toEqual([scenes[0]!.picture.distinctTiles, 0]);
  });
});

describe('scorecard choice of a course', () => {
  const sky = newThemeAsset({ id: 'a', name: 'a', png: '', base: 1 }), assets = new Map([['user:a', sky], ['user:b', sky]]);
  const themed = (...refs: [string, number][]) => { const c = emptyCourse(); let i = 0; for (const [ref, n] of refs) for (let k = 0; k < n; k++) c.holes[i++]!.theme = ref; return c; };
  it('takes the most used custom sky when at least half of the holes have one', () => {
    expect(scorecardSky(themed(['user:a', 5], ['user:b', 6], ['game:theme/usa', 7]), assets)).toBe('user:b');
    expect(scorecardSky(themed(['user:a', 8], ['game:theme/usa', 10]), assets)).toBeUndefined();
    expect(scorecardSky(themed(['user:gone', 18]), assets)).toBeUndefined();
  });
  it('course files keep the four originals and can ask for the slot\'s own', () => {
    const c = emptyCourse('2026-12-23T00:00:00.000Z');
    c.themes = { scorecard: 'slot' };
    const x = courseToXml(c); expect(x).toContain('<themes scorecard="slot"/>');
    expect(courseFromXml(x).themes).toEqual({ scorecard: 'slot' }); expect(courseSlotTheme(c, 0)?.scorecard).toBeUndefined();
    c.themes = { scorecard: 3 };
    expect(courseFromXml(courseToXml(c)).themes).toEqual({ scorecard: 3 }); expect(courseSlotTheme(c, 0)!.scorecard).toBe(3);
  });
});
