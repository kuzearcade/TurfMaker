// Course thumbnail (select-screen card): framing, palette storage, undo, XML round trip, guard. Synthetic data only.
import { zlibSync } from 'fflate';
import { P1Image } from '../src/core/rom/p1';
import { FreeSpaceAllocator } from '../src/core/rom/alloc';
import { createImage, type RgbaImage } from '../src/core/gfx/image';
import {
  frameThumbnail, prepareThumbnail, storeThumbnailPalette, storedPaletteRgb, resampleArea, thumbnailRgba,
  THUMBNAIL_HEIGHT, THUMBNAIL_KEY, THUMBNAIL_WIDTH,
} from '../src/core/identity';
import { PALETTE_BASE } from '../src/core/customassets/patches-objects';
import { RGB555_TABLE_ADDR } from '../src/core/gfx/palette';
import { decodePng, base64ToBytes } from '../src/core/artgen/png';
import { encodePng, bytesToBase64 } from '../src/core/customassets/png-encode';
import { emptyCourse } from '../src/core/model/course';
import { courseToXml, courseFromXml } from '../src/core/xml/course-xml';
import { AssetLibrary, MemoryKV, RomTileIndex } from '../src/core/library';
import { overrideCommand, resetCommand } from '../src/ui/artwork-override';
import { artworkOverrides } from '../src/ui/export-integration';
import { importEmbeddedAssets, embedUsedAssets } from '../src/ui/custom-assets';

const px = (i: RgbaImage, x: number, y: number) => [...i.data.subarray((y * i.width + x) * 4, (y * i.width + x) * 4 + 4)];
/** left half red, right half blue */
function halves(w: number, h: number): RgbaImage {
  const i = createImage(w, h, [200, 0, 0]);
  for (let y = 0; y < h; y++) for (let x = w >> 1; x < w; x++) i.data.set([0, 0, 200, 255], (y * w + x) * 4);
  return i;
}
function noise(w: number, h: number, seed = 1): RgbaImage {
  const i = createImage(w, h); let s = seed;
  for (let k = 0; k < w * h; k++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; i.data.set([(s >>> 24) & 0xf0, (s >>> 16) & 0xf0, (s >>> 8) & 0xf0, 255], k * 4); }
  return i;
}
const png = (i: RgbaImage) => bytesToBase64(encodePng(i));

describe('thumbnail framing', () => {
  it('always gives an opaque card-sized picture', () => {
    for (const [w, h] of [[72, 56], [1, 1], [640, 100], [30, 500], [64, 48]] as const) for (const mode of ['crop', 'fit'] as const) {
      const r = frameThumbnail(createImage(w, h), { mode });
      expect([r.width, r.height]).toEqual([THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT]);
      for (let k = 3; k < r.data.length; k += 4) expect(r.data[k]).toBe(255);
    }
  });
  it('keeps a picture of the card size as it is', () => {
    const src = noise(72, 56);
    expect(Buffer.from(frameThumbnail(src).data).equals(Buffer.from(src.data))).toBe(true);
  });
  it('crop fills the card, position picks the side', () => {
    const src = halves(400, 64);
    expect(px(frameThumbnail(src, { mode: 'crop', x: 0 }), 71, 30)).toEqual([200, 0, 0, 255]);
    expect(px(frameThumbnail(src, { mode: 'crop', x: 1 }), 0, 30)).toEqual([0, 0, 200, 255]);
    const mid = frameThumbnail(src);
    expect(px(mid, 0, 0)).toEqual([200, 0, 0, 255]); expect(px(mid, 71, 55)).toEqual([0, 0, 200, 255]);
  });
  it('fit shows the whole picture with background bars', () => {
    const r = frameThumbnail(halves(160, 64), { mode: 'fit', background: [1, 2, 3] });
    expect(px(r, 36, 0)).toEqual([1, 2, 3, 255]); expect(px(r, 36, 55)).toEqual([1, 2, 3, 255]);
    expect(px(r, 2, 28)).toEqual([200, 0, 0, 255]); expect(px(r, 69, 28)).toEqual([0, 0, 200, 255]);
  });
  it('averages when shrinking and flattens transparency onto the background', () => {
    const r = resampleArea(halves(2, 1), 0, 0, 2, 1, 1, 1);
    expect(px(r, 0, 0)).toEqual([100, 0, 100, 255]);
    expect(px(resampleArea(createImage(4, 4), 0, 0, 4, 4, 2, 2, [9, 8, 7]), 1, 1)).toEqual([9, 8, 7, 255]);
  });
});

describe('thumbnail colours', () => {
  it('uses at most 15 colours and no transparent pixel, in every dither mode', () => {
    for (const d of ['none', 'ordered', 'floyd-steinberg'] as const) {
      const t = prepareThumbnail(noise(72, 56), d);
      expect(t.palette.length).toBe(16);
      expect(Math.min(...t.img.px)).toBeGreaterThan(0); expect(Math.max(...t.img.px)).toBeLessThan(16);
      expect(thumbnailRgba(t).width).toBe(72);
    }
  });
  it('stores the palette where a bank number reaches it, only in free space', () => {
    const p1 = P1Image.fromFile(new Uint8Array(0x200000));
    const t = prepareThumbnail(halves(72, 56), 'none');
    const start = 0xca9a1;
    const alloc = new FreeSpaceAllocator([{ start: 0x1000, end: 0x2000 }, { start, end: 0xcb000 }]);
    const bank = storeThumbnailPalette(p1, t.palette, alloc)!;
    const addr = PALETTE_BASE + 64 * bank;
    expect(addr).toBeGreaterThanOrEqual(start); expect(alloc.report().used).toBe(64);
    expect([p1.u8(addr + 4), p1.u8(addr + 5), p1.u8(addr + 6)]).toEqual([t.palette[1]!.r, t.palette[1]!.g, t.palette[1]!.b]);
    // the preview's colours go through the game's table (synthetic: white for this one colour)
    const c = t.palette[1]!; p1.w16(RGB555_TABLE_ADDR + 2 * ((c.r << 10) | (c.g << 5) | c.b), 0x7fff);
    expect(Math.min(...storedPaletteRgb(p1, bank)[1]!)).toBeGreaterThan(240);
  });
  it('reports when no reachable space is left', () => {
    const p1 = P1Image.fromFile(new Uint8Array(0x200000));
    const t = prepareThumbnail(halves(72, 56), 'none');
    expect(storeThumbnailPalette(p1, t.palette, new FreeSpaceAllocator([{ start: 0x1000, end: 0x9000 }, { start: PALETTE_BASE + 1, end: PALETTE_BASE + 127 }]))).toBeUndefined();
  });
});

