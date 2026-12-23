// Synthetic tests for the artwork generator building blocks (no ROM data).
import { createIndexed, quantize, nearestIndex } from '../src/core/artgen/indexed';
import { TilePool, buildFrame, encodeFrame, frameToIndexed } from '../src/core/artgen/frame-build';
import { squeeze, stack, trim, textArt, textColors } from '../src/core/artgen/text-art';
import { hudLabel, parRow, harvest, HUD_YARD_CELLS, PAR_ROW_CELLS, writeCell, type GlyphSet } from '../src/core/artgen/digits';
import { decodePng } from '../src/core/artgen/png';
import { MaskFont, textWidth, bigGlyphTile, BIG_FONT_CHARS } from '../src/core/artgen/font';
import { createImage } from '../src/core/gfx/image';
import { P1Image } from '../src/core/rom/p1';
import { parseFrame } from '../src/core/gfx/frame';
import { encodePng } from '../tools/render-gfx';
import type { RGB } from '../src/core/gfx/neocolor';

const PAL: RGB[] = [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [16, 16, 16], [255, 255, 255], ...Array(9).fill([128, 128, 128])];

describe('quantize', () => {
  it('maps colours to the nearest palette entry and keeps transparency', () => {
    const img = createImage(2, 1);
    img.data.set([250, 10, 10, 255, 0, 0, 0, 0]);
    const q = quantize(img, PAL);
    expect(q.px[0]).toBe(1);
    expect(q.px[1]).toBe(0);
    expect(nearestIndex(0, 0, 250, PAL)).toBe(3);
  });
});

describe('frame building', () => {
  it('cuts a picture into parts, de-duplicates tiles and decodes back to the same pixels', () => {
    const c1 = new Uint8Array(64 * 64), c2 = new Uint8Array(64 * 64);
    const img = createIndexed(40, 20);
    for (let y = 0; y < 20; y++) for (let x = 0; x < 40; x++) img.px[y * 40 + x] = x < 32 ? 1 + ((x >> 4) & 1) : 3;
    const pool = new TilePool(c1, c2, [10, 11, 12, 13, 14, 15], 0);
    const b = buildFrame(img, 5, 7, pool);
    // the top-left 16x16 tile and its neighbour column hold distinct content; bottom rows are partial
    expect(pool.written.length).toBeLessThanOrEqual(6);
    const p1 = P1Image.fromFile(new Uint8Array(0x200000));
    p1.write(0x90000, b.bytes);
    const f = parseFrame(p1, 0x90000);
    expect(f.size).toBe(b.bytes.length);
    const back = frameToIndexed(f, c1, c2);
    expect(back.ox).toBe(5); expect(back.oy).toBe(7);
    for (let y = 0; y < 20; y++) for (let x = 0; x < 40; x++) expect(back.img.px[y * back.img.width + x]).toBe(img.px[y * 40 + x]);
  });
  it('reuses one tile for repeated content and the blank tile for empty areas', () => {
    const c1 = new Uint8Array(64 * 64), c2 = new Uint8Array(64 * 64);
    const img = createIndexed(64, 16);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 48; x++) img.px[y * 64 + x] = 2;
    const pool = new TilePool(c1, c2, [20, 21, 22], 7);
    buildFrame(img, 0, 0, pool);
    expect(pool.written).toEqual([20]);
    expect(pool.reused).toBe(2);
  });
  it('throws when the tile budget runs out', () => {
    const img = createIndexed(32, 16);
    for (let x = 0; x < 32; x++) img.px[x] = x < 16 ? 1 : 2;
    expect(() => buildFrame(img, 0, 0, new TilePool(new Uint8Array(4096), new Uint8Array(4096), [1], 0))).toThrow(/out of free sprite tiles/);
  });
  it('encodes the frame record layout', () => {
    const b = encodeFrame([{ x: -2, y: 3, columns: 1, rows: 2, tiles: new Uint16Array([0x1234, 0x5678]) }], 0);
    expect([...b]).toEqual([1, 0, 0xff, 0xfe, 0, 3, 1, 2, 0x12, 0x34, 0x56, 0x78]);
  });
});

describe('text art', () => {
  const glyph = (w: number) => ({ width: w, height: 3, levels: new Uint8Array(w * 3).fill(7), advance: w + 1 });
  const font = new MaskFont(new Map([['A', glyph(3)], ['B', glyph(2)]]));
  it('measures and renders with outline colours from the palette', () => {
    expect(textWidth(font, 'AB')).toBe(6);
    const col = textColors(PAL);
    expect(col.outline).toBe(5);
    const img = textArt(font, 'AB', col, { maxWidth: 100 });
    expect(img.px.some(v => v === col.outline)).toBe(true);
    expect(img.px.some(v => v === col.ramp[0])).toBe(true);
  });
  it('squeezes, stacks and trims', () => {
    const img = createIndexed(10, 2); img.px.fill(1);
    expect(squeeze(img, 5).width).toBe(5);
    const s = stack([img, squeeze(img, 4)]);
    expect([s.width, s.height]).toEqual([10, 4]);
    const t = createIndexed(5, 5); t.px[12] = 3;
    expect(trim(t)).toMatchObject({ dx: 2, dy: 2, img: { width: 1, height: 1 } });
  });
  it('knows the big font layout', () => {
    expect(bigGlyphTile(BIG_FONT_CHARS['A']!)).toBe(0xb00);
    expect(bigGlyphTile(BIG_FONT_CHARS['I']!)).toBe(0xb20);
    expect(BIG_FONT_CHARS['0']).toBe(35);
  });
});

describe('number art', () => {
  it('harvests digits and redraws the HUD label', () => {
    const tpl = createIndexed(32, 16);
    const set: GlyphSet = new Map();
    HUD_YARD_CELLS.forEach((c, i) => { const g = new Uint8Array(42).fill(i + 1); writeCell(tpl, c, g); });
    harvest(set, tpl, HUD_YARD_CELLS, '123');
    expect([...set.keys()]).toEqual(['1', '2', '3']);
    const r = hudLabel(tpl, set, ' 21', 3);
    expect(r.missing).toEqual([]);
    expect(r.img.px[3 * 32 + 0]).toBe(0); // leading space cleared
    expect(r.img.px[3 * 32 + 7]).toBe(2);
  });
  it('reports digits it has no art for', () => {
    const tpl = createIndexed(192, 16);
    const set: GlyphSet = new Map([['4', new Uint8Array(42).fill(1)]]);
    const r = parRow(tpl, set, new Map(), [4, 4, 4, 4, 4, 4, 4, 4, 5], 37);
    expect(r.missing).toContain('5');
    expect(PAR_ROW_CELLS.length).toBe(9);
  });
});

describe('PNG decoding', () => {
  it('round-trips an RGBA image', () => {
    const img = createImage(3, 2);
    for (let i = 0; i < 24; i++) img.data[i] = (i * 37) & 255;
    const back = decodePng(encodePng(img));
    expect([back.width, back.height]).toEqual([3, 2]);
    expect([...back.data]).toEqual([...img.data]);
  });
  it('rejects non-PNG data', () => {
    expect(() => decodePng(new Uint8Array(16))).toThrow(/not a PNG/);
  });
});