describe('thumbnail in the course', () => {
  it('is one undo step, replaces the old one and survives the course XML', async () => {
    const c = emptyCourse('2026-01-01T00:00:00.000Z');
    const one = await overrideCommand(c, THUMBNAIL_KEY, png(noise(72, 56, 1)), 'Course thumbnail', 'floyd-steinberg'); one.apply(c);
    const first = structuredClone(c);
    const two = await overrideCommand(c, THUMBNAIL_KEY, png(noise(72, 56, 2)), 'Course thumbnail', 'none'); two.apply(c);
    expect(c.embeddedAssets.length).toBe(1);
    two.revert(c); expect(c).toEqual(first);
    const saved = (await embedUsedAssets(c, () => undefined)); expect(saved.missing).toEqual([]);
    const xml = courseToXml(saved.course);
    const back = courseFromXml(xml);
    expect(courseToXml(back)).toBe(xml);
    const a = artworkOverrides(back).overrides[THUMBNAIL_KEY]!;
    expect(a.dither).toBe('floyd-steinberg');
    expect(Buffer.from(decodePng(base64ToBytes(a.frames[0]!.png)).data).equals(Buffer.from(noise(72, 56, 1).data))).toBe(true);
    const rm = resetCommand(c, THUMBNAIL_KEY)!; rm.apply(c);
    expect(c.artwork.overrides).toEqual({}); expect(c.embeddedAssets).toEqual([]);
    rm.revert(c); expect(c).toEqual(first);
    expect(resetCommand(emptyCourse(), THUMBNAIL_KEY)).toBeUndefined();
  });
  it('keeps an embedded picture another key still uses', async () => {
    const c = emptyCourse();
    (await overrideCommand(c, THUMBNAIL_KEY, png(noise(72, 56)), 'x', 'none')).apply(c);
    c.artwork.overrides['logo/emblem'] = c.artwork.overrides[THUMBNAIL_KEY]!;
    resetCommand(c, THUMBNAIL_KEY)!.apply(c);
    expect(c.embeddedAssets.length).toBe(1);
  });
  it('drops a thumbnail made of game graphics, or an unreadable one, when a course file is opened', async () => {
    const art = noise(72, 56, 7);
    const pattern = (tx: number) => { // 16x16 tile of the picture as colour numbers in order of appearance
      const seen = new Map<number, number>(), p = new Uint8Array(256);
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const o = (y * 72 + tx * 16 + x) * 4; const k = art.data[o]!; if (!seen.has(k)) seen.set(k, seen.size + 1); p[y * 16 + x] = seen.get(k)!; }
      return p;
    };
    for (let k = 0; k < 72 * 56; k++) { const v = art.data[k * 4]! % 7 * 30; art.data.set([v, v, v], k * 4); }
    const lib = await new AssetLibrary(new MemoryKV(), { guard: () => RomTileIndex.fromPatterns([0, 1, 2].map(pattern)) }).load();
    const c = emptyCourse();
    (await overrideCommand(c, THUMBNAIL_KEY, png(art), 'copy', 'none')).apply(c);
    (await overrideCommand(c, 'logo/emblem', png(noise(72, 56, 3)), 'own', 'none')).apply(c);
    (await overrideCommand(c, 'panel/map', 'AAAA', 'broken', 'none')).apply(c);
    const r = await importEmbeddedAssets(c, lib);
    expect(r.refused.length).toBe(2);
    expect(r.refused.join()).toMatch(/card\/photo: This picture contains graphics from the game/);
    expect(Object.keys(c.artwork.overrides)).toEqual(['logo/emblem']); expect(c.embeddedAssets.length).toBe(1);
  });
});

describe('PNG decoding is bounded by the size in the header', () => {
  it('ignores data past the declared picture', () => {
    const ok = encodePng(createImage(2, 2, [10, 20, 30]));
    const u32 = (v: number) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    const chunk = (type: string, d: Uint8Array) => [...u32(d.length), ...[...type].map(ch => ch.charCodeAt(0)), ...d, 0, 0, 0, 0];
    const raw = new Uint8Array(3_000_000); raw.set([0, 10, 20, 30, 255, 10, 20, 30, 255, 0, 10, 20, 30, 255, 10, 20, 30, 255]);
    const bomb = Uint8Array.from([...ok.subarray(0, 8), ...chunk('IHDR', Uint8Array.from([...u32(2), ...u32(2), 8, 6, 0, 0, 0])), ...chunk('IDAT', zlibSync(raw)), ...chunk('IEND', new Uint8Array())]);
    expect([...decodePng(bomb).data]).toEqual([...decodePng(ok).data]);
  });
});
